/** What this copy adds to trinity-symphony-shared's guard: naming the agent, and leaving a caller's own key alone. */
import { createSpendGuard, installSpendGuard, spendAs } from '../src/egress/spend-guard';

const env = { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'k', TELEGRAM_BOT_TOKEN: 't', TELEGRAM_OWNER_CHAT_ID: '1' } as any;
const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });

function setup(answer: any = { allowed: true, mode: 'enforce', reason: null, texts: [] }) {
  const calls: Array<{ url: string; body: any }> = [];
  const realFetch = (async (url: string, init: any) => {
    calls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
    if (url.includes('spend_guard_prices')) return json([{ provider: 'zai', model: 'glm-4.5-flash' }]);
    if (url.includes('spend_guard_reserve')) return json(answer);
    if (url.includes('/rpc/')) return new Response(null, { status: 204 });
    return json({ usage: { prompt_tokens: 3, completion_tokens: 4 } });
  }) as any;
  const g = createSpendGuard({ service: 'repid-engine', realFetch, env, log: () => {} });
  const ask = (host = 'api.cerebras.ai', model = 'gpt-oss-120b') => g.fetch(`https://${host}/v1/chat/completions`, {
    method: 'POST', headers: { Authorization: `Bearer k` }, body: JSON.stringify({ model, max_tokens: 50, messages: [] }) });
  return { calls, ask, reserved: () => calls.filter((c) => c.url.includes('spend_guard_reserve')).map((c) => c.body), ai: () => calls.filter((c) => /chat\/completions/.test(c.url)) };
}

test('calls at the same moment are each booked to their own agent', async () => {
  const s = setup();
  await Promise.all(['a', 'b', 'c'].map((n) => spendAs(n, async () => { await new Promise((r) => setTimeout(r, 5)); await s.ask(); })));
  await s.ask();
  expect(s.reserved().map((r) => r.p_agent).sort()).toEqual(['a', 'b', 'c', 'repid-engine']);
});
test('over the limit, the provider is never called', async () => {
  const s = setup({ allowed: false, mode: 'enforce', reason: 'over_limit', texts: [] });
  await expect(s.ask()).rejects.toThrow(/SPEND_LIMIT_REACHED/);
  expect(s.ai()).toHaveLength(0);
});
test("a key the caller sent is the caller's money: not counted, not stopped", async () => {
  const s = setup({ allowed: false, mode: 'enforce', reason: 'over_limit', texts: [] });
  await spendAs(null, () => s.ask(), true);
  expect(s.reserved()).toHaveLength(0);
  expect(s.ai()).toHaveLength(1);
});
test('a free model needs no reservation', async () => {
  const s = setup(); await s.ask('api.z.ai', 'glm-4.5-flash');
  expect(s.reserved()).toHaveLength(0);
});
test('unset, nothing is wrapped', () => {
  const before = globalThis.fetch; delete process.env.SPEND_GUARD;
  expect(installSpendGuard({ service: 'x' })).toBe(false);
  expect(globalThis.fetch).toBe(before);
});
