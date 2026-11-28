/**
 * migrations/2026-11-28_public_table_grants_DRAFT.sql, applied to a throwaway Postgres shaped like
 * what it closes, and then attacked as `anon` and as a signed-in account.
 *
 * The stand-in reproduces what was measured on production on 2026-11-28: every table granted ALL to
 * anon and authenticated (Supabase's default), row security on everywhere, and policies with no
 * condition on the tables in the close lists. If the "before" tests stop failing-open, the stand-in
 * no longer has the hole and nothing below it means anything.
 *
 * Needs T12_LANES_PG_URL (a throwaway Postgres). CI: t12-supervisor-synthetic.yml, where a skipped
 * test fails the job.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';

const ROOT = join(__dirname, '..');
const FORWARD = readFileSync(join(ROOT, 'migrations/2026-11-28_public_table_grants_DRAFT.sql'), 'utf8');
const DOWN = readFileSync(join(ROOT, 'migrations/rollback/DOWN_2026-11-28_public_table_grants_DRAFT.sql'), 'utf8');

/** The name lists are read out of the file under test, so the stand-in cannot drift from it. */
function list(sql: string, name: string): string[] {
  const m = new RegExp(`${name} text\\[\\] := ARRAY\\[([^\\]]+)\\]`).exec(sql);
  if (!m) throw new Error(`no array named ${name} in the migration`);
  return [...m[1].matchAll(/'([a-z0-9_]+)'/g)].map((x) => x[1]);
}
const KEEP_INSERT = list(FORWARD, 'keep_insert');
const KEEP_PUBLIC = list(FORWARD, 'keep_public');
const CLOSE_WRITE = list(FORWARD, 'close_write_open');
const CLOSE_READ = list(FORWARD, 'close_read_open');
const CLOSED = [...CLOSE_WRITE, ...CLOSE_READ];
const REOPEN_INSERT = list(DOWN, 'reopen_insert');

describe('the lists in the file', () => {
  it('match what was counted on production: 3 sign-up tables, 15 views, 18 and 177 closed', () => {
    expect([KEEP_INSERT.length, KEEP_PUBLIC.length, CLOSE_WRITE.length, CLOSE_READ.length]).toEqual([3, 15, 18, 177]);
    expect(new Set([...KEEP_INSERT, ...KEEP_PUBLIC, ...CLOSED]).size).toBe(213);
  });
  it('close the queues and the two tables the payment gate reads', () => {
    expect(CLOSE_WRITE).toEqual(
      expect.arrayContaining(['trinity_tasks', 'trinity_hitl_requests', 'sponsorship_records', 'dispute_claims']),
    );
  });
  it('the rollback reopens reading for exactly what the forward file closed', () => {
    expect(list(DOWN, 'reopen_read').sort()).toEqual([...CLOSED].sort());
  });
  it('the rollback reopens inserts only on tables the forward file closed, and never on a queue', () => {
    for (const t of REOPEN_INSERT) expect(CLOSE_WRITE).toContain(t);
    expect(REOPEN_INSERT).not.toEqual(expect.arrayContaining(['trinity_tasks']));
    expect(REOPEN_INSERT).not.toEqual(expect.arrayContaining(['trinity_hitl_requests']));
    expect(REOPEN_INSERT).not.toEqual(expect.arrayContaining(['sponsorship_records']));
  });
});

const PG = process.env.T12_LANES_PG_URL;
const describePg = PG ? describe : describe.skip;
if (!PG) {
  // eslint-disable-next-line no-console
  console.warn('[public-table-grants] NOT_CHECKED: needs T12_LANES_PG_URL (a throwaway Postgres).');
}

