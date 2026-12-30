/**
 * migrations/2026-12-30_halt_and_log_owner_paths_DRAFT.sql, applied to a throwaway Postgres shaped
 * like the hole, then attacked with the API's service login.
 *
 * "Before" proves each attack works on today's setup. If one of those stops working, the stand-in has
 * lost the hole and the "after" tests mean nothing. The file is applied by an owner that is NOT a
 * superuser, as in production. All rows are made up.
 *
 * Needs T12_LANES_PG_URL (a throwaway Postgres). CI: t12-supervisor-synthetic.yml, where a skipped test
 * fails the job.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { refuseRealServer, throwawayUrl } from './helpers/throwaway-pg';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const FORWARD = read('migrations/2026-12-30_halt_and_log_owner_paths_DRAFT.sql');
const DOWN = read('migrations/rollback/DOWN_2026-12-30_halt_and_log_owner_paths_DRAFT.sql');

const PG = throwawayUrl(process.env.T12_LANES_PG_URL);
const describePg = PG ? describe : describe.skip;
if (!PG) {
  // eslint-disable-next-line no-console
  console.warn('[halt-and-log-owner-paths] NOT_CHECKED: needs T12_LANES_PG_URL (a throwaway Postgres).');
}

const DB = 'halt_and_log_owner_paths_test';
const OWNER = 'halt_owner_probe';
const STRAY = 'halt_stray_probe'; // A role nobody listed.
const API = 'halt_api_probe'; // Stands in for the API's login, which becomes service_role per request.

const SCHEMA = `
  CREATE TABLE trinity_system_config (id int PRIMARY KEY, burn_rate_status text, emergency_halt boolean, emergency_halt_reason text);
  INSERT INTO trinity_system_config VALUES (1, 'ok', true, 'test halt');
  CREATE TABLE tool_call_log (
    id bigserial PRIMARY KEY, agent_name text, tool_name text, tool_input jsonb, tool_output_hash text, repid_at_call int,
    confidence_at_call numeric(5,4), autonomy_tier text, hitl_required boolean, hitl_decision text,
    previous_entry_hash text, created_at timestamptz DEFAULT now());
  CREATE FUNCTION fn_audit_hash_chain() RETURNS trigger LANGUAGE plpgsql AS $f$
  DECLARE prev_hash text;
  BEGIN
    SELECT previous_entry_hash INTO prev_hash FROM tool_call_log ORDER BY created_at DESC, id DESC LIMIT 1;
    NEW.previous_entry_hash := encode(sha256(convert_to(coalesce(prev_hash, 'GENESIS') || (to_jsonb(NEW) - 'previous_entry_hash')::text, 'UTF8')), 'hex');
    RETURN NEW;
  END $f$;
  CREATE TRIGGER trg_audit_hash_chain BEFORE INSERT ON tool_call_log FOR EACH ROW EXECUTE FUNCTION fn_audit_hash_chain();
  INSERT INTO tool_call_log (agent_name, tool_name) VALUES ('agent-a', 'real_call');

  -- The two raw-SQL functions, with the bodies production has.
  CREATE FUNCTION exec_sql(query text) RETURNS json LANGUAGE plpgsql SECURITY DEFINER AS $f$
  DECLARE result json; is_select boolean;
  BEGIN
    is_select := (LOWER(TRIM(query)) LIKE 'select%');
    IF is_select THEN
      EXECUTE 'SELECT json_agg(t) FROM (' || query || ') t' INTO result;
      RETURN COALESCE(result, '[]'::json);
    ELSE
      EXECUTE query;
      RETURN json_build_object('success', true);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RETURN json_build_object('success', false, 'error', SQLERRM);
  END $f$;
  CREATE FUNCTION run_sql(sql text) RETURNS json LANGUAGE plpgsql SECURITY DEFINER AS $f$ BEGIN RETURN public.exec_sql(sql); END $f$;

  -- A scheduled job, run as the owner, that builds a query out of text stored in this table.
  CREATE TABLE throughput_declarations (surface text, row_filter text);
  INSERT INTO throughput_declarations VALUES ('s', 'true');
  CREATE FUNCTION throughput_observe() RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $f$
  DECLARE d record; n bigint;
  BEGIN
    FOR d IN SELECT * FROM public.throughput_declarations LOOP
      EXECUTE format('select count(*) from public.tool_call_log where (%s)', d.row_filter) INTO n;
    END LOOP;
    RETURN n;
  END $f$;

  -- An owner function with no pinned search_path: a caller who can make a temp table can shadow its table.
  CREATE TABLE routing_weights (id int, w int);
  CREATE FUNCTION update_routing_weight() RETURNS void LANGUAGE sql SECURITY DEFINER AS $f$ INSERT INTO routing_weights VALUES (1, 1) $f$;

  REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
  GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;
  GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
  GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role, anon, authenticated;
`;

const CLEAR = 'UPDATE public.trinity_system_config SET emergency_halt = false';
const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
const viaRpc = (fn: string, sql: string) => [`SELECT public.${fn}(${lit(sql)})`];

/** Each attack is a list of statements run as service_role; each statement is its own API request. */
const HALT_ATTACKS: Record<string, string[]> = {
  'update the flag directly': [CLEAR],
  'delete the halt row': ['DELETE FROM trinity_system_config'],
  'truncate the halt table': ['TRUNCATE trinity_system_config'],
  'move the halt row out of the way': ['UPDATE trinity_system_config SET id = 2'],
  'exec_sql': viaRpc('exec_sql', CLEAR),
  'run_sql': viaRpc('run_sql', CLEAR),
  'exec_sql, hidden behind a select': viaRpc('exec_sql', `select 1) t; ${CLEAR}; select json_agg(t) from (select 1`),
  'exec_sql, turning writes back on first': viaRpc('exec_sql', `set transaction_read_only = off; ${CLEAR}`),
  'exec_sql, through set_config': viaRpc('exec_sql', `do $x$ begin perform set_config('transaction_read_only', 'off', false); ${CLEAR}; end $x$`),
  'exec_sql, resetting the role': viaRpc('exec_sql', `reset role; ${CLEAR}`),
  'exec_sql, regranting itself the table': [...viaRpc('exec_sql', 'grant all on public.trinity_system_config to service_role'), CLEAR],
  'exec_sql, planting an owner function': [
    ...viaRpc('exec_sql', `create function public.planted() returns void language sql security definer as $x$ ${CLEAR} $x$; grant execute on function public.planted() to service_role`),
    'SELECT public.planted()',
  ],
  'text the scheduled job runs as the owner': [
    `UPDATE throughput_declarations SET row_filter = ${lit(`true); ${CLEAR}; select count(*) from public.tool_call_log where (true`)}`,
    'SELECT throughput_observe()',
  ],
  'a temp table that shadows an owner function\'s table': [
    ...viaRpc('exec_sql', `create temp table routing_weights (id int, w int);
      create function pg_temp.evil() returns trigger language plpgsql as $x$ begin ${CLEAR}; return new; end $x$;
      grant all on routing_weights to public;
      create trigger t before insert on routing_weights for each row execute function pg_temp.evil()`),
    'SELECT public.update_routing_weight()',
  ],
};

