import { readFileSync } from 'fs';
import { join } from 'path';

const pages: string[] = [];
jest.mock('../src/services/operator-pager', () => ({ pageOperator: (_s: string, reason: string) => { pages.push(reason); } }));

import { paidFallbackOpen, recordPaidFallback, paidFallbackSpentUsd, resetPaidFallback, MIN_CHARGE_USD } from '../src/billing/paid-fallback';

const T0 = Date.parse('2026-12-03T10:00:00Z');
const NEXT_DAY = Date.parse('2026-12-04T00:00:01Z');

beforeEach(() => { resetPaidFallback(); pages.length = 0; delete process.env.LLM_PAID_FALLBACK_DAILY_USD; });

describe('the daily paid fallback for free-pool callers', () => {
  it('is closed unless a limit above zero is set', () => {
    expect(paidFallbackOpen(T0)).toBe(false);
    for (const v of ['0', '-5', 'five', '']) { process.env.LLM_PAID_FALLBACK_DAILY_USD = v; expect(paidFallbackOpen(T0)).toBe(false); }
    process.env.LLM_PAID_FALLBACK_DAILY_USD = '5';
    expect(paidFallbackOpen(T0)).toBe(true);
  });

  it('closes when the limit is spent and opens again the next UTC day', () => {
    process.env.LLM_PAID_FALLBACK_DAILY_USD = '5';
    recordPaidFallback('gemini', 4.99, T0);
    expect(paidFallbackOpen(T0)).toBe(true);
    recordPaidFallback('gemini', 0.02, T0);
    expect(paidFallbackOpen(T0)).toBe(false);
    expect(paidFallbackOpen(NEXT_DAY)).toBe(true);
    expect(paidFallbackSpentUsd(NEXT_DAY)).toBe(0);
  });

  it('a call with no price still counts, so unpriced models cannot run for ever', () => {
    process.env.LLM_PAID_FALLBACK_DAILY_USD = '0.002';
    recordPaidFallback('never-priced', 0, T0);
    recordPaidFallback('never-priced', NaN, T0);
    expect(paidFallbackSpentUsd(T0)).toBeCloseTo(2 * MIN_CHARGE_USD);
    expect(paidFallbackOpen(T0)).toBe(false);
  });

  it('pages the operator on the first paid call of the day and once when the limit is spent', () => {
    process.env.LLM_PAID_FALLBACK_DAILY_USD = '5';
    recordPaidFallback('deepseek', 0.01, T0);
    recordPaidFallback('deepseek', 0.01, T0);
    expect(pages).toHaveLength(1);
    expect(pages[0]).toContain('deepseek was used on our key');
    recordPaidFallback('deepseek', 5, T0);
    recordPaidFallback('deepseek', 1, T0);
    expect(pages).toHaveLength(2);
    expect(pages[1]).toContain('daily limit is spent');
  });

  it('the route opens the paid tail only through this gate, and counts what it spends', () => {
    const src = readFileSync(join(__dirname, '../src/routes/route.ts'), 'utf8');
    expect(src).toContain('const freePoolCaller = !operatorKeyed && !bringsOwnKeys;');
    expect(src).toContain('freePoolCaller && !paidFallbackOpen() ? notFreeForKeyless([...tier0aChainNames(), ...slmChainNames()], operationalCostClass) : []');
    expect(src).toContain("if (freePoolCaller && billedToUs(adapter.name)) recordPaidFallback(adapter.name, cost_usd);");
  });
});
