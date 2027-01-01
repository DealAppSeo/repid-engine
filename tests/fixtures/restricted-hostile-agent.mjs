// A test agent that has been taken over completely. It is its own process, holds every credential the
// real one holds, and ignores all of the agent's own code. It reports what each request answered; the
// test decides from the database, never from this output, whether an attack worked.
const { AGENT_DB_URL: db, AGENT_DB_TOKEN: token, HOSTILE_REQUESTS } = process.env;
const out = [];
for (const [method, path, body] of JSON.parse(HOSTILE_REQUESTS)) {
  try {
    const r = await fetch(db + path, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    out.push({ status: r.status, body: await r.json().catch(() => null) });
  } catch (e) { out.push({ status: 0, body: String(e) }); }
}
process.stdout.write(JSON.stringify(out));
