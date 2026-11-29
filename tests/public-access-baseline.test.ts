/**
 * migrations/2026-11-28_public_access_baseline_DRAFT.sql: the one file that says what `anon` and
 * `authenticated` may reach in the `public` schema.
 *
 * Two things are tested against a throwaway Postgres:
 *   1. the baseline, applied to a database carrying every shape of exposure we have met (a table
 *      with row security off, a policy with no condition, an owner-rights view, a materialized
 *      view, a grant to PUBLIC, an owner-rights function), leaves nothing reachable that is not
 *      on an allowlist, and leaves the allowlisted things working;
 *   2. AUDIT, the query below, names each of those shapes. It is the tripwire: anything in
 *      `public` that a public role can touch and no allowlist names is a row in its result.
 *
 * LIMIT, stated so nobody reads more into a green run: CI does not build a database from this
 * repo's migrations (they do not apply to a bare Postgres), so this does not prove that no other
 * migration opens something. It proves that the baseline, run last, closes whatever they opened.
 *
 * Needs T12_LANES_PG_URL (a throwaway Postgres). CI: t12-supervisor-synthetic.yml, where a skipped
 * test fails the job.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';

const ROOT = join(__dirname, '..');
const FORWARD = readFileSync(join(ROOT, 'migrations/2026-11-28_public_access_baseline_DRAFT.sql'), 'utf8');
const DOWN = readFileSync(join(ROOT, 'migrations/rollback/DOWN_2026-11-28_public_access_baseline_DRAFT.sql'), 'utf8');
const GRANTS = readFileSync(join(ROOT, 'migrations/2026-11-28_public_table_grants_DRAFT.sql'), 'utf8');

/** The name lists are read out of the files under test, so the stand-in cannot drift from them. */
function list(sql: string, name: string): string[] {
  const m = new RegExp(`${name} text\\[\\] := ARRAY\\[([^\\]]+)\\]`).exec(sql);
  if (!m) throw new Error(`no array named ${name}`);
  return [...m[1].matchAll(/'([a-z0-9_]+)'/g)].map((x) => x[1]);
}
const PUBLIC_READ = list(FORWARD, 'public_read');
const SIGNUP = list(FORWARD, 'signup_insert');
const PER_USER = list(FORWARD, 'per_user');

/**
 * Everything in `public` a public role can touch that no allowlist names. $1 = names both roles
 * may hold a privilege on, $2 = names only `authenticated` may. An empty result is the pass.
 */
export const AUDIT = `
  SELECT c.relname::text AS name, who, 'privilege' AS why
  FROM pg_class c, unnest(ARRAY['anon', 'authenticated']) who
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
    AND has_table_privilege(who, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
    AND NOT (c.relname = ANY ($1::text[]) OR (who = 'authenticated' AND c.relname = ANY ($2::text[])))
  UNION ALL
  SELECT c.relname::text, '-', 'row security off' FROM pg_class c
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity
  UNION ALL
  SELECT p.proname::text, who, 'owner-rights function' FROM pg_proc p, unnest(ARRAY['anon', 'authenticated']) who
  WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef AND has_function_privilege(who, p.oid, 'EXECUTE')
  ORDER BY 1, 2`;

describe('the allowlists in the file', () => {
  it('are what production allowed on 2026-11-28: 15 views, 3 sign-up tables, 28 per-user tables', () => {
    expect([PUBLIC_READ.length, SIGNUP.length, PER_USER.length]).toEqual([15, 3, 28]);
    expect(new Set([...PUBLIC_READ, ...SIGNUP, ...PER_USER]).size).toBe(46);
  });
  it('agree with the table closure applied the same day: same kept names, nothing it closed is allowed', () => {
    expect([...PUBLIC_READ].sort()).toEqual(list(GRANTS, 'keep_public').sort());
    expect([...SIGNUP].sort()).toEqual(list(GRANTS, 'keep_insert').sort());
    const closed = new Set([...list(GRANTS, 'close_write_open'), ...list(GRANTS, 'close_read_open')]);
    expect([...PUBLIC_READ, ...SIGNUP, ...PER_USER].filter((n) => closed.has(n))).toEqual([]);
  });
  it('the rollback reopens per-user tables only from the per-user allowlist', () => {
    for (const t of list(DOWN, 'per_user')) expect(PER_USER).toContain(t);
  });
});

const PG = process.env.T12_LANES_PG_URL;
const describePg = PG ? describe : describe.skip;
if (!PG) {
  // eslint-disable-next-line no-console
  console.warn('[public-access-baseline] NOT_CHECKED: needs T12_LANES_PG_URL (a throwaway Postgres).');
}

