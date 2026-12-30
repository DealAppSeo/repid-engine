/**
 * Notices tampering with the tool-call log, including by the table owner, whom no database rule stops.
 * The log's own hash chain cannot do this: whoever can rewrite a row can rebuild the chain after it.
 *
 *   LOG_READ_URL=<read-only login> npx ts-node --transpile-only scripts/audit/tool-log-fingerprint.ts capture > today.json
 *   LOG_READ_URL=<read-only login> npx ts-node --transpile-only scripts/audit/tool-log-fingerprint.ts compare yesterday.json
 *
 * It is worth only as much as the place the output is kept. That place must be one no agent, and nobody
 * holding the database's keys, can write to. Rows added and altered between two captures are not covered.
 */
import crypto from 'crypto';
import { readFileSync } from 'fs';
import { Client } from 'pg';

export interface Fingerprint { captured_at: string; rows: number; last_id: string; digest: string }

const PAGE = 5000;

/** Digest of every row up to `lastId`, in id order. Read in pages so a large log fits in memory. */
async function digestUpTo(pg: Client, lastId: string): Promise<{ rows: number; digest: string }> {
  const hash = crypto.createHash('sha256');
  let rows = 0;
  for (let after: string | null = null; ;) {
    const { rows: page }: { rows: { id: string; row: string }[] } = await pg.query(
      `SELECT id::text, to_jsonb(t)::text AS row FROM tool_call_log t
        WHERE id <= $1::bigint AND ($2::bigint IS NULL OR id > $2::bigint) ORDER BY t.id LIMIT ${PAGE}`, [lastId, after]);
    for (const r of page) hash.update(`${Buffer.byteLength(r.row)}:${r.row}`);
    rows += page.length;
    if (page.length < PAGE) return { rows, digest: hash.digest('hex') };
    after = page[page.length - 1]!.id;
  }
}

/** One snapshot, in UTC, so the same rows always read the same. */
async function snapshot<T>(pg: Client, work: () => Promise<T>): Promise<T> {
  await pg.query(`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL TIME ZONE 'UTC'`);
  try { return await work(); } finally { await pg.query('ROLLBACK'); }
}

export function capture(pg: Client): Promise<Fingerprint> {
  return snapshot(pg, async () => {
    // Ids are handed out before commit, so a slow write can still land below a newer row. Stop below the
    // oldest row from the last minute; the API cuts writes off after 8 seconds.
    const { rows } = await pg.query(`SELECT coalesce(max(id), 0)::text AS last_id, now()::text AS at FROM tool_call_log
      WHERE id < coalesce((SELECT min(id) FROM tool_call_log WHERE created_at >= now() - interval '1 minute'), 9223372036854775807)`);
    return { captured_at: rows[0].at, last_id: rows[0].last_id, ...(await digestUpTo(pg, rows[0].last_id)) };
  });
}

export function compare(pg: Client, kept: Fingerprint): Promise<{ ok: true } | { ok: false; reason: string }> {
  return snapshot(pg, async () => {
    const now = await digestUpTo(pg, kept.last_id);
    if (now.rows !== kept.rows) return { ok: false as const, reason: `${kept.rows} rows up to id ${kept.last_id} when captured, ${now.rows} now` };
    if (now.digest !== kept.digest) return { ok: false as const, reason: `a row up to id ${kept.last_id} has changed` };
    return { ok: true as const };
  });
}

if (require.main === module) {
  (async () => {
    const [mode, file] = process.argv.slice(2);
    if (!process.env.LOG_READ_URL || !(mode === 'capture' || (mode === 'compare' && file))) throw new Error('usage: LOG_READ_URL=... tool-log-fingerprint.ts capture | compare <file>');
    const pg = new Client({ connectionString: process.env.LOG_READ_URL });
    await pg.connect();
    try {
      if (mode === 'capture') { console.log(JSON.stringify(await capture(pg))); return; }
      const kept = JSON.parse(readFileSync(file!, 'utf8')) as Fingerprint;
      if (!/^\d+$/.test(kept.last_id) || !/^[0-9a-f]{64}$/.test(kept.digest)) throw new Error(`${file} is not a fingerprint`);
      const result = await compare(pg, kept);
      console.log(JSON.stringify(result));
      if (!result.ok) process.exitCode = 1;
    } finally { await pg.end(); }
  })().catch((e) => { console.error(e.message); process.exit(2); });
}