describePg('applied to a database with the hole in it', () => {
  const DB = 'public_table_grants_test';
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
  const DENIED = '42501';

  async function build(): Promise<void> {
    await root.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await root.query(`CREATE DATABASE ${DB}`);
    if (db) await db.end();
    const u = new URL(PG!);
    u.pathname = `/${DB}`;
    db = new Client({ connectionString: u.toString() });
    await db.connect();
    // Supabase's auth helpers, as far as policies need them. Nobody is signed in: both are NULL.
    await db.query('CREATE SCHEMA auth');
    await db.query('CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $f$ SELECT NULL::uuid $f$');
    await db.query('CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $f$ SELECT NULL::text $f$');
    await db.query('GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role');
    // Closed tables: a policy with no condition, for every command.
    for (const t of CLOSED) {
      await db.query(`CREATE TABLE ${t} (id int, v text)`);
      await db.query(`INSERT INTO ${t} VALUES (1, 'x')`);
      await db.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
      await db.query(`CREATE POLICY open_all ON ${t} USING (true) WITH CHECK (true)`);
    }
    // Sign-up tables: anon may insert, nobody may read.
    for (const t of KEEP_INSERT) {
      await db.query(`CREATE TABLE ${t} (id int, v text)`);
      await db.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
      await db.query(`CREATE POLICY anon_insert ON ${t} FOR INSERT TO anon WITH CHECK (true)`);
    }
    // A per-user table and an engine-only table: the file must leave both alone and its
    // completeness check must not mistake either for an open table.
    await db.query('CREATE TABLE user_api_keys (id int, user_id uuid, v text)');
    await db.query('ALTER TABLE user_api_keys ENABLE ROW LEVEL SECURITY');
    await db.query('CREATE POLICY own_rows ON user_api_keys USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id)');
    await db.query('CREATE TABLE engine_only (id int, v text)');
    await db.query('ALTER TABLE engine_only ENABLE ROW LEVEL SECURITY');
    await db.query(`CREATE POLICY service_only ON engine_only USING (auth.role() = 'service_role')`);
    // Kept views run with their owner's rights over a table anon cannot read directly.
    await db.query('CREATE TABLE stats_source (id int, title text)');
    await db.query('ALTER TABLE stats_source ENABLE ROW LEVEL SECURITY');
    await db.query(`INSERT INTO stats_source VALUES (1, 'public number')`);
    for (const v of KEEP_PUBLIC) await db.query(`CREATE VIEW ${v} AS SELECT id, title FROM stats_source`);
    await db.query('GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role');
  }

  beforeAll(async () => {
    root = new Client({ connectionString: PG });
    await root.connect();
    for (const r of ['anon', 'authenticated']) {
      await root.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${r}') THEN CREATE ROLE ${r} NOLOGIN; END IF; END $$`);
    }
    await root.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF; END $$`);
    await build();
  }, 300_000);
  afterAll(async () => {
    await db.end();
    await root.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await root.end();
  });

  describe('before: the stand-in has the hole', () => {
    it('anon reads the task queue and inserts a sponsorship row', async () => {
      expect(await as('anon', 'SELECT * FROM trinity_tasks')).toBe(1);
      expect(await as('anon', `INSERT INTO sponsorship_records VALUES (2, 'forged')`)).toBe(1);
    });
    it('a signed-in account rewrites and deletes queue rows', async () => {
      expect(await as('authenticated', `UPDATE trinity_tasks SET v = 'hijacked' WHERE id = 1`)).toBe(1);
      expect(await as('authenticated', 'DELETE FROM trinity_hitl_requests WHERE id = 1')).toBe(1);
    });
  });

  describe('the checks inside the file', () => {
    /** The file must abort with this message and leave the hole exactly as it was. */
    async function aborts(re: RegExp): Promise<void> {
      await expect(db.query(FORWARD)).rejects.toThrow(re);
      await db.query('ROLLBACK');
      expect(await as('anon', 'SELECT * FROM trinity_tasks')).toBe(1);
    }
    it('abort when a privilege comes through PUBLIC and the REVOKE cannot remove it', async () => {
      await db.query('GRANT SELECT ON trinity_agent_logs TO PUBLIC');
      await aborts(/still has a privilege after REVOKE.*trinity_agent_logs/);
      await db.query('REVOKE SELECT ON trinity_agent_logs FROM PUBLIC');
    });
    it('refuse a missing table instead of skipping it', async () => {
      await db.query('ALTER TABLE votes RENAME TO votes_gone');
      await aborts(/table public\.votes is missing/);
      await db.query('ALTER TABLE votes_gone RENAME TO votes');
    });
    it('abort on an open table that is in no list', async () => {
      await db.query('CREATE TABLE made_after_the_census (id int)');
      await db.query('ALTER TABLE made_after_the_census ENABLE ROW LEVEL SECURITY');
      await db.query('CREATE POLICY read_all ON made_after_the_census FOR SELECT USING (true)');
      await db.query('GRANT ALL ON made_after_the_census TO anon, authenticated');
      await aborts(/still open to anon or authenticated and in no list.*made_after_the_census \(anon SELECT\)/);
      await db.query('DROP TABLE made_after_the_census');
    });
    it('abort when a sign-up table would not take an insert from anon', async () => {
      await db.query('REVOKE INSERT ON waitlist FROM anon');
      await aborts(/keep_insert table no longer accepts a sign-up from anon: waitlist/);
      await db.query('GRANT INSERT ON waitlist TO anon');
    });
    it('abort when anon cannot actually read a kept view', async () => {
      await db.query('REVOKE SELECT ON trustshell_ecosystem_stats FROM anon');
      await aborts(/keep_public view no longer readable by anon: trustshell_ecosystem_stats/);
      await db.query('GRANT SELECT ON trustshell_ecosystem_stats TO anon');
    });
  });

  describe('after the file', () => {
    beforeAll(async () => { await db.query(FORWARD); }, 120_000);

    it.each(['anon', 'authenticated'])('%s can neither read nor write any closed table', async (role) => {
      for (const t of CLOSED) {
        expect([t, await as(role, `SELECT * FROM ${t}`)]).toEqual([t, DENIED]);
        expect([t, await as(role, `INSERT INTO ${t} VALUES (9, 'injected')`)]).toEqual([t, DENIED]);
      }
      expect(await as(role, `UPDATE trinity_tasks SET v = 'hijacked' WHERE id = 1`)).toBe(DENIED);
      expect(await as(role, 'DELETE FROM trinity_hitl_requests WHERE id = 1')).toBe(DENIED);
    }, 120_000);
    it('the sign-up forms still work: anon inserts into every kept table and reads none', async () => {
      for (const t of KEEP_INSERT) {
        expect([t, await as('anon', `INSERT INTO ${t} VALUES (2, 'a@example.com')`)]).toEqual([t, 1]);
        expect([t, await as('anon', `SELECT * FROM ${t}`)]).toEqual([t, 0]);
      }
    });
    it('the public pages still read: anon sees every kept view', async () => {
      for (const v of KEEP_PUBLIC) expect([v, await as('anon', `SELECT * FROM ${v}`)]).toEqual([v, 1]);
    });
    it('a per-user table is untouched: allowed by grant, limited to own rows by policy', async () => {
      expect(await as('authenticated', 'SELECT * FROM user_api_keys')).toBe(0);
      expect(await as('anon', 'SELECT * FROM user_api_keys')).toBe(0);
    });
    it('the engine is untouched: service_role reads and writes the queues', async () => {
      expect(await as('service_role', 'SELECT * FROM trinity_tasks')).toBe(1);
      expect(await as('service_role', `INSERT INTO trinity_hitl_requests VALUES (2, 'real')`)).toBe(1);
      expect(await as('service_role', `INSERT INTO sponsorship_records VALUES (2, 'real')`)).toBe(1);
    });
    it('applies a second time without error', async () => {
      await expect(db.query(FORWARD)).resolves.toBeDefined();
    });
  });

  describe('after the rollback', () => {
    beforeAll(async () => { await db.query(DOWN); }, 120_000);

    it('reading is back for what the forward file closed', async () => {
      for (const t of CLOSED) expect([t, await as('anon', `SELECT * FROM ${t}`)]).toEqual([t, 1]);
    });
    it('the old sign-up tables take inserts again', async () => {
      for (const t of REOPEN_INSERT) expect([t, await as('anon', `INSERT INTO ${t} VALUES (3, 'x')`)]).toEqual([t, 1]);
    });
    it('the queues and the payment-gate tables stay closed for writing, as the rollback says', async () => {
      expect(await as('authenticated', `UPDATE trinity_tasks SET v = 'hijacked' WHERE id = 1`)).toBe(DENIED);
      expect(await as('authenticated', 'DELETE FROM trinity_hitl_requests WHERE id = 1')).toBe(DENIED);
      expect(await as('anon', `INSERT INTO sponsorship_records VALUES (4, 'forged')`)).toBe(DENIED);
      expect(await as('anon', `INSERT INTO dispute_claims VALUES (4, 'forged')`)).toBe(DENIED);
    });
    it('skips a table that no longer exists instead of stopping', async () => {
      await db.query('DROP TABLE votes');
      await expect(db.query(DOWN)).resolves.toBeDefined();
    });
  });
});
