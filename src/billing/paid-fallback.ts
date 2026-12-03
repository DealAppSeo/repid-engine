/**
 * Paid fallback: a small daily allowance of our own low-cost provider keys for callers who are
 * otherwise held to the free pool (visitors with no key, and agent keys). Sean, 2026-12-03:
 * "limited low cost keys ... with a daily limit, for now let's say $5, so we can stop
 * bottlenecks", one allowance shared by visitors and agents.
 *
 * OFF unless LLM_PAID_FALLBACK_DAILY_USD is a number above 0. The free providers stay first in
 * the chain, so the allowance is touched only when the free pool did not answer.
 *
 * The operator is paged on the first paid call of a UTC day and when the allowance is spent.
 *
 * ponytail: the count lives in this process. A restart or deploy forgets it, so a day with N
 * restarts can spend up to N allowances, and two instances each get their own. Read the day's
 * total from llm_call_log instead if either starts to matter.
 */
import { pageOperator } from '../services/operator-pager';

/** A paid call whose model has no price row would count as $0 and never reach the limit. */
export const MIN_CHARGE_USD = 0.001;

let day = '';
let spentUsd = 0;
let pagedSpent = false;

const utcDay = (now: number) => new Date(now).toISOString().slice(0, 10);

function roll(now: number): void {
  const d = utcDay(now);
  if (d !== day) { day = d; spentUsd = 0; pagedSpent = false; }
}

export function paidFallbackCapUsd(): number {
  const n = Number(process.env['LLM_PAID_FALLBACK_DAILY_USD']);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** May a free-pool caller be routed to a provider billed to us right now? */
export function paidFallbackOpen(now = Date.now()): boolean {
  roll(now);
  const cap = paidFallbackCapUsd();
  return cap > 0 && spentUsd < cap;
}

/** Count one paid call made for a free-pool caller. Never throws: it runs on the success path. */
export function recordPaidFallback(provider: string, costUsd: number, now = Date.now()): void {
  roll(now);
  const cap = paidFallbackCapUsd();
  const first = spentUsd === 0;
  spentUsd += Math.max(Number.isFinite(costUsd) ? costUsd : 0, MIN_CHARGE_USD);
  if (first) pageOperator('degraded', `paid-fallback ${day}: the free pool did not answer, so ${provider} was used on our key. Daily limit $${cap}.`);
  if (spentUsd >= cap && !pagedSpent) {
    pagedSpent = true;
    pageOperator('degraded', `paid-fallback ${day}: the $${cap} daily limit is spent. Free-pool callers are back on free providers only until midnight UTC.`);
  }
}

export function paidFallbackSpentUsd(now = Date.now()): number { roll(now); return spentUsd; }

/** Test seam. */
export function resetPaidFallback(): void { day = ''; spentUsd = 0; pagedSpent = false; }
