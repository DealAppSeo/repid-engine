/**
 * scripts/audit/tool-log-fingerprint.ts against a throwaway Postgres, tampering as the table owner: the
 * one attacker no database rule stops. The point is that tampering is noticed, not prevented.
 */
import { Client } from 'pg';
import { capture, compare, Fingerprint } from '../scripts/audit/tool-log-fingerprint';

const PG = process.env.T12_LANES_PG_URL;
const describePg = PG ? describe : describe.skip;
// eslint-disable-next-line no-console
if (!PG) console.warn('[tool-log-fingerprint] NOT_CHECKED: needs T12_LANES_PG_URL (a throwaway Postgres).');

describePg('the tool-log fingerprint', () => {
  let pg: Client;
  let kept: Fingerprint;
  const settled = `created_at < now() - interval '1 minute'`;
  beforeEach(async () => {
    pg = new Client({ connectionString: PG });
    await pg.connect();
    await pg.query(`CREATE TEMP TABLE tool_call_log (id bigserial PRIMARY KEY, agent_name text, tool_input jsonb, created_at timestamptz DEFAULT now() - interval '1 hour');
      INSERT INTO tool_call_log (agent_name, tool_input) SELECT 'agent-' || i, jsonb_build_object('n', i) FROM generate_series(1, 5) i`);
    kept = await capture(pg);
  });
  afterEach(() => pg.end());

  it('is unchanged by an untouched log, and by new rows', async () => {
    expect(kept).toMatchObject({ rows: 5, last_id: '5' });
    expect(await compare(pg, kept)).toEqual({ ok: true });
    await pg.query(`INSERT INTO tool_call_log (agent_name) VALUES ('agent-6')`);
    expect(await compare(pg, kept)).toEqual({ ok: true });
    expect((await capture(pg)).digest).not.toBe(kept.digest);
  });
  it.each([
    ['a changed row', `UPDATE tool_call_log SET agent_name = 'x' WHERE id = 3`],
    ['a changed time', `UPDATE tool_call_log SET created_at = created_at - interval '1 second' WHERE id = 3`],
    ['a deleted row', 'DELETE FROM tool_call_log WHERE id = 3'],
    ['a cut-off end', 'DELETE FROM tool_call_log WHERE id > 3'],
    ['an emptied log', 'TRUNCATE tool_call_log'],
    ['two swapped rows', `UPDATE tool_call_log SET id = -id WHERE id IN (2, 3); UPDATE tool_call_log SET id = CASE id WHEN -2 THEN 3 ELSE 2 END WHERE id < 0`],
    ['a row slipped in below the end', `INSERT INTO tool_call_log (id, agent_name) VALUES (0, 'x')`],
    ['a deleted row replaced by a copy with a new value', `DELETE FROM tool_call_log WHERE id = 5; INSERT INTO tool_call_log VALUES (5, 'agent-5', '{"n": 6}')`],
  ])('notices %s', async (_n, sql) => {
    await pg.query(sql);
    expect((await compare(pg, kept)).ok).toBe(false);
  });
  it('leaves out rows too new to have settled, since a slower write can still land below them', async () => {
    await pg.query(`INSERT INTO tool_call_log (agent_name, created_at) VALUES ('fresh', now())`);
    expect((await capture(pg)).last_id).toBe('5');
    expect((await pg.query(`SELECT count(*)::int n FROM tool_call_log WHERE ${settled}`)).rows[0].n).toBe(5);
  });
});