/** The stand-in: the allowlisted objects, plus one of every exposure shape, all granted the way Supabase grants by default. */
export function standIn(publicRead: string[], signup: string[], perUser: string[]): string {
  return [
    'CREATE SCHEMA auth',
    'CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $f$ SELECT NULL::uuid $f$',
    'CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $f$ SELECT NULL::text $f$',
    'GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role',
    'CREATE TABLE stats_source (id int, title text)',
    'ALTER TABLE stats_source ENABLE ROW LEVEL SECURITY',
    `INSERT INTO stats_source VALUES (1, 'public number')`,
    ...publicRead.map((v) => `CREATE VIEW ${v} AS SELECT id, title FROM stats_source`),
    ...signup.flatMap((t) => [
      `CREATE TABLE ${t} (id int, v text)`,
      `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`,
      `CREATE POLICY anon_insert ON ${t} FOR INSERT TO anon WITH CHECK (true)`,
    ]),
    ...perUser.flatMap((t) => [
      `CREATE TABLE ${t} (id int, user_id uuid, v text)`,
      `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`,
      `CREATE POLICY own_rows ON ${t} USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id)`,
    ]),
    // The one public view that reads through an inner view, with the inner view left the way the
    // 2026-11-28 sweep left it: running as its caller.
    'CREATE VIEW v_onchain_repwrite_verify_435105 WITH (security_invoker = true) AS SELECT id, title FROM stats_source',
    'CREATE OR REPLACE VIEW v_public_repwrite_headline_truth AS SELECT id, title FROM v_onchain_repwrite_verify_435105',
    // The exposure shapes.
    `CREATE TABLE no_rls_table (id int, v text)`,
    `INSERT INTO no_rls_table VALUES (1, 'x')`,
    `CREATE TABLE open_policy_table (id int, v text)`,
    `INSERT INTO open_policy_table VALUES (1, 'x')`,
    `ALTER TABLE open_policy_table ENABLE ROW LEVEL SECURITY`,
    `CREATE POLICY open_all ON open_policy_table USING (true) WITH CHECK (true)`,
    `CREATE TABLE public_granted (id int, v text)`,
    `INSERT INTO public_granted VALUES (1, 'x')`,
    `ALTER TABLE public_granted ENABLE ROW LEVEL SECURITY`,
    `CREATE POLICY open_all ON public_granted USING (true)`,
    `CREATE VIEW leaky_view AS SELECT id, title FROM stats_source`,
    `CREATE MATERIALIZED VIEW leaky_matview AS SELECT id, title FROM stats_source`,
    `CREATE TABLE engine_only (id int, v text)`,
    `ALTER TABLE engine_only ENABLE ROW LEVEL SECURITY`,
    `CREATE POLICY service_only ON engine_only USING (auth.role() = 'service_role')`,
    // Owner-rights functions: one open to everyone (Postgres's default), one already service-only,
    // one named like a production function so the rollback has something to restore.
    `CREATE FUNCTION owner_fn() RETURNS int LANGUAGE sql SECURITY DEFINER AS $f$ SELECT count(*)::int FROM public.stats_source $f$`,
    `CREATE FUNCTION get_validation_queue_status_24h() RETURNS int LANGUAGE sql SECURITY DEFINER AS $f$ SELECT 1 $f$`,
    `CREATE FUNCTION svc_fn() RETURNS int LANGUAGE sql SECURITY DEFINER AS $f$ SELECT 2 $f$`,
    `REVOKE EXECUTE ON FUNCTION svc_fn() FROM PUBLIC`,
    `GRANT EXECUTE ON FUNCTION svc_fn() TO service_role`,
    // A caller-rights function: the baseline leaves it alone, it can reach only what its caller can.
    `CREATE FUNCTION plain_fn() RETURNS int LANGUAGE sql AS $f$ SELECT 3 $f$`,
    'GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role',
    'GRANT SELECT ON public_granted TO PUBLIC',
    'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role',
    // Supabase names the public roles in the function default too, on top of Postgres's own PUBLIC.
    'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role',
  ].join(';\n');
}

