/**
 * migrations/2026-11-28_anon_surface_lockdown_DRAFT.sql, applied to a throwaway Postgres shaped like
 * the hole it closes, and then attacked as `anon`.
 *
 * The stand-in reproduces what was measured on production on 2026-11-28: every object granted ALL to
 * anon and authenticated (Supabase's default), a base table whose row security refuses anon, and an
 * owner-rights view over it that lets anon's UPDATE through anyway. If the "before" tests stop
 * failing-open, the stand-in no longer has the hole and nothing below it means anything.
 *
 * Needs T12_LANES_PG_URL (a throwaway Postgres). CI: t12-supervisor-synthetic.yml, where a skipped
 * test fails the job.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';

const ROOT = join(__dirname, '..');
const FORWARD = readFileSync(join(ROOT, 'migrations/2026-11-28_anon_surface_lockdown_DRAFT.sql'), 'utf8');
const DOWN = readFileSync(join(ROOT, 'migrations/rollback/DOWN_2026-11-28_anon_surface_lockdown_DRAFT.sql'), 'utf8');

/** The name lists are read out of the file under test, so the stand-in cannot drift from it. */
function list(sql: string, name: string): string[] {
  const m = new RegExp(`${name} text\\[\\] := ARRAY\\[([^\\]]+)\\]`).exec(sql);
  if (!m) throw new Error(`no array named ${name} in the migration`);
  return [...m[1].matchAll(/'([a-z0-9_]+)'/g)].map((x) => x[1]);
}
const KEEP = list(FORWARD, 'keep_public');
const CLOSE_VIEWS = list(FORWARD, 'close_read_views');
const CLOSE_TABLES = list(FORWARD, 'close_read_tables');
const RLS_TABLES = list(FORWARD, 'rls_on_tables');

describe('the lists in the file', () => {
  it('match what was counted on production: 15 kept, 44 closed views, 14 tables, 2 quorum tables', () => {
    expect([KEEP.length, CLOSE_VIEWS.length, CLOSE_TABLES.length, RLS_TABLES.length]).toEqual([15, 44, 14, 2]);
    expect(new Set([...KEEP, ...CLOSE_VIEWS, ...CLOSE_TABLES, ...RLS_TABLES]).size).toBe(75);
  });
  // Review finding, PR 1604: trinity_swarm_health was closed while the tables it reads stayed open.
  it('closes the tables under the fleet-health view, not only the view', () => {
    expect(CLOSE_VIEWS).toContain('trinity_swarm_health');
    expect(CLOSE_TABLES).toEqual(expect.arrayContaining(['trinity_heartbeat', 'agent_heartbeat', 'trinity_artifacts']));
  });
  it('the rollback reopens exactly what the forward file closed for reading', () => {
    expect(list(DOWN, 'reopen_read').sort()).toEqual([...CLOSE_VIEWS, ...CLOSE_TABLES].sort());
  });
});

const PG = process.env.T12_LANES_PG_URL;
const describePg = PG ? describe : describe.skip;
if (!PG) {
  // eslint-disable-next-line no-console
  console.warn('[anon-surface-lockdown] NOT_CHECKED: needs T12_LANES_PG_URL (a throwaway Postgres).');
}

