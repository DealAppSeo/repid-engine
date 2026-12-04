/**
 * Paid fallback: a small daily allowance of our own low-cost provider keys for callers who are
 * otherwise held to the free pool (visitors with no key, and agent keys). Sean, 2026-12-03:
 * "limited low cost keys ... with a daily limit, for now let's say $5, so we can stop
 * bottlenecks", one allowance shared by visitors and agents.
 *
 * OFF unless LLM_PAID_FALLBACK_DAILY_USD is a number above 0.
 *
 * How a request gets to a paid provider: the route always starts a free-pool caller on the free
 * providers only. When those gave no answer and paidFallbackOpen() says there is allowance left,
 * the paid tail is let back into the chain. Nothing is charged for that. The charge is
 * reservePaidFallback(), called once per request at the moment the router has actually picked a
 * provider on our key and the call is about to be made: a request the tail could not serve
 * (nothing healthy, capped, pinned elsewhere) therefore never costs anything. It takes a fixed
 * hold in the same synchronous step that checks the limit, so requests arriving together cannot
 * each pass the check and overspend. The hold is never given back: a
 * paid call that fails can still be billed to us, so it must still close the limit. After a paid
 * answer, recordPaidFallback() adds only the cost above the hold.
 *
 * The operator is paged on the first hold of a UTC day and when the allowance is spent.
 *
 * ponytail: the count lives in this process. A restart or deploy forgets it, so a day with N
 * restarts can spend up to N allowances, and two instances each get their own. Read the day's
 * total from llm_call_log instead if either starts to matter.
 */
import { pageOperator } from '../services/operator-pager';

/** Held for one request when the paid tail opens for it. Also the least any such request counts as. */
export const RESERVE_USD = 0.02;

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

function add(usd: number, cap: number): void {
  spentUsd += usd;
  if (spentUsd >= cap && !pagedSpent) {
    pagedSpent = true;
    pageOperator('degraded', `paid-fallback ${day}: the $${cap} daily limit is spent. Free-pool callers are back on free providers only until midnight UTC.`);
  }
}

/** Is there allowance left today? Charges nothing. */
export function paidFallbackOpen(now = Date.now()): boolean {
  roll(now);
  const cap = paidFallbackCapUsd();
  return cap > 0 && spentUsd < cap;
}

/** Take one request's hold from today's allowance. False: switched off, or spent. Never throws. */
export function reservePaidFallback(now = Date.now()): boolean {
  roll(now);
  const cap = paidFallbackCapUsd();
  if (cap <= 0 || spentUsd >= cap) return false;
  if (spentUsd === 0) pageOperator('degraded', `paid-fallback ${day}: the free pool did not answer, so a request was let through to providers on our keys. Daily limit $${cap}.`);
  add(RESERVE_USD, cap);
  return true;
}

/** After a paid answer for a request that holds a reservation: add what it cost above the hold. */
export function recordPaidFallback(costUsd: number, now = Date.now()): void {
  roll(now);
  const cap = paidFallbackCapUsd();
  if (cap > 0) add(Math.max(0, (Number.isFinite(costUsd) ? costUsd : 0) - RESERVE_USD), cap);
}

export function paidFallbackSpentUsd(now = Date.now()): number { roll(now); return spentUsd; }

/** Test seam. */
export function resetPaidFallback(): void { day = ''; spentUsd = 0; pagedSpent = false; }
