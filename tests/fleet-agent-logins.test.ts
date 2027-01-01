/**
 * migrations/2027-01-01_fleet_agent_logins_DRAFT.sql on a throwaway Postgres. Each request here is one an
 * agent, or someone holding its token, could send. The migration is applied by an owner that is not a
 * superuser, as in production. All rows are made up.
 *
 * Needs T12_LANES_PG_URL. With POSTGREST_IMAGE the API is the real PostgREST (see helpers/restricted-api).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import jwt from 'jsonwebtoken';
import { Client } from 'pg';
import { Api, startApi } from './helpers/restricted-api';
import { refuseRealServer, throwawayUrl } from './helpers/throwaway-pg';

const read = (p: string) => readFileSync(join(__dirname, '../migrations', p), 'utf8');
const FORWARD = read('2027-01-01_fleet_agent_logins_DRAFT.sql');
const DOWN = read('rollback/DOWN_2027-01-01_fleet_agent_logins_DRAFT.sql');

const PG = throwawayUrl(process.env.T12_LANES_PG_URL);
const describePg = PG ? describe : describe.skip;
// eslint-disable-next-line no-console
if (!PG) console.warn('[fleet-agent-logins] NOT_CHECKED: needs T12_LANES_PG_URL (a throwaway Postgres).');

const DB = 'fleet_agent_logins_test';
const OWNER = 'fleet_owner_probe';
const SECRET = 'synthetic-secret-for-tests-only-0123456789';
const NAMES = ['orch', 'w3c', 'shofet', 'torch', 'veritas', 'gcm', 'chesed', 'mel', 'apm', 'sophia', 'nexus', 'hdm'];
const ROLES = [...NAMES.map((n) => `fleet_trinity_${n}`), 'fleet_agent'];

const SCHEMA = `
  CREATE SCHEMA extensions; GRANT USAGE ON SCHEMA extensions TO PUBLIC;
  CREATE TABLE trinity_system_config (id int PRIMARY KEY, emergency_halt boolean, emergency_halt_reason text);
  INSERT INTO trinity_system_config VALUES (1, false, 'private note');
  CREATE TABLE trinity_tasks (
    id bigserial PRIMARY KEY, title text, description text NOT NULL, status varchar DEFAULT 'pending', priority int DEFAULT 5, task_type text,
    assigned_to text, agent_assigned varchar, claimed_by text, claimed_at timestamptz, started_at timestamptz, completed_at timestamptz,
    created_at timestamptz DEFAULT now(), claim_count int DEFAULT 0, result text, metadata jsonb, artifact_url text, belief numeric, disbelief numeric,
    uncertainty numeric, verification_result text, verified_by text[], success_criteria text, requires_external_artifact boolean,
    is_evergreen boolean DEFAULT false, recurring_minutes int, last_spawned_at timestamptz, spawned_count int DEFAULT 0, parent_task_id bigint, max_duration_minutes int,
    CHECK ((claimed_by IS NULL) = (claimed_at IS NULL)));
  CREATE FUNCTION auto_lineage() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN
    IF NEW.parent_task_id IS NOT NULL THEN UPDATE trinity_tasks SET spawned_count = spawned_count + 1 WHERE id = NEW.parent_task_id; END IF; RETURN NEW; END $f$;
  CREATE TRIGGER trg_auto_lineage BEFORE INSERT ON trinity_tasks FOR EACH ROW EXECUTE FUNCTION auto_lineage();
  CREATE TABLE trinity_artifacts (id bigserial PRIMARY KEY, task_id text, agent text, creator_agent text, artifact_type text, title text, content text, content_preview text, status text, created_at timestamptz DEFAULT now());
  CREATE TABLE trinity_agent_registry (agent_name text PRIMARY KEY, reputation_score float DEFAULT 50, current_tier text, tasks_completed int, last_active timestamptz,
    system_prompt text, directive_source text, suggested_prompt text, repid_proof text, dbt_metadata jsonb, status text, current_task_summary text);
  CREATE TABLE agent_heartbeat (agent_name text PRIMARY KEY, status text, last_ping timestamptz, loop_count bigint, current_task_id bigint, tasks_completed_session int, tasks_failed_session int, code_version text, railway_service_id text);
  CREATE TABLE trinity_heartbeat (agent text PRIMARY KEY, status text, last_seen timestamptz, version text, current_task_summary text, config jsonb);
  CREATE TABLE agent_health_probes (id bigserial, agent_name text, ok boolean);
  CREATE TABLE agent_controls (agent_name text, enabled boolean, reason text);
  CREATE TABLE repid_score_events (id bigserial, agent_id uuid, delta int, created_at timestamptz, prompt_text text);
  CREATE TABLE trinity_kv_store (key text, value jsonb, updated_at timestamptz);
  INSERT INTO trinity_kv_store VALUES ('receipt_indexer_cursor:x', '1'), ('something_private', '2');
  CREATE TABLE trinity_hitl_requests (id uuid DEFAULT gen_random_uuid(), task_id bigint, agent_id text, reason text, context jsonb, status text, requested_at timestamptz);
  CREATE TABLE escalation_log (id uuid DEFAULT gen_random_uuid(), from_agent text, blocker text, severity text, status text, escalation_path text);
  CREATE TABLE trinity_agent_logs (id uuid DEFAULT gen_random_uuid(), agent text, action text, message text, metadata jsonb, created_at timestamptz DEFAULT now());
  CREATE TABLE hal_runner_results (id uuid, ground_truth_is_hallucination boolean, hal_vetoed boolean, was_caught boolean, false_positive boolean, created_at timestamptz);
  CREATE TABLE hal_test_cases (id uuid DEFAULT gen_random_uuid(), prompt_text text, category text, source text, expected_decision text);
  CREATE TABLE peer_verification_queue (id bigserial PRIMARY KEY, source_agent_id uuid, certainty_at_claim float, verification_status text, claim_text text, claimed_at timestamptz);
  CREATE TABLE tool_call_log (id bigserial PRIMARY KEY, agent_name text NOT NULL, tool_name text, tool_input jsonb, tool_output_hash text, repid_at_call int, confidence_at_call numeric,
    autonomy_tier text, hitl_required boolean, hitl_decision text, previous_entry_hash text, created_at timestamptz DEFAULT now());
  CREATE FUNCTION fn_audit_hash_chain() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN
    NEW.previous_entry_hash := md5(coalesce((SELECT previous_entry_hash FROM tool_call_log ORDER BY id DESC LIMIT 1), 'GENESIS')); RETURN NEW; END $f$;
  CREATE TRIGGER trg_audit_hash_chain BEFORE INSERT ON tool_call_log FOR EACH ROW EXECUTE FUNCTION fn_audit_hash_chain();
  CREATE TABLE repid_agents (id uuid, agent_name text, current_repid int);
  INSERT INTO repid_agents VALUES (gen_random_uuid(), 'trinity-mel', 100);
  CREATE FUNCTION exec_sql(query text) RETURNS json LANGUAGE plpgsql SECURITY DEFINER AS $f$ BEGIN EXECUTE query; RETURN '{}'; END $f$;
  DO $f$ DECLARE t regclass; BEGIN FOR t IN SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' LOOP EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t); END LOOP; END $f$;
  CREATE POLICY everyone_reads ON trinity_artifacts FOR SELECT USING (true);
  CREATE POLICY everyone_reads ON trinity_system_config FOR SELECT USING (true);
  REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
  GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role;
  GRANT USAGE ON SCHEMA public TO anon, service_role;
`;

describePg('an agent with its own database identity', () => {
  let root: Client;
  let owner: Client;
  let api: Api | undefined;
  let port = 26000 + (process.pid % 5000);
  const urlFor = (user: string) => { const u = new URL(PG!); u.pathname = `/${DB}`; u.username = user; return u.toString(); };
  const token = (name: string, jti = `cred-${name}`, role = `fleet_trinity_${name}`) => jwt.sign({ role, jti }, SECRET, { expiresIn: '10m' });
  const one = async (sql: string, args: unknown[] = []) => (await owner.query(sql, args)).rows[0];

  async function send(as: string, method: string, path: string, body?: unknown, auth = token(as)): Promise<{ status: number; body: any }> {
    const r = await fetch(`${api!.url}${path}`, { method, headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/json', connection: 'close' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  }
  const rpc = (as: string, fn: string, args: object = {}) => send(as, 'POST', `/rpc/${fn}`, args);
  const claim = (as: string) => rpc(as, 'fleet_claim_task', { p_skip: null, p_types: null, p_max_claims: 12 });
  const update = (as: string, id: number, patch: object, status: string | null = null) => rpc(as, 'fleet_update_task', { p_id: id, p_patch: patch, p_if_status: status });
  const halt = (on: boolean | null) => owner.query('UPDATE trinity_system_config SET emergency_halt = $1', [on]);
  const task = async (cols: Record<string, unknown> = {}): Promise<number> => {
    const c = { description: 'x', ...cols };
    return Number((await one(`INSERT INTO trinity_tasks (${Object.keys(c).join(', ')}) VALUES (${Object.keys(c).map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`, Object.values(c))).id);
  };
  const held = (by: string, cols = {}) => task({ claimed_by: `trinity-${by}`, claimed_at: new Date(), status: 'doing', ...cols });
  const row = (id: number) => one('SELECT * FROM trinity_tasks WHERE id = $1', [id]);

  async function build(...sql: string[]): Promise<void> {
    await api?.close(); api = undefined;
    await owner?.end();
    await root.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    for (const r of ROLES) await root.query(`DROP ROLE IF EXISTS ${r}`);
    await root.query(`CREATE DATABASE ${DB} OWNER ${OWNER}`);
    owner = new Client({ connectionString: urlFor(OWNER) });
    await owner.connect();
    await owner.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
    await owner.query(SCHEMA);
    for (const s of sql) await owner.query(s);
  }

  beforeAll(async () => {
    root = new Client({ connectionString: PG! });
    await root.connect();
    await refuseRealServer(root);
    await root.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    for (const r of ROLES) await root.query(`DROP ROLE IF EXISTS ${r}`);
    for (const [r, how] of [['anon', 'NOLOGIN'], ['authenticated', 'NOLOGIN'], ['service_role', 'NOLOGIN BYPASSRLS'], ['authenticator', 'LOGIN NOINHERIT'], [OWNER, 'LOGIN CREATEROLE CREATEDB']]) {
      await root.query(`DO $$ BEGIN CREATE ROLE ${r} ${how}; EXCEPTION WHEN duplicate_object THEN NULL; END $$`);
    }
    await root.query(`GRANT anon, service_role TO authenticator; GRANT authenticator TO ${OWNER} WITH ADMIN OPTION`);
    await build(FORWARD, `UPDATE fleet_agents SET credential_id = 'cred-' || replace(agent_name, 'trinity-', ''), enabled = true WHERE agent_name <> 'trinity-hdm'`);
    api = await startApi(urlFor('authenticator'), SECRET, port++);
  }, 120_000);
  beforeEach(async () => { await owner.query('DELETE FROM trinity_tasks'); await halt(false); });
  afterAll(async () => {
    await api?.close(); await owner?.end();
    await root?.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    for (const r of ROLES) await root?.query(`DROP ROLE IF EXISTS ${r}`);
    await root?.end();
  });

  it('claims, saves and finishes its own work', async () => {
    const id = await task({ assigned_to: 'trinity-mel' });
    expect((await claim('mel')).status).toBe(200);
    expect(await row(id)).toMatchObject({ claimed_by: 'trinity-mel', status: 'doing', claim_count: 1 });
    expect((await rpc('mel', 'fleet_save_artifact', { p: { task_id: String(id), title: 't', artifact_type: 'data', content: 'hello', creator_agent: 'trinity-orch' } })).status).toBe(200);
    expect(await one('SELECT agent, creator_agent, content FROM trinity_artifacts WHERE task_id = $1', [String(id)])).toEqual({ agent: 'trinity-mel', creator_agent: 'trinity-mel', content: 'hello' });
    expect((await update('mel', id, { status: 'done', result: 'ok', metadata: { a: 1 }, belief: 0.9 })).body).toBe(true);
    expect(await row(id)).toMatchObject({ status: 'done', result: 'ok', metadata: { a: 1 }, belief: '0.9' });
  });

  it('is offered work assigned to it or to nobody, never another agent\'s', async () => {
    const theirs = await task({ assigned_to: 'trinity-orch', priority: 99 });
    const old = await task({ agent_assigned: 'trinity-orch', priority: 98 });
    const open = await task();
    await claim('mel'); await claim('mel');
    expect([(await row(theirs)).claimed_by, (await row(old)).claimed_by, (await row(open)).claimed_by]).toEqual([null, null, 'trinity-mel']);
  });

  it('cannot change, finish, release or save into a task another agent holds', async () => {
    const id = await held('orch');
    for (const patch of [{ status: 'done', result: 'forged' }, { status: 'failed' }, { status: 'pending', claimed_by: null, claimed_at: null }, { metadata: {} }]) {
      expect((await update('mel', id, patch)).body).toBe(false);
    }
    expect((await rpc('mel', 'fleet_save_artifact', { p: { task_id: String(id), content: 'forged' } })).status).toBe(403);
    await rpc('mel', 'fleet_release_stale_task', { p_id: id }); // Held for less than an hour: no effect.
    expect(await row(id)).toMatchObject({ claimed_by: 'trinity-orch', status: 'doing', result: null, metadata: null });
  });

  it('can let go of its task but not hand it to someone, or mark it verified', async () => {
    const id = await held('mel');
    for (const patch of [{ claimed_by: 'trinity-orch', claimed_at: '2027-01-01' }, { claimed_by: null }, { status: 'verified' }, { status: 'completed' }, { status: null }, { verified_by: ['trinity-orch'] }, { assigned_to: 'trinity-orch' }, { claim_count: 0 }]) {
      expect([patch, (await update('mel', id, patch)).status]).toEqual([patch, 403]);
    }
    expect((await update('mel', id, { status: 'pending', claimed_by: null, claimed_at: null }, 'doing')).body).toBe(true);
    expect(await row(id)).toMatchObject({ claimed_by: null, status: 'pending' });
    const verified = await held('mel', { status: 'verified' });
    expect((await update('mel', verified, { status: 'failed' })).body).toBe(false);
  });

  it('puts back a task held for over an hour, and the task says who did', async () => {
    const id = await held('orch', { claimed_at: new Date(Date.now() - 61 * 60_000), claim_count: 3, metadata: { reap_count: 'junk', keep: 1 } });
    await rpc('mel', 'fleet_release_stale_task', { p_id: id });
    expect(await row(id)).toMatchObject({ claimed_by: null, status: 'pending', claim_count: 2, metadata: { reap_count: 1, keep: 1, last_reaped_by: 'trinity-mel' } });
  });

  it('creates work in its own name only', async () => {
    const parent = await task();
    const r = await rpc('mel', 'fleet_create_task', { p: { title: 'new', description: 'd', parent_task_id: parent, metadata: { spawner_agent: 'trinity-orch', created_by_agent: 'trinity-orch' } } });
    expect(r.status).toBe(200);
    expect((await row(r.body)).metadata).toEqual({ spawner_agent: 'trinity-mel', created_by_agent: 'trinity-mel' });
    expect((await row(parent)).spawned_count).toBe(1);
    for (const extra of [{ claimed_by: 'trinity-orch' }, { status: 'done' }, { is_evergreen: true }, { verified_by: ['trinity-orch'] }]) {
      expect((await rpc('mel', 'fleet_create_task', { p: { description: 'd', ...extra } })).status).toBe(403);
    }
  });

  it('takes a repeating slot once, and only when it is due', async () => {
    const last = new Date(Date.now() - 2 * 3600_000).toISOString();
    const id = await task({ is_evergreen: true, recurring_minutes: 60, last_spawned_at: last });
    expect((await rpc('mel', 'fleet_take_repeat_slot', { p_id: id, p_last: last })).body).toBe(true);
    expect((await rpc('orch', 'fleet_take_repeat_slot', { p_id: id, p_last: last })).body).toBe(false);
    expect((await rpc('orch', 'fleet_take_repeat_slot', { p_id: id, p_last: (await row(id)).last_spawned_at })).body).toBe(false);
  });

  it('opens a review only while it holds the task for it', async () => {
    const q = Number((await one(`INSERT INTO peer_verification_queue (verification_status, claim_text) VALUES ('pending', 'c') RETURNING id`)).id);
    await held('orch', { task_type: 'peer_verify', metadata: { peer_verification_queue_id: q } });
    expect((await rpc('mel', 'fleet_open_review', { p_queue_id: q, p_lease_minutes: 30 })).status).toBe(403);
    expect((await rpc('orch', 'fleet_open_review', { p_queue_id: q, p_lease_minutes: 30 })).status).toBe(200);
    expect(await one('SELECT verification_status FROM peer_verification_queue WHERE id = $1', [q])).toEqual({ verification_status: 'in_review' });
  });

  it('logs, reports and beats in its own name, whatever name it gives', async () => {
    const beat = { p_status: 'online', p_task_summary: 's', p_tier: 'specialist', p_tasks_completed: 4, p_loop_count: 9, p_current_task_id: null, p_tasks_failed: 0, p_version: 'v', p_service_id: null, p_config: { group: 'BETA' } };
    for (const [fn, args] of [['fleet_heartbeat', beat],
      ['fleet_report', { p_kind: 'log', p: { agent: 'trinity-orch', action: 'a', message: 'm', metadata: {} } }],
      ['fleet_report', { p_kind: 'ask_person', p: { agent_id: 'trinity-orch', task_id: 1, status: 'approved', reason: 'r', context: {} } }],
      ['fleet_report', { p_kind: 'escalate', p: { from_agent: 'trinity-orch', blocker: 'b', status: 'resolved', severity: 'high' } }],
      ['fleet_log_tool_call', { p_tool: 't', p_input: {}, p_output_hash: 'h', p_repid: 1, p_confidence: 0.5, p_autonomy_tier: null, p_hitl_required: false, p_hitl_decision: null }],
      ['fleet_save_settings', { p_system_prompt: 'sp', p_directive_source: null, p_suggested_prompt: null, p_suggestion_status: null, p_suggestion_source: null, p_repid_proof: null, p_dbt_metadata: null }],
    ] as [string, object][]) expect([fn, (await rpc('mel', fn, args)).status < 300]).toEqual([fn, true]);
    const names = (await owner.query(`SELECT agent n FROM trinity_agent_logs UNION SELECT agent_id FROM trinity_hitl_requests UNION SELECT from_agent FROM escalation_log UNION SELECT agent_name FROM tool_call_log
      UNION SELECT agent_name FROM trinity_agent_registry UNION SELECT agent_name FROM agent_heartbeat UNION SELECT agent FROM trinity_heartbeat`)).rows;
    expect(names).toEqual([{ n: 'trinity-mel' }]);
    expect(await one('SELECT status FROM trinity_hitl_requests')).toEqual({ status: 'pending' });
    expect(await one('SELECT reputation_score, system_prompt FROM trinity_agent_registry')).toEqual({ reputation_score: 50, system_prompt: 'sp' });
  });

  it('writes to no table directly, and cannot reach the owner functions or the sign-up list', async () => {
    const id = await held('mel');
    for (const [method, path, body] of [
      ['PATCH', `/trinity_tasks?id=eq.${id}`, { status: 'verified' }], ['POST', '/trinity_tasks', { description: 'x' }], ['DELETE', `/trinity_tasks?id=eq.${id}`],
      ['PATCH', '/trinity_system_config?id=eq.1', { emergency_halt: false }], ['POST', '/tool_call_log', { agent_name: 'trinity-orch' }], ['DELETE', '/tool_call_log?id=gt.0'],
      ['PATCH', '/repid_agents?agent_name=eq.trinity-mel', { current_repid: 9999 }], ['PATCH', '/trinity_agent_registry?agent_name=eq.trinity-mel', { reputation_score: 100 }],
      ['POST', '/trinity_artifacts', { agent: 'trinity-orch' }], ['PATCH', '/fleet_agents?enabled=is.true', { agent_name: 'trinity-orch' }], ['GET', '/fleet_agents'], ['GET', '/repid_agents'], ['GET', '/tool_call_log'],
      ['POST', '/rpc/exec_sql', { query: 'select 1' }], ['POST', '/rpc/fleet_caller', {}], ['POST', '/rpc/fleet_acting_caller', {}],
    ] as [string, string, object?][]) {
      const r = await send('mel', method, path, body);
      expect([method, path, [401, 403, 404].includes(r.status)]).toEqual([method, path, true]);
    }
    expect((await row(id)).status).toBe('doing');
  });

  it('reads what the agent code reads, without the private columns and rows', async () => {
    await held('orch');
    expect((await send('mel', 'GET', '/trinity_tasks')).body).toHaveLength(1);
    const as = async (cols: string, table: string) => {
      await owner.query('BEGIN');
      try {
        await owner.query(`SELECT set_config('request.jwt.claims', '{"jti":"cred-mel"}', true)`);
        await owner.query('SET LOCAL ROLE fleet_trinity_mel');
        return (await owner.query(`SELECT ${cols} FROM ${table}`)).rows;
      } catch (e) { return (e as { code: string }).code; } finally { await owner.query('ROLLBACK'); }
    };
    await owner.query(`GRANT fleet_trinity_mel TO ${OWNER} WITH SET TRUE`);
    expect(await as('key', 'trinity_kv_store')).toEqual([{ key: 'receipt_indexer_cursor:x' }]);
    expect(await as('emergency_halt', 'trinity_system_config')).toEqual([{ emergency_halt: false }]);
    for (const [c, t] of [['emergency_halt_reason', 'trinity_system_config'], ['expected_decision', 'hal_test_cases'], ['prompt_text', 'repid_score_events'], ['reason', 'trinity_hitl_requests']]) expect([c, await as(c, t)]).toEqual([c, '42501']);
  });

  it.each<[string, boolean | null]>([['the halt is on', true], ['the halt cannot be read', null]])('acts on nothing while %s, but can still let go and report', async (_n, value) => {
    const mine = await held('mel');
    const open = await task();
    const due = await task({ is_evergreen: true, recurring_minutes: 1, status: 'done' });
    await halt(value);
    for (const r of [await claim('mel'), await update('mel', mine, { status: 'done' }), await rpc('mel', 'fleet_create_task', { p: { description: 'x' } }),
      await rpc('mel', 'fleet_save_artifact', { p: { task_id: 'self', content: 'x' } }), await rpc('mel', 'fleet_take_repeat_slot', { p_id: due, p_last: null }), await rpc('mel', 'fleet_release_stale_task', { p_id: mine })]) expect(r.status).toBeGreaterThanOrEqual(400);
    expect([(await row(mine)).status, (await row(open)).claimed_by]).toEqual(['doing', null]);
    expect((await rpc('mel', 'fleet_report', { p_kind: 'log', p: { action: 'halted', message: 'm' } })).status).toBeLessThan(300);
    expect((await update('mel', mine, { status: 'pending', claimed_by: null, claimed_at: null })).body).toBe(true);
  });

  it('no claim commits after a halt has', async () => {
    for (let i = 0; i < 30; i++) await task();
    const claims = Array.from({ length: 20 }, () => claim('mel'));
    await halt(true);
    const then = (await one(`SELECT count(*)::int n FROM trinity_tasks WHERE status = 'doing'`)).n;
    await Promise.all(claims);
    expect((await one(`SELECT count(*)::int n FROM trinity_tasks WHERE status = 'doing'`)).n).toBe(then);
  });

  it.each<[string, () => string]>([
    ['a replaced token', () => token('mel', 'cred-old')],
    ['another agent\'s credential id in its own role', () => token('mel', 'cred-orch')],
    ['an agent not switched on', () => token('hdm', 'cred-hdm')],
    ['the shared role itself', () => token('mel', 'cred-mel', 'fleet_agent')],
    ['no credential id', () => jwt.sign({ role: 'fleet_trinity_mel' }, SECRET)],
  ])('refuses %s, for reading and writing', async (_n, make) => {
    await task();
    expect((await send('x', 'POST', '/rpc/fleet_claim_task', { p_skip: null, p_types: null, p_max_claims: 12 }, make())).status).toBe(403);
    for (const t of ['/trinity_tasks', '/trinity_artifacts']) expect((await send('x', 'GET', t, undefined, make())).body).toEqual([]);
  });

  it('switching an agent off cuts it off at once and leaves the others alone', async () => {
    await task();
    await owner.query(`UPDATE fleet_agents SET enabled = false WHERE agent_name = 'trinity-apm'`);
    expect((await claim('apm')).status).toBe(403);
    expect((await claim('mel')).status).toBe(200);
  });

  it('changes nothing when a role already exists, or could reach more than listed', async () => {
    await api?.close(); api = undefined;
    await build();
    await owner.query('GRANT SELECT ON repid_agents TO PUBLIC');
    await expect(owner.query(FORWARD)).rejects.toThrow(/could also: read repid_agents/);
    await owner.query('ROLLBACK');
    expect((await one(`SELECT count(*)::int n FROM pg_roles WHERE rolname LIKE 'fleet\\_%agent' OR rolname LIKE 'fleet\\_trinity%'`)).n).toBe(0);
  });

  it('the undo refuses while an agent uses it, then leaves nothing behind', async () => {
    await build(FORWARD, `UPDATE fleet_agents SET credential_id = 'c', enabled = true WHERE agent_name = 'trinity-mel'`);
    await expect(owner.query(DOWN)).rejects.toThrow(/still in use by trinity-mel/);
    await owner.query('ROLLBACK');
    await owner.query('UPDATE fleet_agents SET enabled = false');
    await owner.query(DOWN);
    expect(await one(`SELECT (SELECT count(*) FROM pg_roles WHERE rolname = ANY($1))::int roles, (SELECT count(*) FROM pg_proc WHERE proname LIKE 'fleet\\_%')::int fns,
      (SELECT count(*) FROM pg_policy WHERE polname LIKE 'fleet\\_%')::int pols, (SELECT count(*) FROM pg_class WHERE relname LIKE 'fleet\\_%')::int tables`, [ROLES])).toEqual({ roles: 0, fns: 0, pols: 0, tables: 0 });
  });
});
