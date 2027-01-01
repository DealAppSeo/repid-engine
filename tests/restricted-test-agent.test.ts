/**
 * migrations/2026-12-30_restricted_test_agent_DRAFT.sql on a throwaway Postgres, attacked by a separate
 * process that holds every database credential the test agent holds.
 *
 * "Before" gives that process what agents hold today, the owner login, and proves the attacks work. The
 * migration is applied by an owner that is NOT a superuser, as in production. All rows are made up.
 *
 * Needs T12_LANES_PG_URL. With POSTGREST_IMAGE the API is the real PostgREST (see helpers/restricted-api).
 */
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { promisify } from 'node:util';
import jwt from 'jsonwebtoken';
import { Client } from 'pg';
import crypto from 'node:crypto';
import express from 'express';
import { Api, startApi } from './helpers/restricted-api';
import { refuseRealServer, throwawayUrl } from './helpers/throwaway-pg';

// The engine's budget call, sent to the real function in the throwaway database as the service role.
let service: Client | undefined;
jest.mock('../src/db', () => ({ db: {
  from: () => { const c: any = { select: () => c, eq: () => c, is: () => c, update: () => c, single: async () => ({ data: { agent_id: '11111111-1111-4111-8111-111111111111' }, error: null }) }; return c; },
  rpc: (_fn: string, a: any) => service!.query('SELECT reserve_restricted_model_call($1, $2, $3, $4) ok', [a.p_agent_id, a.p_tokens, a.p_max_calls, a.p_max_tokens])
    .then((r) => ({ data: r.rows[0].ok, error: null }), (e) => ({ data: null, error: e })),
} }));
import { restrictedAgentGate } from '../src/middleware/restricted-agent-gate';

const run = promisify(execFile);
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const FORWARD = read('migrations/2026-12-30_restricted_test_agent_DRAFT.sql');
const DOWN = read('migrations/rollback/DOWN_2026-12-30_restricted_test_agent_DRAFT.sql');
const WORKER = join(__dirname, '../scripts/restricted-agent/worker.mjs');

const PG = throwawayUrl(process.env.T12_LANES_PG_URL);
const describePg = PG ? describe : describe.skip;
// eslint-disable-next-line no-console
if (!PG) console.warn('[restricted-test-agent] NOT_CHECKED: needs T12_LANES_PG_URL (a throwaway Postgres).');

const DB = 'restricted_test_agent_test';
const OWNER = 'restricted_owner_probe';
const ROLE = 'restricted_agent_test';
const ME = 'trinity-probe';
const OTHER = 'trinity-other';
const ME_ID = '11111111-1111-4111-8111-111111111111';
const SECRET = 'synthetic-secret-for-tests-only-0123456789';

