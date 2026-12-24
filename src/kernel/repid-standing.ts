/**
 * kernel/repid-standing.ts — what an agent's earned RepID lets it do unattended.
 *
 * TWO READS, NO NUMBERS OF ITS OWN. The score is `repid_agents.current_repid` for the exact agent id;
 * what a score permits is the matching row of `repid_permissions` (tier name and
 * `permissions.max_autonomous_spend_usdc`). Changing a tier's allowance is a data change there, not a
 * code change here, so the kernel cannot drift from the table people read.
 *
 * THE STORED TIER COUNTS TOO. A database trigger also asks for distinct counterparties before
 * AUTONOMOUS or VETERAN, so a high score can sit in a lower tier (README, "Tier scale"). The score's
 * tier and the stored `tier` are both looked up and the LOWER one decides: a score inflated against one
 * counterparty buys nothing here.
 *
 * IT CAN ONLY TIGHTEN. The owner's signed policy still has to allow the call on its own; this adds
 * checks beside it and never replaces or raises a limit (decide.ts, step 6.6).
 *
 * FAILS CLOSED. A read that errors or times out, an agent with no row, a score that is not a number, a
 * score that falls in no tier or in two, an allowance that is not a clean USDC amount: all of them are
 * `not_checked`, which blocks. None of them is read as "zero" or as "fine".
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { NETWORKS } from '../config/network';
import type { KernelRequest, RepidLookup, RepidState } from './types';

/** The tier whose every consequential action goes to a person (repid_permissions, PROBATIONARY row). */
const UNATTENDED_NOTHING = 'PROBATIONARY';
const USDC_UNITS = 1_000_000;
const READ_TIMEOUT_MS = 4_000;

/** The allowance is in USDC, so it can only be compared with an amount that is known to be USDC. */
export function isUsdc(asset: string | null, chainId: number | null): boolean {
  if (typeof asset !== 'string') return false;
  const a = asset.trim().toLowerCase();
  if (a === 'usdc') return true;
  return Object.values(NETWORKS).some((n) => n.contracts.usdc.toLowerCase() === a && n.chainId === chainId);
}

/** 0.5 → "500000". Null for anything that is not a non-negative amount with at most six decimals. */
export function usdcToRaw(usdc: unknown): string | null {
  if (typeof usdc !== 'number' || !Number.isFinite(usdc) || usdc < 0) return null;
  const raw = Math.round(usdc * USDC_UNITS);
  return Number.isSafeInteger(raw) && Math.abs(raw - usdc * USDC_UNITS) < 1e-3 ? String(raw) : null;
}

const notChecked = (detail: string): RepidState => ({ state: 'not_checked', detail });

/** PURE. The standing a score and a stored tier have under the permissions table: the lower of the two. */
export function standingOf(score: unknown, storedTier: unknown, tiers: unknown, request: Pick<KernelRequest, 'asset' | 'chain_id'>): RepidState {
  if (typeof score !== 'number' || !Number.isFinite(score) || score < 0) return notChecked('the agent has no readable RepID score');
  if (!Array.isArray(tiers)) return notChecked('the RepID tier table could not be read');
  const byScore = tiers.filter((t) => t && typeof t.min_repid === 'number' && typeof t.max_repid === 'number' && score >= t.min_repid && score <= t.max_repid);
  if (byScore.length !== 1 || typeof byScore[0].tier_name !== 'string') return notChecked('the RepID score does not fall in exactly one tier');
  const byName = tiers.filter((t) => t && typeof t.min_repid === 'number' && typeof storedTier === 'string' && t.tier_name === storedTier);
  if (byName.length !== 1) return notChecked('the agent has no readable RepID tier');
  const tier = byName[0].min_repid < byScore[0].min_repid ? byName[0] : byScore[0];
  const cap = usdcToRaw(tier.permissions?.max_autonomous_spend_usdc);
  if (cap === null) return notChecked('the RepID tier has no readable spend allowance');
  return {
    state: 'ok',
    score,
    tier: tier.tier_name,
    may_act: tier.tier_name !== UNATTENDED_NOTHING,
    max_spend_raw: isUsdc(request.asset, request.chain_id) ? cap : null,
  };
}

/** Wired by routes/kernel.ts only under KERNEL_REPID_ENABLED. The gate turns a throw into not_checked. */
export function makeRepidLookup(client: SupabaseClient): RepidLookup {
  return async (request) => {
    const [agent, tiers] = await Promise.all([
      client.from('repid_agents').select('current_repid, tier').eq('id', request.agent.agent_id).limit(2).abortSignal(AbortSignal.timeout(READ_TIMEOUT_MS)),
      client.from('repid_permissions').select('tier_name, min_repid, max_repid, permissions').abortSignal(AbortSignal.timeout(READ_TIMEOUT_MS)),
    ]);
    if (agent.error || tiers.error) return notChecked('the RepID score or tier table could not be read');
    if (!Array.isArray(agent.data) || agent.data.length !== 1) return notChecked('no single RepID record for this agent');
    return standingOf(agent.data[0]!.current_repid, agent.data[0]!.tier, tiers.data, request);
  };
}
