/**
 * "The stand-in never fired" and "it fired and was cut off" were THE SAME OBSERVATION (2026-12-25).
 *
 * `cerebras-gpt-oss` is groq's stand-in, added because groq's free tier runs out early in the day and
 * takes with it the second family most checks need. Asked how often it actually covers that outage,
 * the only available answer was the call ledger: it appeared in 243 of the 1,084 quorums where groq
 * failed in a 7-day window. That looked like a 22% fire rate and it is not a measurement of one —
 * `queryProvider` returns early on abort WITHOUT logging a call, so a stand-in that was aborted, or
 * that was never attached, or that fired and arrived late, all leave exactly no row. Three different
 * facts, one observable.
 *
 * Every explanation built on that number was therefore unfalsifiable, and three were proposed and
 * discarded before the hole in the ruler was noticed. These counters exist so the next reading is
 * about the fallback rather than about the logger. Same lesson as `provider_health.skipped`: a thing
 * that did not happen must say WHY, or it is indistinguishable from a thing that was never tried.
 *
 * NOT_CHECKED by this file: the live firing rate. These assertions prove the counters tell the cases
 * apart; only production traffic can say which case dominates.
 */
jest.mock('../src/billing/log-call', () => ({ logLlmCall: jest.fn(async () => undefined) }));
jest.mock('../src/hal/ground-truth-gate', () => ({
  checkGroundTruth: jest.fn(async () => ({ verdict: 'no_match', corroborating: [], contradicting: [], reason: 'mocked', degraded: false })),
}));

import { factCheck, type FactCheckProviderCfg } from '../src/hal/fact-check';

const cfg = (name: string, family: string): FactCheckProviderCfg => ({ name, endpoint: `http://${name}.test/v1`, apiKey: 'k', model: `${family}-test`, family, tier: 'free' });
const panel = (): FactCheckProviderCfg[] => [{ ...cfg('groq', 'openai'), standIn: cfg('cerebras-gpt-oss', 'openai') }, cfg('cerebras', 'qwen')];
const CLAIM = 'Paris is the capital of France.';

const originalFetch = global.fetch;
let down: string[];
beforeEach(() => {
  down = [];
  (global as any).fetch = jest.fn(async (url: string) => {
    const host = new URL(String(url)).hostname.replace('.test', '');
    return down.includes(host)
      ? { ok: false, status: 429, headers: { get: () => null }, text: async () => 'rate limit', json: async () => ({ error: { message: 'rate limit' } }) }
      : { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ choices: [{ message: { content: '{"verdict":"TRUE","confidence":95,"note":"ok"}' }, finish_reason: 'stop' }], usage: {} }) };
  });
});
afterAll(() => { global.fetch = originalFetch; });

describe('stand-in telemetry tells the three "did not vote" cases apart', () => {
  it('FIRED AND HELPED: a stand-in call is counted as attempted and answered', async () => {
    down = ['groq'];
    const r = await factCheck(CLAIM, panel());
    expect(r.provider_health!.stand_in).toEqual({
      attempted: 1, answered: 1, errored: 0, late: 0, skipped_aborted: 0, no_stand_in: 0,
    });
  });

  it('DID NOT FIRE, NOTHING ATTACHED: the identical outage with no stand-in is counted separately', async () => {
    down = ['groq'];
    const r = await factCheck(CLAIM, panel().map(({ standIn: _s, ...p }) => p));
    // This is the distinction the ledger could not make: same failing provider, same empty row set,
    // and the reason is now explicit rather than inferred.
    expect(r.provider_health!.stand_in).toEqual({
      attempted: 0, answered: 0, errored: 0, late: 0, skipped_aborted: 0, no_stand_in: 1,
    });
  });

  it('FIRED AND DID NOT HELP: a stand-in that errors is attempted but not answered', async () => {
    down = ['groq', 'cerebras-gpt-oss'];
    const r = await factCheck(CLAIM, panel());
    expect(r.provider_health!.stand_in).toMatchObject({ attempted: 1, answered: 0, errored: 1 });
  });

  it('is ABSENT on a healthy quorum rather than reported as a row of zeroes', async () => {
    const r = await factCheck(CLAIM, panel());
    expect(r.provider_health!.stand_in).toBeUndefined();
  });

  it('counts a provider with no stand-in once per failing provider, not once per quorum', async () => {
    down = ['groq', 'cerebras'];
    const r = await factCheck(CLAIM, panel().map(({ standIn: _s, ...p }) => p));
    expect(r.provider_health!.stand_in).toMatchObject({ no_stand_in: 2, attempted: 0 });
  });

  it('early_return is reported only where an early return was possible, so absence is never read as false', async () => {
    down = ['groq'];
    const withOpt = await factCheck(CLAIM, panel(), { earlyReturnOnAgreement: true });
    expect(withOpt.provider_health!).toHaveProperty('early_return');
    const without = await factCheck(CLAIM, panel());
    expect(without.provider_health!).not.toHaveProperty('early_return');
  });

  it('does not change the verdict it is measuring', async () => {
    down = ['groq'];
    const r = await factCheck(CLAIM, panel());
    expect(r.families_used).toBe(2);
    expect(r.verdicts.find((v) => v.provider === 'cerebras-gpt-oss')).toMatchObject({ verdict: 'TRUE' });
    expect(r.provider_health!.failed.map((f) => f.name)).toEqual(['groq']);
  });
});