describePg('applied to a database with the hole in it', () => {
  const DB = 'anon_lockdown_test';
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
    // The queue: row security on, no policy for anon. Read directly, anon sees nothing.
    await db.query('CREATE TABLE autonomous_tasks (id int PRIMARY KEY, title text)');
    await db.query('ALTER TABLE autonomous_tasks ENABLE ROW LEVEL SECURITY');
    await db.query(`INSERT INTO autonomous_tasks VALUES (35, 'a gate')`);
    for (const t of [...CLOSE_TABLES, ...RLS_TABLES]) {
      await db.query(`CREATE TABLE ${t} (id int, v text)`);
      await db.query(`INSERT INTO ${t} VALUES (1, 'x')`);
    }
    for (const t of CLOSE_TABLES) {
      await db.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
      await db.query(`CREATE POLICY read_all ON ${t} FOR SELECT USING (true)`);
    }
    // Plain views run with their owner's rights, which is the whole problem.
    for (const v of [...KEEP, ...CLOSE_VIEWS]) await db.query(`CREATE VIEW ${v} AS SELECT id, title FROM autonomous_tasks`);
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
  }, 120_000);
  afterAll(async () => {
    await db.end();
    await root.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await root.end();
  });

  describe('before: the stand-in has the hole', () => {
    it('anon cannot touch the queue table directly', async () => {
      expect(await as('anon', `UPDATE autonomous_tasks SET title = 'x' WHERE id = 35`)).toBe(0);
    });
    it('anon rewrites the same row through the owner-rights view', async () => {
      expect(await as('anon', `UPDATE v_sean_action_required SET title = 'x' WHERE id = 35`)).toBe(1);
    });
    it('anon reads an internal view, a rule table, and writes quorum evidence', async () => {
      expect(await as('anon', 'SELECT * FROM v_fleet_truth')).toBe(1);
      expect(await as('anon', 'SELECT * FROM routing_weights')).toBe(1);
      expect(await as('anon', `INSERT INTO hal_quorum_receipts VALUES (2, 'forged')`)).toBe(1);
    });
  });

  describe('the check inside the file', () => {
    it('aborts, and changes nothing, when a privilege comes through PUBLIC and the REVOKE cannot remove it', async () => {
      await db.query('GRANT UPDATE ON v_cc_inbox TO PUBLIC');
      await expect(db.query(FORWARD)).rejects.toThrow(/still writable through a view.*v_cc_inbox/);
      await db.query('ROLLBACK');
      // Nothing from the aborted run stuck: the hole is still open.
      expect(await as('anon', `UPDATE v_sean_action_required SET title = 'x' WHERE id = 35`)).toBe(1);
      expect(await as('anon', 'SELECT * FROM v_fleet_truth')).toBe(1);
      await db.query('REVOKE UPDATE ON v_cc_inbox FROM PUBLIC');
    });
    it('refuses a missing object instead of skipping it', async () => {
      await db.query('DROP VIEW v_team_feed');
      await expect(db.query(FORWARD)).rejects.toThrow(/v_team_feed is missing/);
      await db.query('ROLLBACK');
      await db.query('CREATE VIEW v_team_feed AS SELECT id, title FROM autonomous_tasks');
      await db.query('GRANT ALL ON v_team_feed TO anon, authenticated, service_role');
    });
  });

  describe('after the file', () => {
    beforeAll(async () => { await db.query(FORWARD); });

    it.each(['anon', 'authenticated'])('%s can no longer write through any view', async (role) => {
      for (const v of [...KEEP, ...CLOSE_VIEWS]) {
        expect([v, await as(role, `UPDATE ${v} SET title = 'x' WHERE id = 35`)]).toEqual([v, DENIED]);
      }
      expect(await as(role, `INSERT INTO v_sean_action_required VALUES (99, 'injected')`)).toBe(DENIED);
      expect(await as(role, 'DELETE FROM v_sean_action_required WHERE id = 35')).toBe(DENIED);
    });
    it.each(['anon', 'authenticated'])('%s can no longer read an internal view or a rule table', async (role) => {
      for (const o of [...CLOSE_VIEWS, ...CLOSE_TABLES]) expect([o, await as(role, `SELECT * FROM ${o}`)]).toEqual([o, DENIED]);
    });
    it.each(['anon', 'authenticated'])('%s can neither read nor write quorum evidence', async (role) => {
      for (const t of RLS_TABLES) {
        expect(await as(role, `SELECT * FROM ${t}`)).toBe(DENIED);
        expect(await as(role, `INSERT INTO ${t} VALUES (3, 'forged')`)).toBe(DENIED);
      }
    });
    it('the public pages still read: anon sees every kept view', async () => {
      for (const v of KEEP) expect([v, await as('anon', `SELECT * FROM ${v}`)]).toEqual([v, 1]);
    });
    it('the engine is untouched: service_role reads the rules and writes quorum evidence', async () => {
      expect(await as('service_role', 'SELECT * FROM trinity_system_config')).toBe(1);
      expect(await as('service_role', 'SELECT * FROM hal_test_cases')).toBe(1);
      expect(await as('service_role', `INSERT INTO hal_quorum_validator_votes VALUES (2, 'real')`)).toBe(1);
      expect(await as('service_role', `UPDATE v_sean_action_required SET title = 'x' WHERE id = 35`)).toBe(1);
    });
    it('applies a second time without error', async () => {
      await expect(db.query(FORWARD)).resolves.toBeDefined();
    });
  });

  describe('after the rollback', () => {
    beforeAll(async () => { await db.query(DOWN); });

    it('reading is back for what the forward file closed', async () => {
      for (const o of [...CLOSE_VIEWS, ...CLOSE_TABLES]) expect([o, await as('anon', `SELECT * FROM ${o}`)]).toEqual([o, 1]);
    });
    it('writes through views and the quorum tables stay closed, as the rollback says', async () => {
      expect(await as('anon', `UPDATE v_sean_action_required SET title = 'x' WHERE id = 35`)).toBe(DENIED);
      expect(await as('anon', `INSERT INTO hal_quorum_receipts VALUES (4, 'forged')`)).toBe(DENIED);
    });
    it('skips an object that no longer exists instead of stopping', async () => {
      await db.query('DROP VIEW v_team_feed');
      await expect(db.query(DOWN)).resolves.toBeDefined();
    });
  });

  // Review finding, PR 1604. The lockdown names what exists; a table created afterwards is open again
  // unless its own migration closes it. These three are not in production yet, so the only place to
  // close them is where they are created.
  describe('the agent memory tables are born closed', () => {
    const MEMORY = ['agent_memory_leaves', 'agent_memory_roots', 'agent_memory_leaf_content'];
    beforeAll(async () => {
      await db.query('CREATE TABLE repid_agents (id uuid PRIMARY KEY)');
      // What Supabase does for every new public table, and what made the unpatched files open.
      await db.query('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role');
      for (const f of ['20260828000000_agent_memory_leaves_and_roots.sql', '20260901000000_agent_memory_leaf_content.sql']) {
        await db.query(readFileSync(join(ROOT, 'supabase/migrations', f), 'utf8'));
      }
    });
    it.each(MEMORY)('%s: anon and authenticated can neither read nor write', async (t) => {
      for (const role of ['anon', 'authenticated']) {
        expect([role, await as(role, `SELECT * FROM ${t}`)]).toEqual([role, DENIED]);
        expect([role, await as(role, `DELETE FROM ${t}`)]).toEqual([role, DENIED]);
      }
    });
    it.each(MEMORY)('%s: row security is on, and service_role still reads it', async (t) => {
      expect((await db.query(`SELECT relrowsecurity FROM pg_class WHERE oid = '${t}'::regclass`)).rows[0].relrowsecurity).toBe(true);
      expect(await as('service_role', `SELECT * FROM ${t}`)).toBe(0);
    });
    it('both files apply a second time', async () => {
      for (const f of ['20260828000000_agent_memory_leaves_and_roots.sql', '20260901000000_agent_memory_leaf_content.sql']) {
        await expect(db.query(readFileSync(join(ROOT, 'supabase/migrations', f), 'utf8'))).resolves.toBeDefined();
      }
    });
  });
});