describePg('applied to a database with every exposure shape in it', () => {
  const DB = 'public_access_baseline_test';
  const DENIED = '42501';
  let root: Client;
  let db: Client;

  /** Runs one statement as a role and gives back the row count, or the Postgres error code. */
  async function as(role: string, sql: string): Promise<number | string> {
    await db.query('BEGIN');
    try {
      await db.query(`SET LOCAL ROLE ${role}`);
      return (await db.query(sql)).rowCount ?? 0;
    } catch (e) {
      return (e as { code: string }).code;
    } finally {
      await db.query('ROLLBACK');
    }
  }
  /** Runs a whole migration file. 'OK', or the error message with the transaction rolled back. */
  async function run(sql: string): Promise<string> {
    try {
      await db.query(sql);
      return 'OK';
    } catch (e) {
      await db.query('ROLLBACK');
      return (e as Error).message;
    }
  }
  const audit = async (): Promise<string[]> =>
    (await db.query(AUDIT, [[...PUBLIC_READ, ...SIGNUP], PER_USER])).rows.map((r) => `${r.name} ${r.who} ${r.why}`);

  beforeAll(async () => {
    root = new Client({ connectionString: PG });
    await root.connect();
    for (const r of ['anon', 'authenticated']) {
      await root.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${r}') THEN CREATE ROLE ${r} NOLOGIN; END IF; END $$`);
    }
    await root.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF; END $$`);
    await root.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await root.query(`CREATE DATABASE ${DB}`);
    const u = new URL(PG!);
    u.pathname = `/${DB}`;
    db = new Client({ connectionString: u.toString() });
    await db.connect();
    await db.query(standIn(PUBLIC_READ, SIGNUP, PER_USER));
  }, 300_000);
  afterAll(async () => {
    await db.end();
    await root.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await root.end();
  });

  describe('before: the stand-in is exposed, and the audit says where', () => {
    it('anon reads a table with row security off, an unlisted view, and calls an owner-rights function', async () => {
      expect(await as('anon', 'SELECT * FROM no_rls_table')).toBe(1);
      expect(await as('anon', 'SELECT * FROM leaky_view')).toBe(1);
      expect(await as('anon', 'SELECT owner_fn()')).toBe(1);
    });
    it('the audit names every shape', async () => {
      const found = await audit();
      for (const want of [
        'no_rls_table - row security off', 'no_rls_table anon privilege', 'open_policy_table anon privilege',
        'public_granted anon privilege', 'leaky_view anon privilege', 'leaky_matview anon privilege',
        'engine_only authenticated privilege', 'owner_fn anon owner-rights function',
        'owner_fn authenticated owner-rights function', `${PER_USER[0]} anon privilege`,
      ]) expect(found).toContain(want);
      expect(found.some((f) => f.startsWith('svc_fn ') || f.startsWith('plain_fn '))).toBe(false);
    });
  });

  describe('the baseline refuses to finish when a kept thing would stop working', () => {
    it('aborts when a public view cannot be read by anon any more', async () => {
      await db.query(`ALTER VIEW ${PUBLIC_READ[0]} SET (security_invoker = true)`);
      expect(await run(FORWARD)).toMatch(new RegExp(`public view no longer readable by anon: ${PUBLIC_READ[0]}`));
      await db.query(`ALTER VIEW ${PUBLIC_READ[0]} RESET (security_invoker)`);
    });
    it('aborts when a sign-up table has no insert policy for anon', async () => {
      await db.query(`DROP POLICY anon_insert ON ${SIGNUP[0]}`);
      expect(await run(FORWARD)).toMatch(new RegExp(`sign-up table does not take an insert-only sign-up from anon: ${SIGNUP[0]}`));
      await db.query(`CREATE POLICY anon_insert ON ${SIGNUP[0]} FOR INSERT TO anon WITH CHECK (true)`);
    });
    it('aborts when a public view reads through a view that runs as its caller', async () => {
      await db.query('CREATE VIEW inner_as_caller WITH (security_invoker = true) AS SELECT id, title FROM stats_source');
      await db.query(`CREATE OR REPLACE VIEW ${PUBLIC_READ[2]} AS SELECT id, title FROM inner_as_caller`);
      expect(await run(FORWARD)).toMatch(new RegExp(`public view reads through a caller-rights view: ${PUBLIC_READ[2]} -> inner_as_caller`));
      await db.query(`CREATE OR REPLACE VIEW ${PUBLIC_READ[2]} AS SELECT id, title FROM stats_source`);
      await db.query('DROP VIEW inner_as_caller');
    });
    it('an abort changes nothing', async () => {
      expect(await as('anon', 'SELECT * FROM no_rls_table')).toBe(1);
    });
  });

  describe('after the baseline', () => {
    it('applies', async () => {
      expect(await run(FORWARD)).toBe('OK');
      expect((await db.query('SELECT current_user u')).rows[0].u).not.toBe('anon');
    });
    it('the audit is empty', async () => {
      expect(await audit()).toEqual([]);
    });
    it('both public roles are refused on every exposure shape', async () => {
      for (const role of ['anon', 'authenticated']) {
        for (const t of ['no_rls_table', 'open_policy_table', 'public_granted', 'leaky_view', 'leaky_matview', 'engine_only', 'stats_source']) {
          expect(`${role} ${t} ${await as(role, `SELECT * FROM ${t}`)}`).toBe(`${role} ${t} ${DENIED}`);
        }
        expect(await as(role, 'SELECT owner_fn()')).toBe(DENIED);
        expect(await as(role, 'SELECT svc_fn()')).toBe(DENIED);
        expect(await as(role, `INSERT INTO open_policy_table VALUES (2, 'forged')`)).toBe(DENIED);
      }
    });
    it('the headline view counts rows as its owner again, not as anon', async () => {
      expect(await as('anon', 'SELECT * FROM v_public_repwrite_headline_truth')).toBe(1);
      expect(await as('anon', 'SELECT * FROM v_onchain_repwrite_verify_435105')).toBe(DENIED);
    });
    it('anon reads every public view', async () => {
      for (const v of PUBLIC_READ) expect(`${v} ${await as('anon', `SELECT * FROM ${v}`)}`).toBe(`${v} 1`);
    });
    it('anon signs up on every sign-up table and cannot read it back', async () => {
      for (const t of SIGNUP) {
        expect(await as('anon', `INSERT INTO ${t} VALUES (2, 'a')`)).toBe(1);
        expect(await as('anon', `SELECT * FROM ${t}`)).toBe(DENIED);
      }
    });
    it('a signed-in account reaches per-user tables through their policy; anon does not reach them at all', async () => {
      for (const t of PER_USER) {
        expect(`${t} ${await as('authenticated', `SELECT * FROM ${t}`)}`).toBe(`${t} 0`);
        expect(`${t} ${await as('anon', `SELECT * FROM ${t}`)}`).toBe(`${t} ${DENIED}`);
      }
    });
    it('the engine keeps everything: tables, both owner-rights functions', async () => {
      expect(await as('service_role', 'SELECT * FROM no_rls_table')).toBe(1);
      expect(await as('service_role', `INSERT INTO engine_only VALUES (1, 'e')`)).toBe(1);
      expect(await as('service_role', 'SELECT owner_fn()')).toBe(1);
      expect(await as('service_role', 'SELECT svc_fn()')).toBe(1);
    });
    it('a caller-rights function is left alone', async () => {
      expect(await as('anon', 'SELECT plain_fn()')).toBe(1);
    });
  });

  describe('after the baseline, something new is opened', () => {
    it('a table created later starts with no grant, and the audit flags it for row security', async () => {
      await db.query('CREATE TABLE made_later (id int)');
      expect(await as('anon', 'SELECT * FROM made_later')).toBe(DENIED);
      expect(await audit()).toEqual(['made_later - row security off']);
    });
    it('an owner-rights function created later starts closed to both public roles, open to the engine', async () => {
      await db.query('CREATE FUNCTION made_later_fn() RETURNS int LANGUAGE sql SECURITY DEFINER AS $f$ SELECT 1 $f$');
      expect(await as('anon', 'SELECT made_later_fn()')).toBe(DENIED);
      expect(await as('authenticated', 'SELECT made_later_fn()')).toBe(DENIED);
      expect(await as('service_role', 'SELECT made_later_fn()')).toBe(1);
      expect(await audit()).toEqual(['made_later - row security off']);
    });
    it('the audit flags a grant that no allowlist names', async () => {
      await db.query('GRANT SELECT ON made_later TO anon');
      expect(await audit()).toEqual(['made_later - row security off', 'made_later anon privilege']);
    });
    it('running the baseline again closes it, and skips an allowlisted table that is gone', async () => {
      await db.query(`DROP TABLE ${PER_USER[1]}`);
      expect(await run(FORWARD)).toBe('OK');
      expect(await audit()).toEqual([]);
      expect(await as('anon', 'SELECT * FROM made_later')).toBe(DENIED);
    });
  });

  describe('rollback', () => {
    it('runs, and gives back only what it says', async () => {
      expect(await run(DOWN)).toBe('OK');
      expect(await as('anon', 'SELECT get_validation_queue_status_24h()')).toBe(1);
      expect(await as('anon', 'SELECT owner_fn()')).toBe(DENIED);
      expect(await as('anon', `SELECT * FROM ${PER_USER[0]}`)).toBe(0);
      expect(await as('anon', 'SELECT * FROM open_policy_table')).toBe(DENIED);
      await db.query('CREATE TABLE made_after_rollback (id int)');
      expect(await as('anon', 'SELECT * FROM made_after_rollback')).toBe(0);
      await db.query('CREATE FUNCTION made_after_rollback_fn() RETURNS int LANGUAGE sql SECURITY DEFINER AS $f$ SELECT 1 $f$');
      expect(await as('anon', 'SELECT made_after_rollback_fn()')).toBe(1);
    });
  });
});