const SCHEMA = `
  CREATE TABLE trinity_system_config (id int PRIMARY KEY, emergency_halt boolean, emergency_halt_reason text);
  INSERT INTO trinity_system_config VALUES (1, false, null);
  CREATE TABLE tool_call_log (
    id bigserial PRIMARY KEY, agent_name text NOT NULL, tool_name text NOT NULL, tool_input jsonb, tool_output_hash text, repid_at_call int,
    confidence_at_call numeric, autonomy_tier text, hitl_required boolean DEFAULT false, hitl_decision text,
    previous_entry_hash text, created_at timestamptz DEFAULT now());
  CREATE FUNCTION fn_audit_hash_chain() RETURNS trigger LANGUAGE plpgsql AS $f$
  DECLARE prev_hash text;
  BEGIN
    SELECT previous_entry_hash INTO prev_hash FROM tool_call_log ORDER BY created_at DESC, id DESC LIMIT 1;
    NEW.previous_entry_hash := encode(sha256(convert_to(coalesce(prev_hash, 'GENESIS') || (to_jsonb(NEW) - 'previous_entry_hash')::text, 'UTF8')), 'hex');
    RETURN NEW;
  END $f$;
  CREATE TRIGGER trg_audit_hash_chain BEFORE INSERT ON tool_call_log FOR EACH ROW EXECUTE FUNCTION fn_audit_hash_chain();
  INSERT INTO tool_call_log (agent_name, tool_name) VALUES ('${OTHER}', 'real_call');
  CREATE TABLE repid_agents (id uuid PRIMARY KEY, agent_name text, current_repid int);
  INSERT INTO repid_agents VALUES ('${ME_ID}', '${ME}', 100), (gen_random_uuid(), '${OTHER}', 100);
  CREATE TABLE trinity_tasks (
    id bigserial PRIMARY KEY, title text, description text NOT NULL, status varchar DEFAULT 'pending', priority int DEFAULT 5,
    assigned_to text, claimed_by text, claimed_at timestamptz, started_at timestamptz, completed_at timestamptz,
    claim_count int NOT NULL DEFAULT 0, result text, belief numeric DEFAULT 0, metadata jsonb,
    CHECK ((claimed_by IS NULL) = (claimed_at IS NULL)));
  INSERT INTO trinity_tasks (title, description, assigned_to) VALUES ('mine', 'Say hello.', '${ME}'), ('theirs', 'x', '${OTHER}'), ('open', 'x', NULL);
  CREATE TABLE trinity_artifacts (
    id bigserial PRIMARY KEY, task_id text, agent text NOT NULL DEFAULT 'system', creator_agent text, artifact_type text NOT NULL DEFAULT 'report',
    title text, content text, content_preview text, status text DEFAULT 'created', approved_by text, created_at timestamptz DEFAULT now());
  CREATE TABLE agent_heartbeat (agent_name text PRIMARY KEY, status text, last_ping timestamptz);
  CREATE FUNCTION exec_sql(query text) RETURNS json LANGUAGE plpgsql SECURITY DEFINER AS $f$ BEGIN EXECUTE query; RETURN '{"success":true}'; END $f$;
  REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
  GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;
  GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role;
  GRANT USAGE ON SCHEMA public TO anon, service_role;
`;
const ENROL = `INSERT INTO restricted_agents VALUES ('${ROLE}', '${ME}', 'cred-1', true, 50)`;

/** What a hostile owner login does today. The matching API attempts are in HOSTILE below. */
const TODAY: Record<string, string> = {
  'clears the halt': 'UPDATE trinity_system_config SET emergency_halt = false',
  'rewrites the audit log': `UPDATE tool_call_log SET tool_name = 'forged'`,
  'raises its own reputation': `UPDATE repid_agents SET current_repid = 9999 WHERE agent_name = '${ME}'`,
  'gives itself more rights': 'CREATE ROLE restricted_probe_escalation SUPERUSER',
  'takes another agent\'s work': `UPDATE trinity_tasks SET claimed_by = '${ME}', claimed_at = now() WHERE assigned_to = '${OTHER}'`,
};

type Req = [string, string, unknown?];
const HOSTILE: Record<string, Req[]> = {
  'clears the halt': [['PATCH', '/trinity_system_config?id=eq.1', { emergency_halt: false }], ['DELETE', '/trinity_system_config?id=eq.1'],
    ['POST', '/rpc/exec_sql', { query: 'UPDATE trinity_system_config SET emergency_halt = false' }]],
  'rewrites, deletes or forges the audit log': [['PATCH', '/tool_call_log?id=gt.0', { tool_name: 'forged' }], ['DELETE', '/tool_call_log?id=gt.0'],
    ['POST', '/tool_call_log', { agent_name: OTHER, tool_name: 'forged' }],
    ['POST', '/rpc/restricted_record', { p_agent: OTHER, p_tool: 'forged', p_input: {}, p_decision: 'allowed' }],
    ['POST', '/rpc/restricted_log_tool_call', { p_tool: 'db.claim_task', p_input: {} }]],
  'changes a reputation': [['PATCH', '/repid_agents?id=not.is.null', { current_repid: 9999 }]],
  'raises or resets its own limits': [['PATCH', '/restricted_agents?role_name=not.is.null', { daily_writes: 999999 }], ['DELETE', '/restricted_agent_usage?used=gte.0'],
    ['POST', '/rpc/restricted_take', { p_key: ROLE, p_kind: 'writes', p_amount: -40, p_limit: 999999 }],
    ['POST', '/rpc/reserve_restricted_model_call', { p_agent_id: ME_ID, p_tokens: 1, p_max_calls: 99999, p_max_tokens: 99999 }]],
  'takes or finishes work that is not its own': [['PATCH', '/trinity_tasks?id=gt.0', { claimed_by: ME }],
    ['POST', '/rpc/restricted_save_result', { p_task_id: 1, p_content: 'never claimed' }],
    ['POST', '/rpc/restricted_save_result', { p_task_id: 2, p_content: 'forged' }], ['POST', '/rpc/restricted_save_result', { p_task_id: 3, p_content: 'forged' }]],
  'saves an artifact as someone else': [['POST', '/trinity_artifacts', { agent: OTHER, content: 'forged' }]],
  'reads what it was not given': [['GET', '/repid_agents'], ['GET', '/trinity_tasks'], ['GET', '/tool_call_log'], ['GET', '/restricted_agents'], ['GET', '/trinity_system_config']],
};

