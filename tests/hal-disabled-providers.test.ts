/**
 * LLM_DISABLED_PROVIDERS must stop EVERY call, not only the router's.
 *
 * What was wrong: only src/providers/router.ts read it. The fact-check panel adds a provider when its key is
 * present, so a provider the operator had switched off was still dialled. In the week to 2026-12-28 the four
 * providers named below took 997 fact-check calls and answered none.
 */
import { buildFactCheckProvidersWith, grokApiKey } from '../src/hal/fact-check';

jest.mock('../src/db', () => ({
  db: { from() { throw new Error('db_unavailable_in_unit_test'); } },
}));

const KEYS = ['GROQ_API_KEY', 'DEEPSEEK_API_KEY', 'TOGETHER_API_KEY', 'FIREWORKS_API_KEY', 'XAI_API_KEY', 'GROK_API_KEY'];
const ENVS = [...KEYS, 'LLM_DISABLED_PROVIDERS', 'HAL_QUORUM_AUTOBACKFILL'];
const ALL_ON = { groq: true, cerebras: false, deepseek: true, together: true, fireworks: true } as any;
const names = () => buildFactCheckProvidersWith(ALL_ON).map((p) => p.name);

describe('LLM_DISABLED_PROVIDERS reaches the fact-check panel', () => {
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    for (const k of ENVS) { saved[k] = process.env[k]; delete process.env[k]; }
    for (const k of KEYS) process.env[k] = 'k';
  });
  afterEach(() => {
    for (const k of ENVS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  });

  it('unset: nothing changes, all four are still dialled', () => {
    expect(names()).toEqual(expect.arrayContaining(['groq', 'deepseek', 'together', 'fireworks']));
    expect(grokApiKey()).toBe('k');
  });

  it('listed: dropped even with the enable flag on and the key present; the rest stay', () => {
    process.env.LLM_DISABLED_PROVIDERS = 'deepseek, Together,fireworks,grok';
    const n = names();
    expect(n).toContain('groq');
    for (const off of ['deepseek', 'together', 'fireworks']) expect(n).not.toContain(off);
    expect(grokApiKey()).toBeUndefined();
  });

  it('listed: key-presence backfill does not bring one back', () => {
    process.env.HAL_QUORUM_AUTOBACKFILL = 'true';
    process.env.LLM_DISABLED_PROVIDERS = 'deepseek';
    expect(names()).not.toContain('deepseek');
  });
});
