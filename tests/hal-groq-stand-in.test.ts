/**
 * When groq errors, the same model family answers from Cerebras instead (2026-12-22).
 *
 * Groq's free tier allows 100 requests a day across the organisation. Once spent, the panel was often one
 * family, and known-true claims came back NOT CHECKED. The stand-in must add no second vote for a family,
 * cost nothing while groq works, and leave groq's failure visible.
 */
jest.mock('../src/billing/log-call', () => ({ logLlmCall: jest.fn(async () => undefined) }));
jest.mock('../src/hal/ground-truth-gate', () => ({
  checkGroundTruth: jest.fn(async () => ({ verdict: 'no_match', corroborating: [], contradicting: [], reason: 'mocked', degraded: false })),
}));

import { auditFamilyIndependence, buildFactCheckProvidersWith, factCheck, type FactCheckProviderCfg } from '../src/hal/fact-check';

const cfg = (name: string, family: string): FactCheckProviderCfg => ({ name, endpoint: `http://${name}.test/v1`, apiKey: 'k', model: `${family}-test`, family, tier: 'free' });
const panel = (): FactCheckProviderCfg[] => [{ ...cfg('groq', 'openai'), standIn: cfg('cerebras-gpt-oss', 'openai') }, cfg('cerebras', 'qwen')];

const originalFetch = global.fetch;
let down: string[];
let called: string[];
beforeEach(() => {
  down = [];
  called = [];
  (global as any).fetch = jest.fn(async (url: string) => {
    const host = new URL(String(url)).hostname.replace('.test', '');
    called.push(host);
    return down.includes(host)
      ? { ok: false, status: 429, headers: { get: () => null }, text: async () => 'rate limit', json: async () => ({ error: { message: 'rate limit' } }) }
      : { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ choices: [{ message: { content: '{"verdict":"TRUE","confidence":95,"note":"ok"}' }, finish_reason: 'stop' }], usage: {} }) };
  });
});
afterAll(() => { global.fetch = originalFetch; });

describe('asking the stand-in', () => {
  it('groq down: the stand-in votes, two families answer, and groq is still reported as failed', async () => {
    down = ['groq'];
    const r = await factCheck('Paris is the capital of France.', panel());
    expect(r.families_used).toBe(2);
    expect(r.verdicts.find((v) => v.provider === 'cerebras-gpt-oss')).toMatchObject({ verdict: 'TRUE' });
    expect(r.provider_health!.failed.map((f) => f.name)).toEqual(['groq']);
    expect(r.quorum).not.toBe('full');
  });

  it('CONTROL: without a stand-in the same outage leaves one family', async () => {
    down = ['groq'];
    const r = await factCheck('Paris is the capital of France.', panel().map(({ standIn: _s, ...p }) => p));
    expect(r.families_used).toBe(1);
  });

  it('groq up: the stand-in is never called', async () => {
    const r = await factCheck('Paris is the capital of France.', panel());
    expect(called).not.toContain('cerebras-gpt-oss');
    expect(r.verdicts.map((v) => v.provider).sort()).toEqual(['cerebras', 'groq']);
  });

  it('both down: two failures and no vote for the family', async () => {
    down = ['groq', 'cerebras-gpt-oss'];
    const r = await factCheck('Paris is the capital of France.', panel());
    expect(r.families_used).toBe(1);
    expect(r.provider_health!.failed.map((f) => f.name).sort()).toEqual(['cerebras-gpt-oss', 'groq']);
  });

  it('works on the early-return path too', async () => {
    down = ['groq'];
    const r = await factCheck('Paris is the capital of France.', panel(), { earlyReturnOnAgreement: true });
    expect(r.families_used).toBe(2);
    expect(r.provider_health!.failed.map((f) => f.name)).toEqual(['groq']);
  });
});

describe('building the stand-in', () => {
  const NAMES = /^(HAL_|LOCAL_LLM_BASE_URL$|OPENAI_BASE_URL$|ONLY_ATTESTATIONS)|_API_KEY$/;
  const saved = { ...process.env };
  const build = (env: Record<string, string>) => {
    for (const k of Object.keys(process.env)) if (NAMES.test(k)) delete process.env[k];
    Object.assign(process.env, { GROQ_API_KEY: 'g', CEREBRAS_API_KEY: 'c', HAL_S2_CEREBRAS_MODEL: 'qwen-3.8-27b', HAL_QUORUM_AUTOBACKFILL: 'false' }, env);
    return buildFactCheckProvidersWith({ groq: true, cerebras: true });
  };
  const standIn = (ps: FactCheckProviderCfg[]) => ps.find((p) => p.name === 'groq')?.standIn;
  afterEach(() => {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  });

  it('groq gets one of its own family, and the panel stays one provider per family', () => {
    const ps = build({});
    expect(standIn(ps)).toMatchObject({ name: 'cerebras-gpt-oss', model: 'gpt-oss-120b', apiKey: 'c' });
    expect(standIn(ps)!.family).toBe(ps.find((p) => p.name === 'groq')!.family);
    expect(ps.map((p) => p.name).sort()).toEqual(['cerebras', 'groq']);
    expect(auditFamilyIndependence(ps).collapsed).toEqual([]);
  });

  it('none when switched off, when groq runs another family, or when Cerebras already votes in this one', () => {
    expect(standIn(build({ HAL_S2_ENABLE_CEREBRAS_GPT_OSS: 'false' }))).toBeUndefined();
    expect(standIn(build({ HAL_S2_GROQ_MODEL: 'qwen/qwen3.8-27b' }))).toBeUndefined();
    expect(standIn(build({ HAL_S2_CEREBRAS_MODEL: 'gpt-oss-120b' }))).toBeUndefined();
  });

  it('none behind a local gateway: its cloud endpoint must not survive the redirect', () => {
    const ps = build({ LOCAL_LLM_BASE_URL: 'http://localhost:11434/v1' });
    expect(ps.length).toBeGreaterThan(0);
    expect(JSON.stringify(ps)).not.toContain('cerebras.ai');
  });
});
