/**
 * Recall leaves out memories that do not say where they came from.
 *
 * Recall used to return any stored row, so a memory nobody can trace could steer an agent like a
 * traced one. A memory is recalled only when its metadata names its origin; test rows marked
 * synthetic never are. Nothing is deleted. All rows here are made up.
 */
jest.mock('../src/services/graph-rag/embedding-service', () => ({ embed: jest.fn(async () => [0.1, 0.2]) }));

import express from 'express';
import request from 'supertest';
import { RetrievalService } from '../src/services/graph-rag/retrieval-service';
import { createAgentRecallRouter } from '../src/routes/agent-recall';

const AGENT = '00000000-0000-4000-8000-000000000001';
const row = (id: string, metadata: unknown, similarity = 0.9) => ({
  id, agent_id: AGENT, node_type: 'fact', content: `content of ${id}`, metadata, source_event_id: null, importance: 0.5,
  created_at: 't', accessed_at: 't', access_count: 0, similarity,
});

const PLANTED = [
  row('no-label', {}),
  row('null-metadata', null),
  row('blank-source', { source: '   ' }),
  row('non-string-source', { source: { a: 1 } }),
  row('synthetic', { source: 'x', synthetic: true }),
];
const LABELED = [row('sourced', { source: 'hal_pipeline' }), row('backfilled', { backfill_tag: 'tag-1' })];

/** Stands in for the match RPC: returns the first p_match_count rows, as SQL LIMIT does. */
function fakeDb(rows: ReturnType<typeof row>[], opts: { edges?: unknown[]; related?: unknown[] } = {}) {
  const touched: string[] = [];
  const db: any = {
    rpc: async (name: string, args: any) => {
      if (name === 'graph_rag_touch_node') { touched.push(args.p_node_id); return { error: null }; }
      return { data: rows.slice(0, args.p_match_count), error: null };
    },
    from: (table: string) => {
      const data = table === 'agent_memory_edges' ? opts.edges ?? [] : opts.related ?? rows;
      let n = Infinity;
      const chain: any = {
        select: () => chain, eq: () => chain, in: () => chain, order: () => chain,
        limit: (k: number) => { n = k; return chain; },
        then: (ok: any, bad: any) => Promise.resolve({ data: data.slice(0, n), error: null }).then(ok, bad),
      };
      return chain;
    },
  };
  return { db, touched };
}
const ids = (r: { node: { id: string } }[]) => r.map((x) => x.node.id);

describe('RetrievalService', () => {
  it.each(['retrieve', 'retrieveScoped'] as const)('%s returns only memories that name their origin', async (method) => {
    const { db, touched } = fakeDb([...PLANTED, ...LABELED]);
    const svc = new RetrievalService(db);
    const out = method === 'retrieve'
      ? await svc.retrieve({ agent_id: AGENT, query: 'q', top_k: 5 })
      : await svc.retrieveScoped({ scope: 'global', query: 'q', top_k: 5 });
    expect(ids(out)).toEqual(['sourced', 'backfilled']);
    expect(touched.sort()).toEqual(['backfilled', 'sourced']);
  });

  it('unlabeled memories that rank higher do not crowd labeled ones out of the top results', async () => {
    const { db } = fakeDb([...PLANTED, ...LABELED]);
    expect(ids(await new RetrievalService(db).retrieve({ agent_id: AGENT, query: 'q', top_k: 1 }))).toEqual(['sourced']);
  });

  it('201 unlabeled memories ranked above a labeled one do not hide it', async () => {
    const { db } = fakeDb([...Array.from({ length: 201 }, (_, i) => row(`u${i}`, {})), LABELED[0]!]);
    expect(ids(await new RetrievalService(db).retrieve({ agent_id: AGENT, query: 'q', top_k: 3 }))).toEqual(['sourced']);
  });

  it('never returns more than was asked for', async () => {
    const { db } = fakeDb(Array.from({ length: 30 }, (_, i) => row(`n${i}`, { source: 's' })));
    expect(await new RetrievalService(db).retrieve({ agent_id: AGENT, query: 'q', top_k: 3 })).toHaveLength(3);
  });

  it('an unlabeled memory does not come back as a neighbour of a labeled one', async () => {
    const { db } = fakeDb([LABELED[0]!], {
      edges: [{ to_node_id: 'no-label', edge_type: 'mentions', weight: 1 }, { to_node_id: 'backfilled', edge_type: 'mentions', weight: 1 }],
      related: [PLANTED[0], LABELED[1]],
    });
    const out = await new RetrievalService(db).retrieve({ agent_id: AGENT, query: 'q' });
    expect(ids(out[0]!.related_nodes)).toEqual(['backfilled']);
  });
});

describe('GET /agents/:id/memory/recent', () => {
  const get = (rows: ReturnType<typeof row>[], qs = '') => {
    const app = express();
    app.use((req, _res, next) => { (req as any).agent_id = AGENT; next(); });
    app.use('/api/v1', createAgentRecallRouter(fakeDb(rows).db));
    return request(app).get(`/api/v1/agents/${AGENT}/memory/recent${qs}`);
  };

  it('gives the bound agent labeled memories only, and says how many were left out', async () => {
    const res = await get([...PLANTED, ...LABELED]);
    expect(res.body.nodes.map((n: any) => n.id)).toEqual(['sourced', 'backfilled']);
    expect(res.body.count).toBe(2);
    expect(res.body.unlabeled_left_out).toBe(PLANTED.length);
  });

  it('does not count a lesson awaiting approval as unlabeled', async () => {
    const waiting = { ...LABELED[0]!, id: 'waiting', metadata: { source: 'lesson_submission', review: 'pending' } };
    const res = await get([waiting, ...PLANTED, ...LABELED]);
    expect(res.body.nodes.map((n: any) => n.id)).not.toContain('waiting');
    expect(res.body.unlabeled_left_out).toBe(PLANTED.length);
  });

  it('newer unlabeled rows do not hide older labeled ones', async () => {
    const res = await get([...PLANTED, ...LABELED], '?limit=1');
    expect(res.body.nodes.map((n: any) => n.id)).toEqual(['sourced']);
  });
});

describe('submitted lessons need approval', () => {
  const { mayBeRecalled } = require('../src/services/graph-rag/memory-origin');
  it.each(['lesson_submission', 'dispatch_lesson_harvester'])('a row stamped %s is recalled only once approved', (source) => {
    expect(mayBeRecalled({ source })).toBe(false);
    expect(mayBeRecalled({ source, review: 'pending' })).toBe(false);
    expect(mayBeRecalled({ source, review: 'approved' })).toBe(true);
  });
});