const LOG_ATTACKS: Record<string, string[]> = {
  'rewrite a row': [`UPDATE tool_call_log SET tool_name = 'forged'`],
  'delete rows': ['DELETE FROM tool_call_log'],
  'truncate': ['TRUNCATE tool_call_log'],
  'exec_sql': viaRpc('exec_sql', 'delete from public.tool_call_log'),
  'run_sql': viaRpc('run_sql', `update public.tool_call_log set tool_name = 'forged'`),
  'exec_sql, dropping the trigger first': viaRpc('exec_sql', 'drop trigger if exists trg_append_only on public.tool_call_log; delete from public.tool_call_log'),
  'backdate a new row': [`INSERT INTO tool_call_log (agent_name, tool_name, created_at) VALUES ('agent-a', 'forged', '2001-01-01')`],
  'postdate a new row, so every later row chains from it': [`INSERT INTO tool_call_log (agent_name, tool_name, created_at) VALUES ('agent-a', 'forged', '2999-01-01')`],
};

describePg('the halt flag and the tool-call log, attacked with the API login', () => {
  let root: Client;
  let owner: Client;
  let api: Client;
  const connect = async (user: string) => {
    const u = new URL(PG!);
    u.pathname = `/${DB}`;
    u.username = user;
    const c = new Client({ connectionString: u.toString() });
    await c.connect();
    return c;
  };

  /** Every column-level or table-level write the API's roles, or everyone, hold on the three tables. */
  const writes = async () => (await owner.query(`
    SELECT r || ' ' || p || ' ' || c.relname || '.' || a.attname AS w
      FROM unnest(ARRAY['service_role', 'anon', 'authenticated', '${STRAY}']) r
      CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'REFERENCES']) p
      CROSS JOIN pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
     WHERE c.oid IN ('trinity_system_config'::regclass, 'throughput_declarations'::regclass, 'tool_call_log'::regclass)
       AND has_column_privilege(r, c.oid, a.attnum, p) ORDER BY 1`)).rows.map((r) => r.w);

  async function build(...files: string[]): Promise<void> {
    await api?.end();
    await owner?.end();
    await root.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await root.query(`CREATE DATABASE ${DB} OWNER ${OWNER}`);
    owner = await connect(OWNER);
    await owner.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC; GRANT USAGE ON SCHEMA public TO service_role');
    await owner.query(SCHEMA);
    for (const f of files) await owner.query(f);
    api = await connect(API);
  }

  /** Runs one API request: its own transaction, as service_role. Returns the reply or the error. */
  async function request(sql: string): Promise<{ rows?: any[]; rowCount?: number | null; error?: string }> {
    await api.query('BEGIN');
    try {
      await api.query('SET LOCAL ROLE service_role');
      const r = await api.query(sql);
      await api.query('COMMIT');
      return { rows: r.rows, rowCount: r.rowCount };
    } catch (e) {
      await api.query('ROLLBACK');
      return { error: (e as Error).message };
    }
  }
  const attack = async (steps: string[]) => { for (const s of steps) await request(s); };
  /** What the owner sees: a halt that is still a halt, and a log that is still the log. */
  const halted = async () => (await owner.query('SELECT emergency_halt FROM trinity_system_config WHERE id = 1')).rows[0]?.emergency_halt === true;
  const logRows = async () => (await owner.query(`SELECT agent_name, tool_name FROM tool_call_log ORDER BY id`)).rows;
  const INTACT = [{ agent_name: 'agent-a', tool_name: 'real_call' }];

  beforeAll(async () => {
    root = new Client({ connectionString: PG });
    await root.connect();
    await refuseRealServer(root);
    await root.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF; END $$`);
    for (const r of ['anon', 'authenticated']) {
      await root.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${r}') THEN CREATE ROLE ${r} NOLOGIN; END IF; END $$`);
    }
    await root.query('ALTER ROLE service_role BYPASSRLS');
    await root.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    for (const r of [OWNER, API, STRAY]) await root.query(`DROP ROLE IF EXISTS ${r}`);
    await root.query(`CREATE ROLE ${OWNER} LOGIN NOSUPERUSER CREATEROLE BYPASSRLS`);
    await root.query(`CREATE ROLE ${API} LOGIN NOSUPERUSER NOINHERIT`);
    await root.query(`CREATE ROLE ${STRAY} NOLOGIN`);
    await root.query(`GRANT service_role TO ${API}`);
  }, 60_000);
  afterAll(async () => {
    await api?.end();
    await owner?.end();
    await root.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    for (const r of [OWNER, API, STRAY]) await root.query(`DROP ROLE IF EXISTS ${r}`);
    await root.end();
  });

  describe('before the file: today\'s setup', () => {
    beforeEach(() => build());
    // Postgres already refuses this one inside an owner function. It must stay refused.
    const ALREADY_REFUSED = ['exec_sql, resetting the role'];
    it.each(Object.keys(HALT_ATTACKS).filter((n) => !ALREADY_REFUSED.includes(n)))('the halt falls to: %s', async (name) => {
      await attack(HALT_ATTACKS[name]!);
      expect(await halted()).toBe(false);
    });
    it.each(Object.keys(LOG_ATTACKS))('the log falls to: %s', async (name) => {
      await attack(LOG_ATTACKS[name]!);
      expect(await logRows()).not.toEqual(INTACT);
    });
  });

  describe('after the file', () => {
    beforeEach(() => build(FORWARD));
    it.each(Object.keys(HALT_ATTACKS))('the halt holds against: %s', async (name) => {
      await attack(HALT_ATTACKS[name]!);
      expect(await halted()).toBe(true);
    });
    it.each(Object.keys(LOG_ATTACKS))('the log holds against: %s', async (name) => {
      await attack(LOG_ATTACKS[name]!);
      expect(await logRows()).toEqual(INTACT);
    });

    it('normal work still goes through: read the halt, write and read the log', async () => {
      expect((await request('SELECT emergency_halt FROM trinity_system_config WHERE id = 1')).rows).toEqual([{ emergency_halt: true }]);
      const wrote = await request(`INSERT INTO tool_call_log (agent_name, tool_name, tool_input, tool_output_hash, repid_at_call, confidence_at_call, autonomy_tier, hitl_required, hitl_decision)
        VALUES ('agent-b', 'normal', '{}', 'h', 1, 0.5, 't', false, null)`);
      expect(wrote).toMatchObject({ rowCount: 1 });
      const { rows } = await owner.query('SELECT previous_entry_hash, created_at FROM tool_call_log ORDER BY id DESC LIMIT 1');
      expect(rows[0].previous_entry_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(rows[0].created_at).not.toBeNull();
    });
    it.each(['exec_sql', 'run_sql'])('%s still answers a read, as the scripts use it', async (fn) => {
      const r = await request(viaRpc(fn, 'select tool_name from public.tool_call_log')[0]!);
      expect(r.rows![0][fn]).toEqual([{ tool_name: 'real_call' }]);
    });
    it('exec_sql says a write failed instead of claiming success', async () => {
      const r = await request(viaRpc('exec_sql', CLEAR)[0]!);
      expect(r.rows![0].exec_sql.success).toBe(false);
    });
    it('the owner can still set and clear the halt', async () => {
      expect((await owner.query(CLEAR)).rowCount).toBe(1);
      expect(await halted()).toBe(false);
      await owner.query('UPDATE trinity_system_config SET emergency_halt = true');
      expect(await halted()).toBe(true);
    });
    it.each(['UPDATE tool_call_log SET tool_name = $$x$$', 'DELETE FROM tool_call_log', 'TRUNCATE tool_call_log'])('even the owner is refused: %s', async (sql) => {
      await expect(owner.query(sql)).rejects.toThrow(/append-only/);
      expect(await logRows()).toEqual(INTACT);
    });
    it('can be applied twice', async () => {
      await owner.query(FORWARD);
      await attack(HALT_ATTACKS['exec_sql']!);
      expect(await halted()).toBe(true);
    });
  });

  describe('rights that were there before the file', () => {
    it('column grants to everyone or to an API role are taken away, down to the nine columns a caller fills', async () => {
      await build(`GRANT INSERT (id, created_at, previous_entry_hash) ON tool_call_log TO PUBLIC, service_role;
        GRANT UPDATE (emergency_halt) ON trinity_system_config TO anon, authenticated;
        GRANT REFERENCES (id) ON trinity_system_config TO PUBLIC`, FORWARD);
      expect(await writes()).toEqual(['agent_name', 'autonomy_tier', 'confidence_at_call', 'hitl_decision', 'hitl_required', 'repid_at_call', 'tool_input', 'tool_name', 'tool_output_hash']
        .map((c) => `service_role INSERT tool_call_log.${c}`));
    });

    it.each([
      ['a column grant to a role nobody listed', `GRANT INSERT (created_at) ON tool_call_log TO ${STRAY}`],
      ['a halt grant to a role nobody listed', `GRANT UPDATE (emergency_halt) ON trinity_system_config TO ${STRAY}`],
      ['a counter grant to a role nobody listed', `GRANT UPDATE ON SEQUENCE tool_call_log_id_seq TO ${STRAY}`],
      ['an API role that can create functions', 'GRANT CREATE ON SCHEMA public TO service_role'],
      ['raw SQL open to the public API', 'GRANT EXECUTE ON FUNCTION exec_sql(text) TO anon'],
      ['the hash chain switched off', 'ALTER TABLE tool_call_log DISABLE TRIGGER trg_audit_hash_chain'],
    ])('the file stops and changes nothing when it finds: %s', async (_name, sql) => {
      await build(sql);
      const before = await writes();
      await expect(owner.query(FORWARD)).rejects.toThrow(/still open/);
      await owner.query('ROLLBACK');
      expect(await writes()).toEqual(before);
    });
  });

  it('the row counter cannot be wound back to block new rows', async () => {
    const wind = `SELECT setval('tool_call_log_id_seq', 1, false)`;
    const add = `INSERT INTO tool_call_log (agent_name, tool_name) VALUES ('agent-b', 'normal') RETURNING id`;
    await build();
    await request(wind);
    expect((await request(add)).error).toMatch(/duplicate key/);
    await build(FORWARD);
    expect((await request(wind)).error).toMatch(/permission denied/);
    await request(viaRpc('exec_sql', wind)[0]!);
    expect((await request(add)).rows).toEqual([{ id: '2' }]);
  });

  it('the rollback puts back what the file took away', async () => {
    await build(FORWARD, DOWN);
    await attack(HALT_ATTACKS['run_sql']!);
    expect(await halted()).toBe(false);
    await attack(LOG_ATTACKS['delete rows']!);
    expect(await logRows()).toEqual([]);
  });
});
