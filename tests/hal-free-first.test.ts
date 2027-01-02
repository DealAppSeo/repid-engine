/**
 * HAL_FREE_FIRST (2026-12-31, default off): every free host for a seat is asked before the host that bills per token.
 *
 * What must hold: off changes nothing; a seat is still one family and one vote; the billed host is asked only when the
 * free ones failed; two seats on one upstream are one host; user text never goes to an OpenRouter host that collects it;
 * and a host that refused for the day is not asked again by every check.
 */
jest.mock('../src/billing/log-call', () => ({ logLlmCall: jest.fn(async () => undefined) }));
jest.mock('../src/hal/ground-truth-gate', () => ({
  checkGroundTruth: jest.fn(async () => ({ verdict: 'no_match', corroborating: [], contradicting: [], reason: 'mocked', degraded: false })),
}));

const mockRecord = jest.fn(async (..._a: unknown[]) => undefined);
jest.mock('../src/cache/provider-health', () => ({ recordProviderCall: (...a: unknown[]) => mockRecord(...a) }));

import { auditFamilyIndependence, buildFactCheckProvidersWith, factCheck, type FactCheckProviderCfg } from '../src/hal/fact-check';
import { isResting, noteResult, resetResting, restMsAfter } from '../src/hal/free-first';

const NAMES = /^(HAL_|LITELLM_|LLM_DISABLED|LOCAL_LLM_BASE_URL$|OPENAI_BASE_URL$|ONLY_ATTESTATIONS|SEAN_PAID|ALLOW_PAID)|_API_KEY$/;
const saved = { ...process.env };
const KEYS = {
  GROQ_API_KEY: 'g', CEREBRAS_API_KEY: 'c', ZAI_API_KEY: 'z', OPENROUTER_API_KEY: 'o',
  LITELLM_URL: 'https://gateway.test/', LITELLM_MASTER_KEY: 'm',
  HAL_S2_CEREBRAS_MODEL: 'qwen-3.8-27b', HAL_QUORUM_AUTOBACKFILL: 'false',
};
const build = (env: Record<string, string> = {}): FactCheckProviderCfg[] => {
  for (const k of Object.keys(process.env)) if (NAMES.test(k)) delete process.env[k];
  Object.assign(process.env, KEYS, env);
  for (const [k, v] of Object.entries(env)) if (v === '') delete process.env[k];
  return buildFactCheckProvidersWith({ groq: true, cerebras: true, zai: true, fireworks: false, deepseek: false, gemini: false, mistral: false, qwen: false });
};
const chain = (p: FactCheckProviderCfg | undefined): string[] => (p ? [p.name, ...chain(p.standIn)] : []);
const seats = (ps: FactCheckProviderCfg[]) => ps.map((p) => chain(p).join('>')).sort();

const DAY_LIMIT = '{"error":{"message":"Rate limit reached for model `m` in organization `o` service tier `on_demand` on requests per day (RPD): Limit 100, Used 100"}}';
const originalFetch = global.fetch;
let down: Record<string, { status: number; text: string }>;
let calls: { host: string; model: string; body: any }[];
beforeEach(() => {
  resetResting();
  down = {};
  calls = [];
  (global as any).fetch = jest.fn(async (url: string, init: any) => {
    const body = JSON.parse(init.body);
    calls.push({ host: new URL(String(url)).host, model: body.model, body });
    const d = down[body.model];
    if (d) return { ok: false, status: d.status, headers: { get: () => '0.001' }, text: async () => d.text, json: async () => ({}) };
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ choices: [{ message: { content: '{"verdict":"TRUE","confidence":95,"note":"ok"}' }, finish_reason: 'stop' }], usage: {} }) };
  });
});
afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
});
afterAll(() => { global.fetch = originalFetch; });
const askedModels = () => [...new Set(calls.map((c) => c.model))].sort();

describe('the panel', () => {
  it('off: exactly the panel of today, whatever keys are present', () => {
    expect(seats(build())).toEqual(['cerebras', 'groq>cerebras-gpt-oss', 'zai']);
    expect(seats(build({ HAL_FREE_FIRST: 'yes' }))).toEqual(seats(build()));
  });

  it('on: free hosts first, the billed one last, one seat per family', () => {
    const ps = build({ HAL_FREE_FIRST: 'true' });
    expect(seats(ps)).toEqual(['groq-qwen>cerebras', 'groq>groq-120b>cerebras-gpt-oss', 'or-gemma', 'zai']);
    expect(auditFamilyIndependence(ps).collapsed).toEqual([]);
    for (const p of ps) for (let s = p.standIn; s; s = s.standIn) expect(s.family).toBe(p.family);
  });

  it('a missing key leaves that seat as it was', () => {
    expect(seats(build({ HAL_FREE_FIRST: 'true', LITELLM_MASTER_KEY: '', OPENROUTER_API_KEY: '' }))).toEqual(seats(build()));
  });

  it('a switched-off host is gone from every step of every seat, not only from the front', () => {
    const on = (off: string) => seats(build({ HAL_FREE_FIRST: 'true', LLM_DISABLED_PROVIDERS: off }));
    expect(on('cerebras')).toEqual(['groq-qwen', 'groq>groq-120b', 'or-gemma', 'zai']);
    expect(on('cerebras-gpt-oss')).toEqual(['groq-qwen>cerebras', 'groq>groq-120b', 'or-gemma', 'zai']);
    expect(on('groq')).toEqual(['cerebras', 'or-gemma', 'zai']);
    expect(on('groq-120b,groq-qwen')).toEqual(['cerebras', 'groq>cerebras-gpt-oss', 'or-gemma', 'zai']);
    expect(on('openrouter')).toEqual(on('or-gemma'));
    expect(on('openrouter').join()).not.toContain('gemma');
    expect(seats(build({ HAL_FREE_FIRST: 'true', LLM_DISABLED_PROVIDERS: 'cerebras', LITELLM_URL: '' }))).toEqual(['groq', 'or-gemma', 'zai']);
  });

  it('not behind a local base: every prompt stays on that box', () => {
    expect(JSON.stringify(build({ HAL_FREE_FIRST: 'true', LOCAL_LLM_BASE_URL: 'http://localhost:11434/v1' }))).not.toMatch(/gateway\.test|openrouter/);
  });
});

