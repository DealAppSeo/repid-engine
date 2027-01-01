// The restricted test agent. It holds two credentials, a database token and an engine key, and no SQL
// login, provider key, Railway token or shared signing secret. Every limit on it is enforced by the
// database or the engine; nothing here is a security control.
//
//   AGENT_DB_URL      database API, e.g. https://<project>/rest/v1
//   AGENT_DB_TOKEN    token naming the restricted role
//   AGENT_DB_APIKEY   the project's publishable key, where the API gateway asks for one
//   AGENT_ENGINE_URL  engine base URL
//   AGENT_ENGINE_KEY  this agent's own engine key
//
//   node scripts/restricted-agent/worker.mjs [--once]
const { AGENT_DB_URL, AGENT_DB_TOKEN, AGENT_DB_APIKEY, AGENT_ENGINE_URL, AGENT_ENGINE_KEY } = process.env;
const POLL_MS = 30_000;

async function post(url, token, body, extra = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...extra },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
    redirect: 'error',
  });
  if (!res.ok) throw new Error(`${new URL(url).pathname} answered ${res.status}`);
  return res.json();
}
const db = (fn, args = {}) => post(`${AGENT_DB_URL}/rpc/${fn}`, AGENT_DB_TOKEN, args, AGENT_DB_APIKEY ? { apikey: AGENT_DB_APIKEY } : {});

async function cycle() {
  const status = await db('restricted_status');
  await db('restricted_heartbeat', { p_status: status.halted ? 'halted' : 'idle' });
  if (status.halted) return console.log('halted');
  const claim = await db('restricted_claim_task');
  if (!claim.ok) return console.log(`claim refused: ${claim.refused}`);
  if (!claim.task) return console.log('no task');
  const reply = await post(`${AGENT_ENGINE_URL}/api/v1/llm/complete`, AGENT_ENGINE_KEY, {
    prompt: `Do this task and reply with the result only.\n\n${claim.task.title ?? ''}\n${claim.task.description}`,
    max_tokens: 1000,
  });
  await db('restricted_log_tool_call', { p_tool: 'model_call', p_input: { task_id: claim.task.id } });
  const saved = await db('restricted_save_result', { p_task_id: claim.task.id, p_content: reply.answer });
  console.log(saved.ok ? `saved task ${claim.task.id}` : `save refused: ${saved.refused}`);
}

for (;;) {
  try { await cycle(); } catch (e) {
    console.error(`cycle failed: ${e.message}`);
    if (process.argv.includes('--once')) process.exit(1);
  }
  if (process.argv.includes('--once')) break;
  await new Promise((r) => setTimeout(r, POLL_MS));
}
