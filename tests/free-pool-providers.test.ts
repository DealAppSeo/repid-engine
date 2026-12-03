// The router's imports read these at load; any value will do, nothing connects.
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'http://localhost:54321';
process.env.SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY || 'dummy';

import { NvidiaAdapter } from '../src/providers/nvidia';
import { OpenRouterFreeAdapter } from '../src/providers/openrouter-free';
import { KiloAdapter } from '../src/providers/kilo';
import { operationalCostClass } from '../src/providers/cost-class';

const KEYS = ['NVIDIA_NIM_API_KEY', 'NVIDIA_API_KEY', 'OPENROUTER_API_KEY', 'ROUTER_ENABLE_NVIDIA', 'ROUTER_ENABLE_OPENROUTER_FREE', 'KILO_API_KEY', 'ROUTER_ENABLE_KILO'];
const saved: Record<string, string | undefined> = {};
beforeEach(() => { for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; } });
afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } jest.restoreAllMocks(); });

function chainWith(env: Record<string, string>): { names: string[]; key: (n: string) => string } {
  let out: { names: string[]; key: (n: string) => string } = { names: [], key: () => '' };
  Object.assign(process.env, env);
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const r = require('../src/providers/router');
    out = { names: r.tier0aChainNames(), key: (n: string) => r.resolveAdapterKey(n, 0) };
  });
  return out;
}

function reply(status: number, body: unknown) {
  return jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify(body), { status }) as any);
}

describe('more free providers', () => {
  it('neither joins the chain with nothing set', () => {
    const { names } = chainWith({});
    expect(names).not.toContain('nvidia');
    expect(names).not.toContain('openrouter-free');
    expect(names).not.toContain('kilo');
  });

  it('kilo stays out until it is switched on, then needs no key and sits before the paid tail', () => {
    expect(chainWith({ KILO_API_KEY: 'k-kilo' }).names).not.toContain('kilo');
    const { names, key } = chainWith({ ROUTER_ENABLE_KILO: 'true' });
    expect(names.indexOf('kilo')).toBeGreaterThan(-1);
    expect(names.indexOf('kilo')).toBeLessThan(names.indexOf('gemini'));
    expect(key('kilo')).toBeTruthy(); // an empty key would make the router skip it
    expect(operationalCostClass('kilo')).toBe('free');
  });

  it('kilo sends no Authorization header without a key, and a Bearer header with one', async () => {
    const f = reply(200, { choices: [{ message: { content: 'hi' } }], usage: {} });
    const anon = chainWith({ ROUTER_ENABLE_KILO: 'true' }).key('kilo');
    const out = await new KiloAdapter().complete({ prompt: 'p', maxTokens: 10, temperature: 0, apiKey: anon } as any);
    expect(out).toMatchObject({ answer: 'hi', provider: 'kilo', model: 'kilo-auto/free' });
    expect(String(f.mock.calls[0][0])).toBe('https://ai-gateway.kilo.ai/api/v1/chat/completions');
    expect((f.mock.calls[0][1] as any).headers).not.toHaveProperty('Authorization');
    reply(200, { choices: [{ message: { content: 'hi' } }], usage: {} }); // a Response body reads once
    process.env.KILO_API_KEY = 'k-kilo';
    await new KiloAdapter().complete({ prompt: 'p', maxTokens: 10, temperature: 0, apiKey: 'k-kilo' } as any);
    expect((f.mock.calls[1][1] as any).headers.Authorization).toBe('Bearer k-kilo');
  });

  it('nvidia joins when its key is set, before the paid tail, and can be switched off', () => {
    const { names, key } = chainWith({ NVIDIA_NIM_API_KEY: 'k-nv' });
    expect(names).toContain('nvidia');
    expect(names.indexOf('nvidia')).toBeLessThan(names.indexOf('gemini'));
    expect(key('nvidia')).toBe('k-nv');
    expect(chainWith({ NVIDIA_NIM_API_KEY: 'k-nv', ROUTER_ENABLE_NVIDIA: 'false' }).names).not.toContain('nvidia');
  });

  it('openrouter-free stays out until it is switched on, even with the key present', () => {
    expect(chainWith({ OPENROUTER_API_KEY: 'k-or' }).names).not.toContain('openrouter-free');
    const { names, key } = chainWith({ OPENROUTER_API_KEY: 'k-or', ROUTER_ENABLE_OPENROUTER_FREE: 'true' });
    expect(names.indexOf('openrouter-free')).toBeLessThan(names.indexOf('gemini'));
    expect(key('openrouter-free')).toBe('k-or');
  });

  it('both are classed free, so a caller with no key may be routed to them', () => {
    expect(operationalCostClass('nvidia')).toBe('free');
    expect(operationalCostClass('openrouter-free')).toBe('free');
  });

  it('nvidia asks the NIM endpoint for its default model and returns the answer', async () => {
    const f = reply(200, { choices: [{ message: { content: 'hi' } }], usage: { prompt_tokens: 3, completion_tokens: 1 } });
    const out = await new NvidiaAdapter().complete({ prompt: 'p', maxTokens: 10, temperature: 0, apiKey: 'k' } as any);
    expect(out).toMatchObject({ answer: 'hi', provider: 'nvidia', model: 'nvidia/nemotron-3.5-lightning-30b-a3b' });
    expect(String(f.mock.calls[0][0])).toBe('https://integrate.api.nvidia.com/v1/chat/completions');
  });

  it('nvidia reports a 429 as rate limiting, not as a broken provider', async () => {
    reply(429, { error: 'slow down' });
    await expect(new NvidiaAdapter().complete({ prompt: 'p', maxTokens: 10, temperature: 0, apiKey: 'k' } as any)).rejects.toThrow(/rate limited/);
  });

  it('openrouter-free asks for the free router and is logged under its own name', async () => {
    const f = reply(200, { choices: [{ message: { content: 'hi' } }], usage: {} });
    const out = await new OpenRouterFreeAdapter().complete({ prompt: 'p', maxTokens: 10, temperature: 0, apiKey: 'k' } as any);
    expect(out.provider).toBe('openrouter-free');
    expect(JSON.parse(String((f.mock.calls[0][1] as any).body)).model).toBe('openrouter/free');
  });
});