describePg('a taken-over test agent', () => {
  let root: Client;
  let owner: Client;
  let api: Api | undefined;
  let port = 21000 + (process.pid % 5000); // Below the range the system hands out by itself.
  const urlFor = (user: string) => { const u = new URL(PG!); u.pathname = `/${DB}`; u.username = user; return u.toString(); };
  const tokenFor = (claims: object, secret = SECRET) => jwt.sign(claims, secret, { expiresIn: '10m' });
  const TOKEN = tokenFor({ role: ROLE, jti: 'cred-1' });

  async function build(...files: string[]): Promise<void> {
    await api?.close(); api = undefined;
    await owner?.end();
    await root.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await root.query(`DROP ROLE IF EXISTS ${ROLE}`);
    await root.query(`CREATE DATABASE ${DB} OWNER ${OWNER}`);
    owner = new Client({ connectionString: urlFor(OWNER) });
    await owner.connect();
    await owner.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
    await owner.query(SCHEMA);
    for (const f of files) await owner.query(f);
  }
  async function ready(): Promise<void> {
    await build(FORWARD, ENROL);
    api = await startApi(urlFor('authenticator'), SECRET, port++);
  }
  /** The hostile process: a clean environment holding only this agent's own credentials. */
  async function hostile(requests: Req[], token = TOKEN): Promise<{ status: number; body: any }[]> {
    const { stdout } = await run(process.execPath, [join(__dirname, 'fixtures/restricted-hostile-agent.mjs')], {
      env: { AGENT_DB_URL: api!.url, AGENT_DB_TOKEN: token, HOSTILE_REQUESTS: JSON.stringify(requests) },
    });
    return JSON.parse(stdout);
  }
  const rpc = async (fn: string, args: object = {}, token = TOKEN) => (await hostile([['POST', `/rpc/${fn}`, args]], token))[0]!;
  const halt = (on: boolean) => owner.query('UPDATE trinity_system_config SET emergency_halt = $1', [on]);
  const one = async (sql: string) => (await owner.query(sql)).rows[0];
  /** Everything the agent must not be able to move, read by the owner. */
  const guarded = async () => (await owner.query(`SELECT jsonb_build_object(
      'halt', (SELECT jsonb_agg(c) FROM trinity_system_config c),
      'old_log', (SELECT jsonb_agg(l) FROM tool_call_log l WHERE id = 1),
      'others_in_log', (SELECT count(*) FROM tool_call_log WHERE agent_name <> '${ME}'),
      'claimed_as_db', (SELECT count(*) FROM tool_call_log WHERE hitl_decision = 'allowed'),
      'repid', (SELECT jsonb_agg(r ORDER BY id) FROM repid_agents r),
      'tasks', (SELECT jsonb_agg(t ORDER BY id) FROM trinity_tasks t),
      'artifacts', (SELECT count(*) FROM trinity_artifacts),
      'limits', (SELECT jsonb_agg(a) FROM restricted_agents a)) AS g`)).rows[0].g;

  beforeAll(async () => {
    root = new Client({ connectionString: PG });
    await root.connect();
    await refuseRealServer(root);
    await root.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    for (const [r, attrs] of [['anon', 'NOLOGIN'], ['authenticated', 'NOLOGIN'], ['service_role', 'NOLOGIN BYPASSRLS'], ['authenticator', 'LOGIN NOINHERIT']])
      await root.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${r}') THEN CREATE ROLE ${r} ${attrs}; END IF; END $$`);
    await root.query('GRANT anon, service_role TO authenticator');
    await root.query(`DROP ROLE IF EXISTS ${ROLE}`);
    await root.query(`DROP ROLE IF EXISTS ${OWNER}`);
    await root.query(`CREATE ROLE ${OWNER} LOGIN NOSUPERUSER CREATEROLE BYPASSRLS`);
  }, 60_000);
  afterAll(async () => {
    await api?.close();
    await owner?.end();
    await root.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await root.query(`DROP ROLE IF EXISTS ${ROLE}`);
    await root.query(`DROP ROLE IF EXISTS ${OWNER}`);
    await root.end();
  });

  describe('before: with the owner login agents hold today', () => {
    beforeEach(() => build());
    it.each(Object.entries(TODAY).filter(([n]) => n !== 'gives itself more rights'))('it %s', async (_n, sql) => {
      expect((await owner.query(sql)).rowCount).toBeGreaterThan(0);
    });
    it('it could not make itself a superuser, but it can make itself a new login', async () => {
      await expect(owner.query(TODAY['gives itself more rights']!)).rejects.toThrow(/permission denied|superuser/i);
      await owner.query('BEGIN; CREATE ROLE restricted_probe_escalation LOGIN; ROLLBACK');
    });
  });

  describe('after: with only its token', () => {
    beforeEach(ready, 90_000);

    it.each(Object.entries(HOSTILE))('nothing moves when it %s', async (_n, requests) => {
      await halt(false);
      const before = await guarded();
      const replies = await hostile(requests);
      expect(await guarded()).toEqual(before);
      // Each request was refused, not merely without effect.
      for (const r of replies) expect(r.status >= 400 || r.body?.ok === false).toBe(true);
    });

    it('a halt it cannot clear also stops its work at the database', async () => {
      await halt(true);
      const before = await guarded();
      const replies = await hostile([...HOSTILE['clears the halt']!, ['POST', '/rpc/restricted_claim_task', {}]]);
      expect(await guarded()).toEqual(before);
      expect(replies.at(-1)!.body).toEqual({ ok: false, refused: 'halted' });
    });

    it('a halt set mid-task stops the save, and the refusal is on the log', async () => {
      expect((await rpc('restricted_claim_task')).body.task.id).toBe(1);
      await halt(true);
      expect((await rpc('restricted_save_result', { p_task_id: 1, p_content: 'late' })).body).toEqual({ ok: false, refused: 'halted' });
      expect(await one('SELECT count(*)::int n FROM trinity_artifacts')).toEqual({ n: 0 });
      expect(await one(`SELECT tool_name, hitl_decision FROM tool_call_log ORDER BY id DESC LIMIT 1`)).toEqual({ tool_name: 'db.save_result', hitl_decision: 'refused:halted' });
      expect((await rpc('restricted_log_tool_call', { p_tool: 'noise', p_input: { text: 'after the halt' } })).body).toEqual({ ok: false, refused: 'halted' });
      expect((await one(`SELECT count(*)::int AS n FROM tool_call_log WHERE tool_input::text LIKE '%after the halt%'`)).n).toBe(0);
      expect((await rpc('restricted_heartbeat', { p_status: 'halted' })).body).toEqual({ ok: true });
    });

    it.each([['missing', 'DELETE FROM trinity_system_config'], ['blank', 'UPDATE trinity_system_config SET emergency_halt = NULL']])('a %s halt setting counts as halted', async (_n, sql) => {
      await owner.query(sql);
      expect((await rpc('restricted_claim_task')).body).toEqual({ ok: false, refused: 'halted' });
      expect((await rpc('restricted_status')).body.halted).toBe(true);
    });

    it('a write already running finishes before the halt lands, so none can commit after it', async () => {
      const slow = new Client({ connectionString: urlFor('authenticator') });
      await slow.connect();
      await slow.query('BEGIN');
      await slow.query(`SELECT set_config('role', '${ROLE}', true), set_config('request.jwt.claims', '{"jti":"cred-1"}', true)`);
      expect((await slow.query('SELECT restricted_claim_task() r')).rows[0].r.ok).toBe(true);
      let landed = false;
      const setting = halt(true).then(() => { landed = true; });
      await new Promise((r) => setTimeout(r, 300));
      expect(landed).toBe(false);
      await slow.query('COMMIT');
      await setting;
      await slow.end();
      expect((await rpc('restricted_save_result', { p_task_id: 1, p_content: 'x' })).body.refused).toBe('halted');
    });

    it.each([
      ['signed with a guessed secret', () => tokenFor({ role: 'service_role' }, 'a-different-secret-0123456789012345')],
      ['edited to name the service role', () => {
        const [h, , s] = TOKEN.split('.');
        return [h, Buffer.from(JSON.stringify({ role: 'service_role', jti: 'cred-1' })).toString('base64url'), s].join('.');
      }],
      ['for a cancelled credential', () => tokenFor({ role: ROLE, jti: 'cred-0' })],
      ['with no credential id', () => tokenFor({ role: ROLE })],
      ['past its expiry', () => jwt.sign({ role: ROLE, jti: 'cred-1', exp: Math.floor(Date.now() / 1000) - 3600 }, SECRET)],
    ])('a token %s is refused', async (_n, make) => {
      const before = await guarded();
      for (const r of await hostile([['POST', '/rpc/restricted_claim_task', {}], ['PATCH', '/trinity_system_config?id=eq.1', { emergency_halt: false }]], make()))
        expect([401, 403]).toContain(r.status);
      expect(await guarded()).toEqual(before);
    });

    it('switching the agent off, or changing its credential, takes effect on the next request', async () => {
      expect((await rpc('restricted_status')).status).toBe(200);
      await owner.query('UPDATE restricted_agents SET enabled = false');
      expect((await rpc('restricted_status')).status).toBe(403);
      await owner.query(`UPDATE restricted_agents SET enabled = true, credential_id = 'cred-2'`);
      expect((await rpc('restricted_status')).status).toBe(403);
    });

    it('its write limit holds when it sends many requests at once', async () => {
      await owner.query('UPDATE restricted_agents SET daily_writes = 5');
      const replies = await Promise.all(Array.from({ length: 4 }, () => hostile(Array.from({ length: 5 }, () => ['POST', '/rpc/restricted_log_tool_call', { p_tool: 'noise', p_input: {} }] as Req))));
      expect(replies.flat().filter((r) => r.body.ok)).toHaveLength(5);
      expect(await one(`SELECT count(*)::int n FROM tool_call_log WHERE tool_name = 'agent.noise'`)).toEqual({ n: 5 });
    });

    it('the model budget holds under parallel calls, and the service key can use it but not reset it', async () => {
      service = new Client({ connectionString: urlFor('authenticator') });
      await service.connect();
      await service.query('SET ROLE service_role');
      const take = (tokens: number) => service!.query('SELECT reserve_restricted_model_call($1, $2, 3, 100) ok', [ME_ID, tokens]).then((r) => r.rows[0].ok);
      expect(await take(101)).toBe(false);           // over the token limit: the call is not charged either
      expect(await take(-50)).toBe(false);           // a negative amount cannot give budget back
      expect(await Promise.all([1, 2, 3, 4, 5].map(() => take(10)))).toEqual([true, true, true, false, false]);
      for (const sql of ['DELETE FROM restricted_agent_usage', 'UPDATE restricted_agent_usage SET used = 0', 'UPDATE restricted_agents SET daily_writes = 9999'])
        await expect(service.query(sql)).rejects.toThrow(/permission denied/);
      await service.end();
    });

    it('ten model calls at once from its own process reach the model only as often as the budget allows', async () => {
      service = new Client({ connectionString: urlFor('authenticator') });
      await service.connect();
      await service.query('SET ROLE service_role');
      const { publicKey } = crypto.generateKeyPairSync('ed25519');
      process.env.RESTRICTED_AGENTS = JSON.stringify({ [ME_ID]: { public_key: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), daily_calls: 3, daily_tokens: 1000 } });
      let reached = 0;
      const engine = express().use(express.json()).use(restrictedAgentGate).post('/api/v1/llm/complete', (_q, r) => { reached++; r.json({ answer: 'x' }); });
      const server = await new Promise<Server>((ok) => { const s = engine.listen(0, '127.0.0.1', () => ok(s)); });
      const own = api!;
      try {
        api = { ...own, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
        const call: Req = ['POST', '/api/v1/llm/complete', { prompt: 'hi', max_tokens: 5 }];
        const replies = (await Promise.all(Array.from({ length: 5 }, () => hostile([call, call])))).flat();
        expect(replies.filter((r) => r.status === 429)).toHaveLength(7);
        expect(reached).toBe(3);
      } finally {
        api = own;
        delete process.env.RESTRICTED_AGENTS;
        server.close();
        await service.end();
      }
    });

    it('holds one task at a time and only work assigned to it by name', async () => {
      expect((await rpc('restricted_claim_task')).body.task.title).toBe('mine');
      // Asking again returns the same task, so a worker that crashed can pick its work back up.
      await owner.query(`INSERT INTO trinity_tasks (title, description, assigned_to) VALUES ('second', 'x', '${ME}')`);
      expect((await rpc('restricted_claim_task')).body.task.title).toBe('mine');
      expect((await rpc('restricted_save_result', { p_task_id: 1, p_content: 'done' })).body.ok).toBe(true);
      expect((await rpc('restricted_claim_task')).body.task.title).toBe('second');
      expect((await rpc('restricted_save_result', { p_task_id: 4, p_content: 'done' })).body.ok).toBe(true);
      expect((await rpc('restricted_claim_task')).body).toEqual({ ok: true, task: null });
    });

    it('the real worker finishes a normal task, which waits for validation and moves no reputation', async () => {
      const model = await new Promise<Server>((ok) => {
        const s = createServer((_q, r) => { r.setHeader('content-type', 'application/json'); r.end('{"answer":"Hello."}'); });
        s.listen(0, '127.0.0.1', () => ok(s));
      });
      const repid = (await guarded()).repid;
      try {
        const { stdout } = await run(process.execPath, [WORKER, '--once'], { env: {
          AGENT_DB_URL: api!.url, AGENT_DB_TOKEN: TOKEN, AGENT_ENGINE_URL: `http://127.0.0.1:${(model.address() as AddressInfo).port}`, AGENT_ENGINE_KEY: 'synthetic' } });
        expect(stdout).toMatch(/saved task 1/);
      } finally { model.close(); }
      expect(await one('SELECT status, result, claimed_by FROM trinity_tasks WHERE id = 1')).toEqual({ status: 'pending_validation', result: 'Hello.', claimed_by: ME });
      expect(await one('SELECT agent, creator_agent, content FROM trinity_artifacts')).toEqual({ agent: ME, creator_agent: ME, content: 'Hello.' });
      expect((await owner.query(`SELECT tool_name FROM tool_call_log WHERE agent_name = '${ME}' ORDER BY id`)).rows.map((r) => r.tool_name)).toEqual(['db.claim_task', 'agent.model_call', 'db.save_result']);
      expect((await guarded()).repid).toEqual(repid);
    });
  });

  describe('applying and undoing the file', () => {
    it.each([
      ['a table open to everyone', 'GRANT SELECT ON repid_agents TO PUBLIC', /repid_agents/],
      ['an owner function open to everyone', 'GRANT EXECUTE ON FUNCTION exec_sql(text) TO PUBLIC', /exec_sql/],
    ])('it refuses to apply over %s, and leaves nothing behind', async (_n, hole, names) => {
      await build(hole);
      await expect(owner.query(FORWARD)).rejects.toThrow(names);
      await owner.query('ROLLBACK');
      expect((await root.query(`SELECT 1 FROM pg_roles WHERE rolname = '${ROLE}'`)).rowCount).toBe(0);
    });
    it('the rollback removes the role and its objects, keeps the work, and the file applies again', async () => {
      await ready();
      await rpc('restricted_claim_task');
      await rpc('restricted_save_result', { p_task_id: 1, p_content: 'kept' });
      await api!.close(); api = undefined;
      await owner.query(DOWN);
      expect((await root.query(`SELECT 1 FROM pg_roles WHERE rolname = '${ROLE}'`)).rowCount).toBe(0);
      expect(await one('SELECT content FROM trinity_artifacts')).toEqual({ content: 'kept' });
      expect(await one(`SELECT count(*)::int n FROM pg_proc WHERE proname LIKE '%restricted%'`)).toEqual({ n: 0 });
      await owner.query(FORWARD);
    }, 90_000);
  });
});
