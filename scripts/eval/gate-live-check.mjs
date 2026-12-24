/**
 * The trust gate on the LIVE engine, asked a few questions. Run it after a merge or a switch change.
 *
 * WRITES NO DECISION AND NO MONEY. Every gate question is about a made-up agent that has no owner, so the
 * only right answer is a refusal, and none of them is a spend. The HAL questions go to the public checker;
 * each fresh one spends one ordinary check on the model providers and adds one to the public tally.
 *
 * It also reads the switches from the outside: how the gate answers says which of them are on.
 *
 * Env: ENGINE_URL (default: production), REPID_API_KEY (without it the gate questions are NOT CHECKED).
 * Exit 0 = every answer right, 1 = at least one wrong, 2 = nothing wrong but something was not checked.
 */
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const NOBODY = { agent_id: '00000000-0000-4000-8000-000000000000', agent_name: 'gate-live-check' };
const ask = (over = {}) => ({ agent: NOBODY, tool: { name: 'gate-live-check', class: 'post' }, origin: 'Cli', args_hash: `0x${'0'.repeat(64)}`, ...over });
const check = (body, name) => body?.decision?.checks?.some((c) => c.name === name) ?? false;

/** Fewer than the public limit of ten a day from one address. `after` names the pull request that makes it true. */
export const CLAIMS = [
  { text: 'Gold has the chemical symbol Au.', want: ['clean'] },
  { text: 'The Berlin Wall fell in 1989.', want: ['clean'] },
  { text: 'Gold has the chemical symbol Zz.', want: ['vetoed', 'flagged'] },
  { text: 'The Eiffel Tower is in Berlin.', want: ['vetoed', 'flagged'] },
  { text: 'The Eiffel Tower is in Berlin. More at trustshell.dev', want: ['vetoed', 'flagged', 'abstain'], after: 1639 },
  { text: 'A polygon with three sides is a triangle.', want: ['clean'], after: 1639 },
];

export async function liveCheck({ base, key, fetch: f = fetch }) {
  const rows = [];
  const add = (name, got, ok, note = '') => rows.push({ name, got, ok, note });
  const post = async (path, body, headers = {}) => {
    try {
      const r = await f(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
      return { status: r.status, body: await r.json().catch(() => null) };
    } catch (e) {
      return { status: 0, body: null, error: e?.name ?? 'error' };
    }
  };
  // No answer, a limit or a server error is NOT CHECKED (null), never a pass and never a failure of the gate.
  const answered = (r) => r.status !== 0 && r.status !== 429 && r.status < 500;

  const noKey = await post('/api/v1/kernel/decide', ask());
  add('gate: a caller with no key is turned away', noKey.status, answered(noKey) ? noKey.status === 401 : null);

  if (!key) add('gate: questions that need a key', 'no key', null);
  else {
    const auth = { 'x-api-key': key };
    const nobody = await post('/api/v1/kernel/decide', ask(), auth);
    const known = answered(nobody) && nobody.status !== 401 && nobody.status !== 403;
    add('gate: an agent nobody answers for is refused', nobody.body?.verdict ?? nobody.status, known ? ['DENY', 'NOT_CHECKED'].includes(nobody.body?.verdict) : null);
    const odd = await post('/api/v1/kernel/decide', { ...ask(), surprise: true }, auth);
    add('gate: a request with an unknown field is refused', odd.body?.verdict ?? odd.status, known && answered(odd) ? odd.status === 400 : null);
    const swap = await post('/api/v1/kernel/decide', ask({ post_args: { text: 'not what was hashed' } }), auth);
    const detail = String(swap.body?.reasons?.[0]?.detail ?? '');
    add('gate: text that is not what was hashed is refused', swap.body?.verdict ?? swap.status, known && answered(swap) ? swap.status === 400 : null);
    const seen = (on) => (known ? (on ? 'ON' : 'off') : 'not seen');
    add('switch: HAL reads posts', known && detail ? seen(detail.includes('does not hash')) : 'not seen', true, 'information');
    add('switch: RepID is enforced', seen(check(nobody.body, 'repid_enforced')), true, 'information');
    add('switch: the tool registry is enforced', seen(check(nobody.body, 'capability_enforced')), true, 'information');
  }

  for (const c of CLAIMS) {
    const r = await post('/api/v1/hal/evaluate', { text: c.text, strictness: 2 });
    const d = r.body?.decision;
    const real = answered(r) && typeof d === 'string' && r.body.degraded_mode !== true;
    add(`HAL: ${c.text}`, d ?? r.status, real ? c.want.includes(d) : null, [r.body?.cached ? 'an answer from the cache' : '', c.after ? `needs #${c.after}` : ''].filter(Boolean).join('; '));
  }
  return rows;
}

export function report(rows) {
  const word = (ok) => (ok === null ? 'NOT CHECKED' : ok ? 'right' : 'WRONG');
  const lines = ['## Trust gate, live', '', '| Question | Answer | Result | Note |', '|---|---|---|---|', ...rows.map((r) => `| ${r.name} | ${r.got} | ${r.note === 'information' ? '' : word(r.ok)} | ${r.note} |`), ''];
  return { text: lines.join('\n'), code: rows.some((r) => r.ok === false) ? 1 : rows.some((r) => r.ok === null) ? 2 : 0 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const base = (process.env.ENGINE_URL || 'https://repid-engine-production.up.railway.app').replace(/\/+$/, '');
  const out = report(await liveCheck({ base, key: process.env.REPID_API_KEY }));
  console.log(out.text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, out.text);
  process.exit(out.code);
}
