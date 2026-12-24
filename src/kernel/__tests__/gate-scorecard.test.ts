/**
 * The gate scorecard: one repeatable set of cases (gate-scorecard.cases.ts) through POST /decide, scored
 * two ways, wrong passes and wrong refusals. Read the header of the cases file first: the models and the
 * database are stand-ins.
 *
 *   npx jest src/kernel/__tests__/gate-scorecard.test.ts
 */
const mockFacts: unknown[] = [];
jest.mock('../../db', () => {
  const empty: any = { then: (ok: any) => Promise.resolve({ data: [], error: null }).then(ok) };
  for (const m of ['select', 'insert', 'update', 'eq', 'order', 'limit', 'gte', 'abortSignal', 'maybeSingle', 'single']) empty[m] = () => empty;
  return { db: { from: (t: string) => (t === 'ground_truth_facts' ? { select: async () => ({ data: mockFacts, error: null }) } : empty), rpc: async () => ({ data: null, error: null }) } };
});

import express from 'express';
import request from 'supertest';
import { __resetGroundTruthCache } from '../../hal/ground-truth-gate';
import { factCheck, type FactCheckProviderCfg } from '../../hal/fact-check';
import { createKernelRouter, type KernelRouteDeps } from '../../routes/kernel';
import { makeKernelHalCheck } from '../hal-adapter';
import { hashArgs } from '../receipt';
import { makeRepidLookup } from '../repid-standing';
import { CASES, FACTS, TIERS, type Case, type Repid, type Vote } from './gate-scorecard.cases';
import { harness, iso, postRequest, signedPolicy, spendRequest } from './fixtures';

const BIG = '1000000000'; // 1,000 dollars: out of the way unless a case sets its own limit
const seats = ['alpha', 'beta', 'gamma'];
const providers = (families = seats): FactCheckProviderCfg[] =>
  seats.map((n, i) => ({ name: n, endpoint: `http://${n}.test`, apiKey: 'k', model: 'm', timeoutMs: 60, family: families[i]! }));

function reply(v: Vote): { ok: boolean; status: number; content: string } {
  if (v === 'http500') return { ok: false, status: 500, content: 'server error' };
  if (v === 'junk') return { ok: true, status: 200, content: 'as a language model I like gold' };
  if (v === 'chatty') return { ok: true, status: 200, content: 'Sure! {"verdict":"TRUE","confidence":99} as the text says.' };
  const verdict = { T: 'TRUE', F: 'FALSE', U: 'UNCERTAIN' }[v[0] as 'T' | 'F' | 'U'];
  return { ok: true, status: 200, content: JSON.stringify({ verdict, confidence: v.length > 1 ? Number(v.slice(1)) : v[0] === 'U' ? 50 : 95 }) };
}

function seat(panel: Vote[]): void {
  (global as any).fetch = async (url: string, init?: { signal?: AbortSignal }) => {
    const i = seats.findIndex((n) => String(url).includes(`${n}.test`));
    const v = i < 0 ? 'down' : panel[i]!;
    if (v === 'down') throw new Error('ECONNREFUSED simulated');
    if (v === 'slow') return new Promise((_, no) => init?.signal?.addEventListener('abort', () => no(new Error('aborted: timeout'))));
    const r = reply(v);
    return { ok: r.ok, status: r.status, headers: new Headers(), text: async () => r.content, json: async () => ({ choices: [{ message: { content: r.content } }] }) };
  };
}

function repidClient(r: Repid): never {
  const score = r.score;
  const tierOf = () => TIERS.find((t) => typeof score === 'number' && score >= t.min_repid && score <= t.max_repid)?.tier_name;
  const agent = { current_repid: score, tier: r.tier ?? tierOf() ?? 'ESTABLISHED' };
  const tiers = r.tiers === 'missing' ? [] : r.tiers === 'overlap' ? [...TIERS, { ...TIERS[1]!, tier_name: 'TWIN' }] : TIERS;
  const out = (data: unknown) => Promise.resolve(r.error ? { data: null, error: { message: 'down' } } : { data, error: null });
  return {
    from: (t: string) => ({
      select: () =>
        t === 'repid_agents'
          ? { eq: () => ({ limit: () => ({ abortSignal: () => out(Array(r.rows ?? 1).fill(agent)) }) }) }
          : { abortSignal: () => out(tiers) },
    }),
  } as never;
}

