import type { Client } from 'pg';

/**
 * These tests drop databases and roles, so they run only against a Postgres made for the test: one on this
 * machine, that is not a copy of or a tunnel to a hosted project. Anything else throws, before connecting
 * where the address shows it, and before the first change where only the server does.
 */
export function throwawayUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error('T12_LANES_PG_URL is not a URL'); }
  if (!/^postgres(ql)?:$/.test(u.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) {
    throw new Error('T12_LANES_PG_URL must be a throwaway Postgres on this machine');
  }
  // pg lets ?host= and friends override the address checked above.
  if (u.search) throw new Error('T12_LANES_PG_URL must not carry options');
  return raw;
}

/** A tunnel makes a hosted server look local. Call this first on every new server connection. */
export async function refuseRealServer(c: Pick<Client, 'query'>): Promise<void> {
  const { rows } = await c.query(`SELECT
    EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('supabase_admin', 'supabase_auth_admin', 'rds_superuser', 'cloudsqlsuperuser')) AS hosted,
    (SELECT count(*) FROM pg_tables WHERE schemaname = 'public') > 50 AS many_tables`); // production has hundreds; the tests leave a few
  if (rows[0].hosted || rows[0].many_tables) throw new Error('refusing: this server is not a throwaway one');
}
