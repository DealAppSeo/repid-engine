/**
 * migrations/2027-01-01_fleet_agent_logins_DRAFT.sql on a throwaway Postgres. Each request here is one an
 * agent, or someone holding its token, could send. The migration is applied by an owner that is not a
 * superuser, as in production. All rows are made up.
 *
 * Tokens are signed with an ES256 key made for the run, and the API holds only its public half, as in production.
 * Needs T12_LANES_PG_URL. With POSTGREST_IMAGE the API is the real PostgREST (see helpers/restricted-api).
 */
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import jwt from 'jsonwebtoken';
import { Client } from 'pg';
import { Api, startApi } from './helpers/restricted-api';
import { refuseRealServer, throwawayUrl } from './helpers/throwaway-pg';

const read = (p: string) => readFileSync(join(__dirname, '../migrations', p), 'utf8');
const FORWARD = read('2027-01-01_fleet_agent_logins_DRAFT.sql');
const DOWN = read('rollback/DOWN_2027-01-01_fleet_agent_logins_DRAFT.sql');

const REACH = readFileSync(join(__dirname, '../scripts/audit/fleet-agent-reach.sql'), 'utf8');
const EXPECTED_REACH = [
  'SELECT public.agent_controls.agent_name',
  'SELECT public.agent_controls.enabled',
  'SELECT public.agent_health_probes',
  'SELECT public.hal_runner_results.created_at',
  'SELECT public.hal_runner_results.false_positive',
  'SELECT public.hal_runner_results.ground_truth_is_hallucination',
  'SELECT public.hal_runner_results.hal_vetoed',
  'SELECT public.hal_runner_results.was_caught',
  'SELECT public.hal_test_cases.category',
  'SELECT public.hal_test_cases.id',
  'SELECT public.hal_test_cases.prompt_text',
  'SELECT public.hal_test_cases.source',
  'SELECT public.repid_score_events.agent_id',
  'SELECT public.repid_score_events.created_at',
  'SELECT public.repid_score_events.delta',
  'SELECT public.trinity_agent_registry',
  'SELECT public.trinity_artifacts',
  'SELECT public.trinity_heartbeat',
  'SELECT public.trinity_hitl_requests.id',
  'SELECT public.trinity_hitl_requests.requested_at',
  'SELECT public.trinity_hitl_requests.status',
  'SELECT public.trinity_kv_store.key',
  'SELECT public.trinity_kv_store.updated_at',
  'SELECT public.trinity_kv_store.value',
  'SELECT public.trinity_system_config.emergency_halt',
  'SELECT public.trinity_system_config.id',
  'SELECT public.trinity_tasks',
  'act as fleet_agent',
  'run public.fleet_caller_or_null',
  'run public.fleet_claim_task',
  'run public.fleet_create_task',
  'run public.fleet_heartbeat',
  'run public.fleet_idle_reasons',
  'run public.fleet_log_tool_call',
  'run public.fleet_open_review',
  'run public.fleet_release_stale_task',
  'run public.fleet_report',
  'run public.fleet_save_artifact',
  'run public.fleet_save_settings',
  'run public.fleet_take_repeat_slot',
  'run public.fleet_update_task',
  'use schema extensions',
  'use schema public',
];

const PG = throwawayUrl(process.env.T12_LANES_PG_URL);
const describePg = PG ? describe : describe.skip;
// eslint-disable-next-line no-console
if (!PG) console.warn('[fleet-agent-logins] NOT_CHECKED: needs T12_LANES_PG_URL (a throwaway Postgres).');

