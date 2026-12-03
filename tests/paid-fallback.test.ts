import { readFileSync } from 'fs';
import { join } from 'path';

const pages: string[] = [];
jest.mock('../src/services/operator-pager', () => ({ pageOperator: (_s: string, reason: string) => { pages.push(reason); } }));

import { paidFallbackOpen, reservePaidFallback, recordPaidFallback, paidFallbackSpentUsd, resetPaidFallback, RESERVE_USD } from '../src/billing/paid-fallback';

const T0 = Date.parse('2026-12-03T10:00:00Z');
const NEXT_DAY = Date.parse('2026-12-04T00:00:01Z');

beforeEach(() => { resetPaidFallback(); pages.length = 0; delete process.env.LLM_PAID_FALLBACK_DAILY_USD; });

describe('the daily paid fallback for free-pool callers', () => {
  it('is closed unless a limit above zero is set', () => {
    expect(reservePaidFallback(T0)).toBe(false);
    for (const v of ['0', '-5', 'five', '']) { process.env.LLM_PAID_FALLBACK_DAILY_USD = v; expect(reservePaidFallback(T0)).toBe(false); }
    expect(paidFallbackSpentUsd(T0)).toBe(0);
    process.env.LLM_PAID_FALLBACK_DAILY_USD = '5';
    expect(reservePaidFallback(T0)).toBe(true);
  });

  it('asking whether there is allowance left charges nothing', () => {
    process.env.LLM_PAID_FALLBACK_DAILY_USD = '5';
    for (let i = 0; i < 1000; i++) expect(paidFallbackOpen(T0)).toBe(true);
    expect(paidFallbackSpentUsd(T0)).toBe(0);
    expect(pages).toHaveLength(0);
  });

  it('a hold is taken in the same step as the check, so the limit bounds how many requests get through', () => {
    process.env.LLM_PAID_FALLBACK_DAILY_USD = String(3 * RESERVE_USD);
    const let_through = Array.from({ length: 10 }, () => reservePaidFallback(T0)).filter(Boolean).length;
    expect(let_through).toBe(3);
    expect(paidFallbackSpentUsd(T0)).toBeCloseTo(3 * RESERVE_USD);
  });

  it('a request whose paid calls all failed still counts, because the hold is never given back', () => {
    process.env.LLM_PAID_FALLBACK_DAILY_USD = String(RESERVE_USD);
    expect(reservePaidFallback(T0)).toBe(true); // nothing is recorded afterwards: every paid call failed
    expect(reservePaidFallback(T0)).toBe(false);
  });

  it('an answer adds only its cost above the hold, and an unpriced answer adds nothing more', () => {
    process.env.LLM_PAID_FALLBACK_DAILY_USD = '5';
    reservePaidFallback(T0);
    recordPaidFallback(0.5, T0);
    expect(paidFallbackSpentUsd(T0)).toBeCloseTo(0.5);
    recordPaidFallback(0, T0); recordPaidFallback(NaN, T0); recordPaidFallback(0.001, T0);
    expect(paidFallbackSpentUsd(T0)).toBeCloseTo(0.5);
  });

  it('closes when the limit is spent and opens again the next UTC day', () => {
    process.env.LLM_PAID_FALLBACK_DAILY_USD = '5';
    reservePaidFallback(T0);
    recordPaidFallback(5.5, T0);
    expect(reservePaidFallback(T0)).toBe(false);
    expect(reservePaidFallback(NEXT_DAY)).toBe(true);
    expect(paidFallbackSpentUsd(NEXT_DAY)).toBeCloseTo(RESERVE_USD);
  });

  it('pages the operator on the first hold of the day and once when the limit is spent', () => {
    process.env.LLM_PAID_FALLBACK_DAILY_USD = '5';
    reservePaidFallback(T0); reservePaidFallback(T0);
    expect(pages).toHaveLength(1);
    expect(pages[0]).toContain('the free pool did not answer');
    recordPaidFallback(6, T0); recordPaidFallback(1, T0);
    expect(pages).toHaveLength(2);
    expect(pages[1]).toContain('daily limit is spent');
  });

  it('the route keeps the paid tail out until the free pool gave no answer and a hold was taken', () => {
    const src = readFileSync(join(__dirname, '../src/routes/route.ts'), 'utf8');
    expect(src).toContain('const freePoolCaller = !operatorKeyed && !bringsOwnKeys;');
    expect(src).toContain('const paidForKeyless = freePoolCaller ? notFreeForKeyless([...tier0aChainNames(), ...slmChainNames()], operationalCostClass) : [];');
    expect(src).toContain('if (!paidTailOpen && comesBack.length > 0 && paidFallbackOpen()) {');
    // the hold is taken after the router picked a provider on our key and before the call
    const hold = src.indexOf('if (paidTailOpen && !paidHeld && billedToUs(adapter.name) && !onCallersKey) {');
    expect(hold).toBeGreaterThan(src.indexOf('} = await routeRequest(routeReq, excludeProviders);'));
    expect(hold).toBeLessThan(src.indexOf('const apiKey = resolveAdapterKey('));
    expect(src.match(/reservePaidFallback\(\)/g)).toHaveLength(1);
    expect(src).toContain('const onCallersKey = adapter.tier === 1 && Boolean(');
    expect(src).toContain('if (paidHeld && billedToUs(adapter.name) && !onCallersKey) recordPaidFallback(cost_usd);');
  });
});
