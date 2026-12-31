/**
 * A 429 whose Retry-After is longer than the 3s we are willing to wait is not retried.
 * Measured 2026-12-30: groq's daily cap (100 requests) refused 1,997 of 2,709 calls, and each one waited
 * 3s and was refused again, holding back the stand-in and the next wave.
 */
jest.mock('../src/billing/log-call', () => ({ logLlmCall: jest.fn(async () => undefined) }));
jest.mock('../src/hal/ground-truth-gate', () => ({
  checkGroundTruth: jest.fn(async () => ({ verdict: 'no_match', corroborating: [], contradicting: [], reason: 'mocked', degraded: false })),
}));

import { factCheck, type FactCheckProviderCfg } from '../src/hal/fact-check';

const panel: FactCheckProviderCfg[] = [{ name: 'groq', endpoint: 'http://groq.test/v1', apiKey: 'k', model: 'openai-test', family: 'openai', tier: 'free' }];

const originalFetch = global.fetch;
afterAll(() => { global.fetch = originalFetch; });

async function callsFor(retryAfter: string | null): Promise<number> {
  const fetchMock = jest.fn(async () => ({ ok: false, status: 429, headers: { get: () => retryAfter }, text: async () => 'rate limit' }));
  (global as any).fetch = fetchMock;
  await factCheck('Paris is the capital of France.', panel);
  return fetchMock.mock.calls.length;
}

it('retry-after past the cap (daily limit): one call, no wait', async () => {
  expect(await callsFor('864')).toBe(1);
});

it('a short retry-after is still retried once', async () => {
  expect(await callsFor('1')).toBe(2);
}, 10_000);

it('no retry-after header is still retried once', async () => {
  expect(await callsFor(null)).toBe(2);
}, 10_000);