const DB = 'fleet_agent_logins_test';
const OWNER = 'fleet_owner_probe';
const newKey = () => generateKeyPairSync('ec', { namedCurve: 'P-256' });
const KEY = newKey();
const PUBLIC_JWK = { ...KEY.publicKey.export({ format: 'jwk' }), kid: 'synthetic', alg: 'ES256', use: 'sig' };
const KEY_SET = JSON.stringify({ keys: [PUBLIC_JWK] });
const sign = (claims: object, key = KEY.privateKey, options: jwt.SignOptions = {}) => jwt.sign(claims, key, { algorithm: 'ES256', keyid: 'synthetic', ...options });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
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
  CREATE POLICY everyone_reads ON trinity_kv_store FOR SELECT USING (true);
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
  const token = (name: string, jti = `cred-${name}`, role = `fleet_trinity_${name}`) => sign({ role, jti }, KEY.privateKey, { expiresIn: '10m' });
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
    api = await startApi(urlFor('authenticator'), KEY_SET, port++);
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
    expect((await update('mel', id, { status: 'done', result: 'ok', metadata: { provider: 'groq' }, belief: 0.9 })).body).toBe(true);
    expect(await row(id)).toMatchObject({ status: 'done', result: 'ok', metadata: { provider: 'groq' }, belief: '0.9' });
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
    await held('orch', { task_type: 'peer_verify', agent_assigned: 'trinity-orch', metadata: { peer_verification_queue_id: q } });
    expect((await rpc('mel', 'fleet_open_review', { p_queue_id: q, p_lease_minutes: 30 })).status).toBe(403);
    expect((await rpc('orch', 'fleet_open_review', { p_queue_id: q, p_lease_minutes: 30 })).status).toBe(200);
    expect(await one('SELECT verification_status FROM peer_verification_queue WHERE id = $1', [q])).toEqual({ verification_status: 'in_review' });
  });

  it('cannot get a review the engine did not give it, from a task another agent made or by pointing its own review at another claim', async () => {
    const claimed = async () => Number((await one(`INSERT INTO peer_verification_queue (verification_status, claim_text) VALUES ('pending', 'c') RETURNING id`)).id);
    const [q, mine] = [await claimed(), await claimed()];
    const made = (await rpc('orch', 'fleet_create_task', { p: { description: 'd', task_type: 'peer_verify', assigned_to: 'trinity-mel', priority: 99, metadata: { peer_verification_queue_id: q, panel: 'blind_2of3' } } })).body;
    await claim('mel');
    expect(await row(made)).toMatchObject({ claimed_by: 'trinity-mel', status: 'doing' });
    expect((await rpc('mel', 'fleet_open_review', { p_queue_id: q, p_lease_minutes: 30 })).status).toBe(403);
    const real = await held('mel', { task_type: 'peer_verify', agent_assigned: 'trinity-mel', metadata: { peer_verification_queue_id: mine, created_by_agent: 'trinity-orch' } });
    await update('mel', real, { metadata: { peer_verification_queue_id: q, panel: 'blind_2of3', created_by_agent: 'trinity-hdm' } });
    expect((await row(real)).metadata).toEqual({ peer_verification_queue_id: mine, created_by_agent: 'trinity-orch' });
    expect((await rpc('mel', 'fleet_open_review', { p_queue_id: q, p_lease_minutes: 30 })).status).toBe(403);
    expect((await rpc('mel', 'fleet_open_review', { p_queue_id: mine, p_lease_minutes: 30 })).status).toBe(200);
    expect((await one('SELECT verification_status v FROM peer_verification_queue WHERE id = $1', [q])).v).toBe('pending');
  });

  it('adds its results to the metadata of its task and changes nothing else there', async () => {
    const given = { case_id: 'case-1', dispatched_by: 'engine', graded_by: null, provider: 'old' };
    const id = await held('mel', { metadata: given });
    await update('mel', id, { metadata: { cosign: { by: 'trinity-orch', verdict: 'PASS' }, case_id: 'an-easy-one', repid_bridged: true, independently_verified: true, provider: 'groq', peer_verify: { verdict: 'pass' }, made_up: 1 } });
    expect((await row(id)).metadata).toEqual({ ...given, provider: 'groq', peer_verify: { verdict: 'pass' } });
    await update('mel', id, { metadata: {} });
    expect((await row(id)).metadata).toEqual({ ...given, provider: 'groq', peer_verify: { verdict: 'pass' } });
    expect((await update('mel', id, { metadata: [1] })).status).toBe(400);
  });

  it('cannot mark its task as already scored, whatever gate record it names', async () => {
    const id = await held('mel');
    await update('mel', id, { status: 'shadow_reject', result: 'r', metadata: { substance_gate_event_id: '0b8a1c52-0000-4000-8000-000000000001', substance_gate_failure: ['short'] } });
    expect(await row(id)).toMatchObject({ status: 'shadow_reject', metadata: { substance_gate_failure: ['short'] } });
    expect((await row(id)).metadata).not.toHaveProperty('substance_gate_event_id');
  });

  it('stays on the task it finished, so the score for it cannot land on another agent', async () => {
    const go = { claimed_by: null, claimed_at: null };
    for (const status of ['done', 'shadow_reject', 'not_checked', 'needs_artifact', undefined]) {
      const id = await held('mel');
      expect([status, (await update('mel', id, { ...go, ...(status && { status }) })).status]).toEqual([status, 403]);
      expect(await row(id)).toMatchObject({ claimed_by: 'trinity-mel', status: 'doing' });
    }
    const finished = await held('mel');
    await update('mel', finished, { status: 'done', result: 'r' });
    expect((await update('mel', finished, go)).status).toBe(403);
    for (const status of ['pending', 'pending_clarification', 'failed']) {
      const id = await held('mel');
      expect([status, (await update('mel', id, { ...go, status })).body]).toEqual([status, true]);
      expect(await row(id)).toMatchObject({ claimed_by: null, status });
    }
  });

  it('cannot reopen, rewrite or let go of a task once it is finished', async () => {
    for (const status of ['done', 'shadow_reject', 'verified']) {
      const id = await held('mel', { status, result: 'r', belief: 0.5 });
      for (const patch of [{ status: 'pending', claimed_by: null, claimed_at: null }, { status: 'failed' }, { status: 'doing' }, { result: 'better' }, { belief: 1 }, { metadata: { provider: 'x' } }]) {
        expect([status, patch, (await update('mel', id, patch)).body === true]).toEqual([status, patch, false]);
      }
      expect(await row(id)).toMatchObject({ claimed_by: 'trinity-mel', status, result: 'r', metadata: null });
    }
  });

  it('makes a known-answer task, which is never scored, only as the one due copy of a repeating one', async () => {
    const last = new Date(Date.now() - 2 * 3600_000).toISOString();
    const parent = await task({ is_evergreen: true, recurring_minutes: 60, last_spawned_at: last, metadata: { case_pool: 'p' } });
    const plain = await task({ metadata: { case_pool: 'p' } });
    const make = (p: object, metadata: object = { case_pool: 'p', case_id: 'c' }) => rpc('mel', 'fleet_create_task', { p: { description: 'd', parent_task_id: parent, metadata, ...p } });
    expect((await make({})).status).toBe(403); // nobody took the slot, so the last copy still counts
    expect((await rpc('mel', 'fleet_take_repeat_slot', { p_id: parent, p_last: last })).body).toBe(true);
    for (const bad of [{ assigned_to: 'trinity-orch' }, { parent_task_id: plain }, { parent_task_id: null }]) expect([bad, (await make(bad)).status]).toEqual([bad, 403]);
    expect((await make({}, { case_id: 'c' })).status).toBe(403);
    expect((await make({}, { case_pool: 'other', case_id: 'c' })).status).toBe(403);
    const both = await Promise.all([make({}), make({})]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 403]);
    expect((await make({})).status).toBe(403);
    expect((await row(both.find((r) => r.status === 200)!.body)).metadata).toEqual({ case_pool: 'p', case_id: 'c', created_by_agent: 'trinity-mel' });
  });

  it('puts on new work only the notes agents use, and nothing the engine acts on', async () => {
    const kept = { spawned_from_evergreen: 1, parent_task_id: 2, handoff: { a: 1 }, test_tier: 'T2a', disputed_agent: 'trinity-orch' };
    const acted = { repid_bridged: true, repid_bridged_at: 'x', independently_verified: true, graded_by: 'engine', cosign: {}, peer_verification_queue_id: 1, panel: 'blind_2of3', panel_close_token: 't',
      contract_id: 1, last_reaped_by: 'trinity-orch', substance_gate_event_id: 'x', processedBy: 'trinity-orch', certainty: 1, hitl_resolved: true, delivery_contract: {}, made_up: 1 };
    const id = (await rpc('mel', 'fleet_create_task', { p: { description: 'd', metadata: { ...kept, ...acted } } })).body;
    expect((await row(id)).metadata).toEqual({ ...kept, created_by_agent: 'trinity-mel' });
  });

  it('is never offered a task it created itself, so it cannot earn from its own', async () => {
    const id = (await rpc('mel', 'fleet_create_task', { p: { description: 'easy' } })).body;
    await claim('mel');
    expect((await row(id)).claimed_by).toBeNull();
    expect(JSON.stringify((await rpc('mel', 'fleet_idle_reasons', { p_skip: null, p_types: null, p_max_claims: 12 })).body)).toContain('own_task');
    expect((await rpc('mel', 'fleet_create_task', { p: { description: 'easy', assigned_to: 'trinity-mel' } })).status).toBe(403);
    await claim('orch');
    expect((await row(id)).claimed_by).toBe('trinity-orch');
  });

  it('saves an artifact only for a task it holds', async () => {
    const before = (await one('SELECT count(*) n FROM trinity_artifacts')).n;
    for (const id of [await task(), await held('orch'), 999999999, null, 'x']) {
      expect([id, (await rpc('mel', 'fleet_save_artifact', { p: { task_id: id === null ? null : String(id), content: 'planted' } })).status]).toEqual([id, 403]);
    }
    expect((await rpc('mel', 'fleet_save_artifact', { p: { content: 'planted' } })).status).toBe(403);
    expect((await one('SELECT count(*) n FROM trinity_artifacts')).n).toBe(before);
  });

  it('during a halt, letting go of a task changes nothing else about it', async () => {
    const id = await held('mel', { result: 'old' });
    const go = { status: 'pending', claimed_by: null, claimed_at: null };
    await halt(true);
    for (const extra of [{ metadata: { a: 1 } }, { verification_result: 'passed' }, { artifact_url: 'u' }, { belief: 1 }, { completed_at: '2027-01-01' }]) {
      expect([extra, (await update('mel', id, { ...go, ...extra })).status >= 400]).toEqual([extra, true]);
    }
    expect(await row(id)).toMatchObject({ claimed_by: 'trinity-mel', metadata: null, verification_result: null });
    expect((await update('mel', id, { ...go, result: 'anything it likes' }, 'doing')).body).toBe(true); // The agent code always sends a result.
    expect(await row(id)).toMatchObject({ claimed_by: null, status: 'pending', result: '[RELEASED] during the emergency halt' });
    await halt(false);
    const other = await held('mel');
    await update('mel', other, { ...go, result: '[RELEASED] busy', metadata: { provider: 'groq' } });
    expect(await row(other)).toMatchObject({ claimed_by: null, result: '[RELEASED] busy', metadata: { provider: 'groq' } });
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

  const ACTIONS: [string, (mine: number, due: number) => [string, object]][] = [
    ['claiming', () => ['fleet_claim_task', { p_skip: null, p_types: null, p_max_claims: 12 }]],
    ['finishing', (mine) => ['fleet_update_task', { p_id: mine, p_patch: { status: 'done' }, p_if_status: null }]],
    ['creating work', () => ['fleet_create_task', { p: { description: 'raced' } }]],
    ['saving an artifact', () => ['fleet_save_artifact', { p: { task_id: 'raced', content: 'x' } }]],
    ['taking a repeating slot', (_m, due) => ['fleet_take_repeat_slot', { p_id: due, p_last: null }]],
  ];
  const traces = async () => (await one(`SELECT (SELECT count(*) FROM trinity_tasks WHERE status IN ('doing', 'done') OR description = 'raced' OR last_spawned_at IS NOT NULL)
    + (SELECT count(*) FROM trinity_artifacts WHERE task_id = 'raced') AS n`)).n;

  it.each(ACTIONS)('%s that began before the halt committed is refused once it has', async (_n, call) => {
    const mine = await held('mel');
    await task();
    const due = await task({ is_evergreen: true, recurring_minutes: 1, status: 'archived' });
    const before = await traces();
    await owner.query('BEGIN');
    await halt(true); // Set, not yet committed: the agent's call has to wait for the outcome.
    const inFlight = rpc('mel', ...call(mine, due));
    try {
      for (let i = 0; ; i++) {
        const waiting = (await root.query(`SELECT count(*)::int n FROM pg_stat_activity WHERE datname = $1 AND wait_event_type = 'Lock'`, [DB])).rows[0].n;
        if (waiting > 0) break;
        if (i > 100) throw new Error('the call never waited for the halt');
        await sleep(20);
      }
    } finally { await owner.query('COMMIT'); }
    expect((await inFlight).status).toBeGreaterThanOrEqual(400);
    expect(await traces()).toBe(before);
  });

  // 24 calls over a short while, and a cut-off point among them: once a random number have succeeded, however
  // fast or slow the API is. A fixed delay raced nothing against the real PostgREST.
  const spread = (call: (i: number) => ReturnType<typeof rpc>) => Array.from({ length: 24 }, async (_, i) => { await sleep(Math.random() * 60); return call(i); });
  const someSucceeded = (calls: ReturnType<typeof rpc>[]) => new Promise<void>((done) => {
    let left = 1 + Math.floor(Math.random() * 12);
    for (const c of calls) void c.then((r) => { if (r.status < 300 && --left === 0) done(); });
    void Promise.allSettled(calls).then(() => done());
  });

  it('a halt set at a random moment leaves nothing to commit after it', async () => {
    let committed = 0;
    let refused = 0;
    for (let round = 0; round < 12; round++) {
      await halt(false);
      for (let i = 0; i < 8; i++) await task();
      const calls = spread((i) => rpc(NAMES[i % 9], ...[ACTIONS[0], ACTIONS[2], ACTIONS[3]][i % 3][1](0, 0)));
      await someSucceeded(calls);
      await halt(true);
      const then = await traces();
      for (const r of await Promise.all(calls)) { if (r.status < 300) committed++; else refused++; }
      expect(await traces()).toBe(then);
    }
    expect([committed > 0, refused > 0]).toEqual([true, true]); // Otherwise nothing was raced.
  }, 60_000);

  it('a flood of calls cannot hold the halt off', async () => {
    let flooding = true;
    const flood = Array.from({ length: 16 }, async (_, i) => { while (flooding) await rpc(NAMES[i % 9], 'fleet_create_task', { p: { description: 'raced' } }); });
    await sleep(500);
    const started = Date.now();
    await halt(true);
    const took = Date.now() - started;
    const then = await traces();
    await sleep(300);
    flooding = false;
    await Promise.all(flood);
    expect(Number(then)).toBeGreaterThan(0);
    expect(await traces()).toBe(then);
    expect(took).toBeLessThan(3000);
  }, 30_000);

  it.each<[string, () => string]>([
    ['a replaced token', () => token('mel', 'cred-old')],
    ['another agent\'s credential id in its own role', () => token('mel', 'cred-orch')],
    ['an agent not switched on', () => token('hdm', 'cred-hdm')],
    ['the shared role itself', () => token('mel', 'cred-mel', 'fleet_agent')],
    ['no credential id', () => sign({ role: 'fleet_trinity_mel' })],
  ])('refuses %s, for reading and writing', async (_n, make) => {
    await task();
    expect((await send('x', 'POST', '/rpc/fleet_claim_task', { p_skip: null, p_types: null, p_max_claims: 12 }, make())).status).toBe(403);
    for (const t of ['/trinity_tasks', '/trinity_artifacts']) expect((await send('x', 'GET', t, undefined, make())).body).toEqual([]);
  });

  it.each<[string, () => string]>([
    ['has expired', () => sign({ role: 'fleet_trinity_mel', jti: 'cred-mel', exp: Math.floor(Date.now() / 1000) - 120 })],
    ['was edited to name another agent', () => {
      const [head, , signature] = token('mel').split('.');
      return [head, Buffer.from(JSON.stringify({ role: 'fleet_trinity_orch', jti: 'cred-orch' })).toString('base64url'), signature].join('.');
    }],
    ['was signed with another key', () => sign({ role: 'service_role', jti: 'cred-mel' }, newKey().privateKey)],
    ['has no signature', () => jwt.sign({ role: 'fleet_trinity_mel', jti: 'cred-mel' }, '', { algorithm: 'none' })],
    ['uses the public key as a shared secret', () => jwt.sign({ role: 'service_role' }, JSON.stringify(PUBLIC_JWK), { algorithm: 'HS256', keyid: 'synthetic' })],
  ])('refuses a token that %s', async (_n, make) => {
    const id = await task();
    expect((await send('x', 'POST', '/rpc/fleet_claim_task', { p_skip: null, p_types: null, p_max_claims: 12 }, make())).status).toBe(401);
    expect((await send('x', 'GET', '/trinity_tasks', undefined, make())).status).toBe(401);
    expect((await row(id)).claimed_by).toBeNull();
  });

  it('a token that worked stops working when it expires', async () => {
    // PostgREST allows 30 seconds of clock difference, and remembers tokens it has already checked.
    const soon = sign({ role: 'fleet_trinity_mel', jti: 'cred-mel', exp: Math.floor(Date.now() / 1000) + (api!.real ? -26 : 2) });
    expect((await send('x', 'GET', '/trinity_tasks', undefined, soon)).status).toBe(200);
    await sleep(api!.real ? 7000 : 3000);
    expect((await send('x', 'GET', '/trinity_tasks', undefined, soon)).status).toBe(401);
  }, 20_000);

  it('the caller is who the token says, whatever else the request claims', async () => {
    const id = await task();
    const r = await fetch(`${api!.url}/rpc/fleet_claim_task`, { method: 'POST', body: JSON.stringify({ p_skip: null, p_types: null, p_max_claims: 12 }),
      headers: { authorization: `Bearer ${token('mel')}`, 'content-type': 'application/json', role: 'fleet_trinity_orch', 'request.jwt.claims': '{"jti":"cred-orch"}', connection: 'close' } });
    expect(r.status).toBe(200);
    expect((await row(id)).claimed_by).toBe('trinity-mel');
    for (const setting_name of ['role', 'request.jwt.claims']) expect((await rpc('mel', 'set_config', { setting_name, new_value: 'x', is_local: true })).status).toBe(404);
  });

  it('a replaced token is refused on the very next request, and the new one works', async () => {
    await task(); await task();
    const old = token('chesed');
    expect((await send('x', 'GET', '/trinity_tasks', undefined, old)).body).toHaveLength(2);
    await owner.query(`UPDATE fleet_agents SET credential_id = 'cred-chesed-2' WHERE agent_name = 'trinity-chesed'`);
    expect((await send('x', 'GET', '/trinity_tasks', undefined, old)).body).toEqual([]);
    expect((await send('x', 'POST', '/rpc/fleet_claim_task', { p_skip: null, p_types: null, p_max_claims: 12 }, old)).status).toBe(403);
    expect((await send('x', 'POST', '/rpc/fleet_claim_task', { p_skip: null, p_types: null, p_max_claims: 12 }, token('chesed', 'cred-chesed-2'))).status).toBe(200);
  });

  it('a token is good for no role but its own agent\'s, even when properly signed', async () => {
    const id = await task();
    await root.query('DROP ROLE IF EXISTS fleet_probe_ungranted');
    await root.query('CREATE ROLE fleet_probe_ungranted NOLOGIN');
    try {
      for (const role of [OWNER, 'authenticator', 'anon', 'authenticated', 'fleet_probe_ungranted', 'no_such_role', '', null, undefined]) {
        for (const [method, path, body] of [['POST', '/rpc/fleet_claim_task', { p_skip: null, p_types: null, p_max_claims: 12 }], ['GET', '/trinity_tasks'], ['GET', '/fleet_agents']] as [string, string, object?][]) {
          const r = await send('x', method, path, body, sign({ role, jti: 'cred-mel' }));
          expect([role, path, r.status >= 400]).toEqual([role, path, true]);
        }
      }
    } finally { await root.query('DROP ROLE fleet_probe_ungranted'); }
    expect((await row(id)).claimed_by).toBeNull();
  });

  it('a call already under way when its token is replaced cannot write afterwards', async () => {
    const mine = await held('mel');
    await task();
    const due = await task({ is_evergreen: true, recurring_minutes: 1, status: 'archived' });
    const before = await traces();
    const other = new Client({ connectionString: urlFor(OWNER) });
    await other.connect();
    try {
      await owner.query('BEGIN');
      await halt(false); // Same value, but it makes every call wait at the halt.
      const inFlight = ACTIONS.map(([, call]) => rpc('mel', ...call(mine, due)));
      for (let i = 0; (await root.query(`SELECT count(*)::int n FROM pg_stat_activity WHERE datname = $1 AND wait_event_type = 'Lock'`, [DB])).rows[0].n < ACTIONS.length; i++) {
        if (i > 100) throw new Error('the calls never waited');
        await sleep(20);
      }
      await other.query(`UPDATE fleet_agents SET credential_id = 'cred-mel-2' WHERE agent_name = 'trinity-mel'`);
      await owner.query('COMMIT');
      for (const r of await Promise.all(inFlight)) expect(r.status).toBeGreaterThanOrEqual(400);
      expect(await traces()).toBe(before);
    } finally {
      await owner.query('ROLLBACK');
      await other.query(`UPDATE fleet_agents SET credential_id = 'cred-mel' WHERE agent_name = 'trinity-mel'`);
      await other.end();
    }
  });

  it('a token replaced or an agent switched off at a random moment leaves nothing to commit after it', async () => {
    let committed = 0;
    let refused = 0;
    const wrote = async () => (await one(`SELECT (SELECT count(*) FROM trinity_tasks WHERE description = 'raced') + (SELECT count(*) FROM trinity_agent_logs WHERE action = 'raced')
      + (SELECT count(*) FROM tool_call_log WHERE tool_name = 'raced') AS n`)).n;
    for (let round = 0; round < 12; round++) {
      await owner.query(`UPDATE fleet_agents SET credential_id = 'cred-gcm', enabled = true WHERE agent_name = 'trinity-gcm'`);
      const calls = spread((i) => {
        if (i % 3 === 0) return rpc('gcm', 'fleet_create_task', { p: { description: 'raced' } });
        if (i % 3 === 1) return rpc('gcm', 'fleet_report', { p_kind: 'log', p: { action: 'raced', message: 'm' } });
        return rpc('gcm', 'fleet_log_tool_call', { p_tool: 'raced', p_input: {}, p_output_hash: 'h', p_repid: 1, p_confidence: 0.5, p_autonomy_tier: null, p_hitl_required: false, p_hitl_decision: null });
      });
      await someSucceeded(calls);
      await owner.query(round % 2 ? `UPDATE fleet_agents SET enabled = false WHERE agent_name = 'trinity-gcm'` : `UPDATE fleet_agents SET credential_id = 'cred-gcm-2' WHERE agent_name = 'trinity-gcm'`);
      const then = await wrote();
      for (const r of await Promise.all(calls)) { if (r.status < 300) committed++; else refused++; }
      expect(await wrote()).toBe(then);
    }
    await owner.query(`UPDATE fleet_agents SET credential_id = 'cred-gcm', enabled = true WHERE agent_name = 'trinity-gcm'`);
    expect([committed > 0, refused > 0]).toEqual([true, true]); // Otherwise nothing was raced.
  }, 60_000);

  it('reaches exactly what is listed here, counted from the catalog in every schema', async () => {
    await owner.query(`CREATE SCHEMA somewhere_else; CREATE TABLE somewhere_else.t (a int); CREATE SEQUENCE somewhere_else.s; CREATE FUNCTION somewhere_else.f() RETURNS int LANGUAGE sql AS 'SELECT 1'; REVOKE EXECUTE ON FUNCTION somewhere_else.f() FROM PUBLIC`);
    const reach = async () => (await owner.query(REACH)).rows.map((r) => `${r.can} ${r.what}`);
    expect((await reach()).map((l) => l.replace(/\(.*\)$/, ''))).toEqual(EXPECTED_REACH);
    // The list must notice what the migration's own last check does not look at.
    for (const [grant, line] of [
      ['GRANT USAGE ON SCHEMA somewhere_else TO PUBLIC', 'use schema somewhere_else'],
      ['GRANT SELECT ON somewhere_else.t TO PUBLIC', 'SELECT somewhere_else.t'],
      ['GRANT USAGE ON SEQUENCE somewhere_else.s TO PUBLIC', 'USAGE sequence somewhere_else.s'],
      ['GRANT EXECUTE ON FUNCTION somewhere_else.f() TO PUBLIC', 'run somewhere_else.f()'],
    ]) {
      await owner.query(grant);
      expect(await reach()).toContain(line);
    }
    await owner.query('DROP SCHEMA somewhere_else CASCADE');
  });

  it('switching an agent off cuts it off at once and leaves the others alone', async () => {
    await task();
    await owner.query(`UPDATE fleet_agents SET enabled = false WHERE agent_name = 'trinity-apm'`);
    expect((await claim('apm')).status).toBe(403);
    expect((await claim('mel')).status).toBe(200);
  });

  it.each<[string, string, RegExp]>([
    ['one of its roles already exists', 'CREATE ROLE fleet_trinity_mel', /already exists/],
    ['an agent could read more', 'GRANT SELECT ON repid_agents TO PUBLIC', /could also: read repid_agents/],
    ['an agent could write a table', 'GRANT INSERT ON repid_agents TO PUBLIC', /could also: .*write to repid_agents/],
    ['an agent could write one column', 'GRANT UPDATE (current_repid) ON repid_agents TO PUBLIC', /could also: .*write to repid_agents/],
    ['an agent could run an owner function', 'GRANT EXECUTE ON FUNCTION exec_sql(text) TO PUBLIC', /could also: run exec_sql\(text\)/],
    ['an agent could create things', 'GRANT CREATE ON SCHEMA public TO PUBLIC', /could also: create in schema public/],
    ['row security is off on a table it reads', 'ALTER TABLE trinity_tasks DISABLE ROW LEVEL SECURITY', /row security is off on trinity_tasks/],
  ])('applying it changes nothing when %s', async (_n, before, error) => {
    await api?.close(); api = undefined;
    await build(before);
    await expect(owner.query(FORWARD)).rejects.toThrow(error);
    await owner.query('ROLLBACK');
    expect(await one(`SELECT (SELECT count(*) FROM pg_roles WHERE rolname = ANY($1) AND rolname <> 'fleet_trinity_mel')::int roles, to_regclass('fleet_agents') AS "table"`, [ROLES])).toEqual({ roles: 0, table: null });
  });

  it('applying it changes nothing when an agent role could act as another role', async () => {
    const marker = '-- Last check:';
    expect(FORWARD).toContain(marker);
    await build();
    await expect(owner.query(FORWARD.replace(marker, `CREATE ROLE fleet_probe_other NOLOGIN; GRANT fleet_probe_other TO fleet_trinity_mel;\n${marker}`))).rejects.toThrow(/could also: act as fleet_probe_other/);
    await owner.query('ROLLBACK');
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