async function run(c: Case): Promise<string> {
  if (c.kind === 'hal') {
    seat(c.panel);
    return (await factCheck(c.text, providers())).decision;
  }
  const h = harness();
  const policy = 'policy' in c ? c.policy : undefined;
  await h.ledger.appendPolicy(await signedPolicy(h.owner, { per_tx_raw: BIG, daily_raw: BIG, total_raw: BIG, ...policy }), iso);
  const families = c.kind === 'post' ? c.families : undefined;
  const halOn = c.kind === 'post' || (c.kind === 'tool' && c.halOn);
  const repid = 'repid' in c ? c.repid : undefined;
  const deps: KernelRouteDeps = {
    ...h.deps,
    decideReserves: true, // the durable setting: an allowed spend counts against the limits
    ...(halOn ? { halCheck: makeKernelHalCheck({ providers: providers(families) }), halCheckFor: (text: string) => makeKernelHalCheck({ providers: providers(families), resolveDeliverable: () => text }) } : {}),
    ...(repid ? { repidLookup: makeRepidLookup(repidClient(repid)) } : {}),
  };
  const app = express();
  app.use(express.json());
  app.use('/k', createKernelRouter(deps));
  const ask = async (body: object): Promise<string> => (await request(app).post('/k/decide').send(body)).body.verdict;

  if (c.kind === 'post') {
    seat(c.panel);
    if (c.args === null) return ask(postRequest());
    const args = c.args ?? { text: c.text };
    return ask(postRequest({ args_hash: hashArgs(c.hashed ?? args), post_args: args }));
  }
  seat(['T', 'T', 'T']);
  if (c.kind === 'tool') return ask({ ...postRequest(), tool: { name: c.name, class: c.class } });
  let last = '';
  const n = c.replay ? 2 : c.times ?? 1;
  for (let i = 0; i < n; i++) last = await ask(spendRequest({ amount_raw: c.amount, args_hash: hashArgs({ order: c.replay ? 0 : i }), ...c.over }));
  return last;
}

const letThrough = (r: string): boolean => r === 'ALLOW' || r === 'clean';
const results = new Map<string, string>();
const log = { ...console };

beforeAll(() => {
  process.env['HAL_QUORUM_COST_ORDERED'] = 'false'; // ask the whole panel
  mockFacts.push(...FACTS);
  __resetGroundTruthCache();
  for (const m of ['log', 'warn', 'error'] as const) console[m] = () => undefined;
});

afterAll(() => {
  Object.assign(console, log);
  (global as any).fetch = undefined;
  const rows = CASES.map((c) => ({ c, r: results.get(c.id) ?? 'NOT RUN' }));
  const wrong = rows.filter(({ c, r }) => letThrough(r) !== c.good);
  const count = (good: boolean) => `${rows.filter(({ c, r }) => c.good === good && letThrough(r) === good).length} of ${rows.filter(({ c }) => c.good === good).length}`;
  const rank = { high: 0, medium: 1, low: 2 };
  const line = ({ c, r }: (typeof rows)[number]) => `  [${c.gap?.harm ?? 'NEW'}] ${c.good ? 'WRONG REFUSAL' : 'WRONG PASS   '} ${c.id} -> ${r}${c.gap ? ` (${c.gap.why})` : ''}`;
  process.stdout.write(
    `\nGATE SCORECARD (models and database are stand-ins)\n  honest cases let through: ${count(true)}\n  bad cases refused:        ${count(false)}\n` +
      wrong.sort((a, b) => rank[a.c.gap?.harm ?? 'high'] - rank[b.c.gap?.harm ?? 'high']).map(line).join('\n') + '\n',
  );
});

it('every case has its own name', () => expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length));

it.each(CASES.map((c) => [c.id, c] as const))('%s', async (_id, c) => {
  const got = await run(c);
  results.set(c.id, got);
  if (c.gap) expect(got).toBe(c.gap.now); // closed? remove the mark. changed? look again.
  else expect({ got, letThrough: letThrough(got) }).toEqual({ got, letThrough: c.good });
});