describe('a check', () => {
  const check = (ps: FactCheckProviderCfg[]) => factCheck('Paris is the capital of France.', ps);

  it('free hosts up: four families answer and Cerebras is never called', async () => {
    const r = await check(build({ HAL_FREE_FIRST: 'true' }));
    expect(r.families_used).toBe(4);
    expect(calls.some((c) => c.host.includes('cerebras'))).toBe(false);
  });

  it('CONTROL, off: the same check calls Cerebras', async () => {
    await check(build());
    expect(calls.some((c) => c.host.includes('cerebras'))).toBe(true);
  });

  it('a seat walks its whole chain: both free models spent, then Cerebras, still one vote', async () => {
    down = { 'openai/gpt-oss-20b': { status: 429, text: DAY_LIMIT }, 'hal/gpt-oss-120b': { status: 429, text: DAY_LIMIT } };
    const r = await check(build({ HAL_FREE_FIRST: 'true' }));
    expect(r.families_used).toBe(4);
    expect(r.verdicts.filter((v) => v.verdict === 'TRUE').map((v) => v.provider).sort()).toEqual(['cerebras-gpt-oss', 'groq-qwen', 'or-gemma', 'zai']);
    expect(r.provider_health!.failed.map((f) => f.name).sort()).toEqual(['groq', 'groq-120b']);
  });

  it('Cerebras switched off: it is not called even when every free host for its seats is spent', async () => {
    for (const m of ['openai/gpt-oss-20b', 'hal/gpt-oss-120b', 'hal/qwen3.8-27b']) down[m] = { status: 429, text: DAY_LIMIT };
    await factCheck('Water boils at 100 C at sea level.', build({ HAL_FREE_FIRST: 'true', LLM_DISABLED_PROVIDERS: 'cerebras' }));
    expect(calls.length).toBeGreaterThan(3);
    expect(calls.filter((c) => /cerebras/.test(c.host))).toEqual([]);
  });

  it('spent for the day: the next check does not ask those two again, and says so', async () => {
    down = { 'openai/gpt-oss-20b': { status: 429, text: DAY_LIMIT }, 'hal/gpt-oss-120b': { status: 429, text: DAY_LIMIT } };
    const ps = build({ HAL_FREE_FIRST: 'true' });
    const counted = () => mockRecord.mock.calls.map((c) => c[0]).filter((n) => n === 'groq' || n === 'groq-120b').sort();
    mockRecord.mockClear();
    await check(ps);
    expect(counted()).toEqual(['groq', 'groq-120b']); // asked and refused: two failed calls
    calls = [];
    mockRecord.mockClear();
    const r = await check(ps);
    expect(counted()).toEqual([]); // not asked: no call to count
    expect(r.provider_health!.attempted).toBe(6); // but still two missing voters, so the quorum stays partial
    expect(r.quorum).toBe('partial');
    expect(askedModels()).not.toContain('openai/gpt-oss-20b');
    expect(askedModels()).not.toContain('hal/gpt-oss-120b');
    expect(r.provider_health!.failed.find((f) => f.name === 'groq')!.error).toMatch(/not asked/);
    expect(r.families_used).toBe(4);
  });

  it('CONTROL, off: a refused host is asked again by the next check, as today', async () => {
    down = { 'openai/gpt-oss-20b': { status: 429, text: DAY_LIMIT } };
    const ps = build();
    await check(ps);
    calls = [];
    await check(ps);
    expect(askedModels()).toContain('openai/gpt-oss-20b');
  });

  it("OpenRouter is told to use only hosts that don't collect prompts; no other host gets that field", async () => {
    await check(build({ HAL_FREE_FIRST: 'true' }));
    for (const c of calls) {
      if (c.host === 'openrouter.ai') expect(c.body.provider).toEqual({ data_collection: 'deny' });
      else expect(c.body).not.toHaveProperty('provider');
    }
    expect(calls.some((c) => c.host === 'openrouter.ai')).toBe(true);
  });

  it('two Groq models through two addresses are one host: they alone never end a check early', async () => {
    const ps = build({ HAL_FREE_FIRST: 'true' }).filter((p) => ['groq', 'groq-qwen'].includes(p.name));
    const r = await factCheck('Paris is the capital of France.', ps, { earlyReturnOnAgreement: true });
    expect(r.provider_health!.early_return).toBe(false);
  });
});

describe('resting', () => {
  it('only a refusal that will last rests a host', () => {
    expect(restMsAfter(`HTTP 429: ${DAY_LIMIT}`)).toBe(15 * 60_000);
    for (const s of [401, 402, 403, 404, 410]) expect(restMsAfter(`HTTP ${s}: no`)).toBe(60 * 60_000);
    for (const e of [undefined, 'timeout after 20000ms', 'HTTP 503: busy', 'HTTP 429: requests per minute (RPM)', 'unparseable reply']) expect(restMsAfter(e)).toBe(0);
  });

  it('ends by itself', () => {
    const p = { name: 'groq', model: 'm' };
    noteResult(p, `HTTP 429: ${DAY_LIMIT}`, 1000);
    expect(isResting(p, 1000 + 14 * 60_000)).toBe(true);
    expect(isResting(p, 1000 + 15 * 60_000)).toBe(false);
  });
});
