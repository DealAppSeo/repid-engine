/**
 * The database API in front of a throwaway Postgres.
 *
 * With POSTGREST_IMAGE set (CI) this is the real PostgREST. Without it, a stand-in that does what
 * PostgREST does for one request: check the token, open a transaction, set the claims and the role the
 * token names, run one call, commit. The stand-in is for local runs; the CI run is the one that counts.
 */
import { spawn } from 'node:child_process';
import { createPublicKey } from 'node:crypto';
import { createServer } from 'node:http';
import jwt from 'jsonwebtoken';
import { Client } from 'pg';

export interface Api { url: string; real: boolean; close(): Promise<void> }

/** `secret` is a shared secret (HS256) or, as in production, a JSON key set with one public ES256 key. */
export async function startApi(dbUrl: string, secret: string, port: number): Promise<Api> {
  const url = `http://127.0.0.1:${port}`;
  const image = process.env.POSTGREST_IMAGE;
  if (image) {
    const name = `restricted-api-${process.pid}-${port}`;
    const child = spawn('docker', ['run', '--rm', '--name', name, '--network', 'host',
      '-e', `PGRST_DB_URI=${dbUrl}`, '-e', `PGRST_JWT_SECRET=${secret}`, '-e', 'PGRST_DB_SCHEMAS=public',
      '-e', 'PGRST_DB_ANON_ROLE=anon', '-e', `PGRST_SERVER_PORT=${port}`, image], { stdio: 'inherit' });
    for (let i = 0; ; i++) {
      const up = await fetch(`${url}/`).then((r) => r.status < 500, () => false);
      if (up) break;
      if (i > 120) throw new Error('PostgREST did not start');
      await new Promise((r) => setTimeout(r, 500));
    }
    return { url, real: true, close: () => new Promise((done) => {
      child.on('exit', () => done());
      spawn('docker', ['rm', '-f', name], { stdio: 'ignore' });
    }) };
  }

  const publicKey = secret.startsWith('{') ? createPublicKey({ key: JSON.parse(secret).keys[0], format: 'jwk' }) : null;
  const id = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', async () => {
      const reply = (status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
      let claims: Record<string, unknown> = { role: 'anon' };
      const token = req.headers.authorization?.replace(/^Bearer /, '');
      try {
        if (token) claims = jwt.verify(token, publicKey ?? secret, { algorithms: [publicKey ? 'ES256' : 'HS256'] }) as Record<string, unknown>;
      } catch { return reply(401, { message: 'bad token' }); }
      const pg = new Client({ connectionString: dbUrl });
      try {
        await pg.connect();
        await pg.query('BEGIN');
        await pg.query(`SELECT set_config('role', $1, true), set_config('request.jwt.claims', $2, true)`, [claims.role ?? 'anon', JSON.stringify(claims)]);
        const u = new URL(req.url!, url);
        const rpc = u.pathname.match(/^\/rpc\/(.+)$/);
        const args = Object.entries(raw ? JSON.parse(raw) : {});
        const values = args.map(([, v]) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v));
        const target = id(rpc?.[1] ?? u.pathname.slice(1));
        const sql = rpc ? `SELECT public.${target}(${args.map(([k], i) => `${id(k)} => $${i + 1}`)}) AS r`
          : req.method === 'GET' ? `SELECT * FROM public.${target}`
          : req.method === 'DELETE' ? `DELETE FROM public.${target}`
          : req.method === 'POST' ? `INSERT INTO public.${target} (${args.map(([k]) => id(k))}) VALUES (${args.map((_, i) => `$${i + 1}`)})`
          : `UPDATE public.${target} SET ${args.map(([k], i) => `${id(k)} = $${i + 1}`)}`;
        const out = await pg.query(sql, values);
        await pg.query('COMMIT');
        reply(200, rpc ? out.rows[0].r : out.rows);
      } catch (e) {
        const code = (e as { code?: string }).code;
        reply(code === '42501' ? 403 : code === '42883' || code === '42P01' ? 404 : 400, { code, message: (e as Error).message });
      } finally { await pg.end().catch(() => undefined); }
    });
  });
  await new Promise<void>((ok) => server.listen(port, '127.0.0.1', ok));
  return { url, real: false, close: () => new Promise((ok) => { server.closeAllConnections(); server.close(() => ok()); }) };
}
