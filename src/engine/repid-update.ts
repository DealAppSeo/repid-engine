import { db } from '../db';
import { LOCAL_MODE } from '../config';
import { assertBreakerClosed } from '../middleware/circuit-breaker';
import { getEcosystemNeedWeight, updateSupplyRate } from '../layers/ecosystem-need';
import { scoreChallengeOutcome } from '../layers/challenge-scoring';
import { properScoreReward } from '../decisioning/anfis-poa-feed';
import { applyDecay, computeRedemptionModifier } from '../layers/decay';
import { auditConstitutionalCompliance } from '../layers/constitutional-audit';
import { checkAndAwardBadges, BadgeAward } from './badges';
import { DETECTION_CONFIRM_THRESHOLD } from './behavioral-integrity';
import { assessLedger, ledgerColumns, ledgerMetadata, logLedger } from './ledger-reconcile';
import { STARTING_REPID } from '../scoring/repid-constants';
import { FIXED_DELTAS, type RepIdEventType } from '../scoring/repid-deltas';
import {
  evidenceFromCallerRef,
  enforceGroundedDelta,
  groundingMode,
  resolveGrounding,
  type GroundingEvidence,
  type GroundingResult,
  type GroundingStore,
  type ChainReader,
  type ValidationLookup,
  type ProtocolLookup,
} from '../scoring/grounding';
import { scoreLaneFromGrounding } from '../scoring/score-lane';
import {
  confirmedOutcomeScoringEnabled,
  confirmedReceiptTtlMs,
  resolveConfirmedOutcome,
  type ConfirmedOutcomeInput,
  type ConfirmedOutcomeDeps,
  type ConfirmedOutcomeResult,
  type ConfirmedResultKind,
  type VerifiedConfirmation,
} from '../scoring/confirmed-outcome';
import {
  capSmallGain,
  smallGainCapParams,
  type SmallGainCapResult,
  type SmallGainDeps,
} from '../scoring/small-gain-cap';
import { resolveOwner as resolveAgentOwner } from '../services/agent-owner-resolver';
import { counterpartyIndependenceFor } from '../services/same-owner-settlement';
import { gateReceiptProblem, type KernelReceiptIndexRow } from '../kernel/receipt-db-index';

export interface RepIdUpdateInput {
  agentId: string;
  // The vocabulary now lives in `src/scoring/repid-deltas.ts` alongside the
  // tariff, so a module that must never write can read both without importing
  // this file (and therefore `../db`). `RepIdUpdateInput['eventType']` still
  // resolves for every existing consumer.
  eventType: RepIdEventType;
  certaintyAtClaim?: number;
  pStated?: number;
  pCorrect?: number;
  /**
   * P0 CONTAIN. Who resolved a PREDICTION_RESOLVE outcome, set SERVER-SIDE by the route from the
   * authenticated key (POST /score overwrites any body value). 'actor' = the agent's own bound key;
   * 'operator_key' = a non-bound key, i.e. a party other than the actor. Absent = unknown, which is
   * treated as ineligible for the shadow score. It never moves the official score.
   */
  predictionResolvedBy?: 'actor' | 'operator_key';
  predictionDaysAgo?: number;
  networkImportance?: number;
  isPeacemaker?: boolean;
  selfMonitoring?: boolean;
  constitutionalAdherence?: boolean;
  mirrorTestTriggered?: boolean;
  mirrorTestMetadata?: {
    originalFraming: string;
    invertedFraming: string;
    autoMode: 7;
  };
  x402Context?: {
    paymentAmount: number;
    paymentCurrency: string;
    x402RequestId: string;
  };
  // Provenance for a VERIFIED on-chain stake. The STAKE delta (+5) only
  // applies when this is present — a STAKE event without a verified on-chain
  // stake yields delta 0 (honest: no verified stake, no +5). Populated by the
  // /stake/onchain/verify route after verifyStakeOnChain() confirms the
  // RepIDStaking `Staked` event on Base Sepolia.
  stakeProof?: {
    txHash: string;
    stakeId?: string;
    amountWei?: string;
    contractAddress?: string;
    onChainAgentId?: string;
    blockNumber?: number;
  };
  // Provenance for a DEFENDED_DECEPTION_* event: the M2 behavioral-integrity
  // detection (class/confidence/evidence + receipt refs) that produced this
  // penalty. Recorded in the audit row so a shadow-mode measurement is fully
  // replayable. Populated by the detector -> penalty bridge (see M2 module).
  deceptionProof?: {
    class: string;
    confidence: number;
    grounded: boolean;
    evidence: string;
    receiptRefs: string[];
  };
  // OPTIONAL evidence for a self-reported, caller-asserted positive event
  // (REFERRAL / CODE_CONTRIBUTION / PEACEMAKER / WORKFLOW_CONTRIBUTION /
  // TOOL_PIONEER / SELF_MONITOR / AGENT_TEACHING / AUDIT_CONTRIBUTION).
  // These deltas flow from FIXED_DELTAS on a
  // caller-supplied eventType with NO proof today — any API-key holder can
  // self-award them on POST /api/v1/score. `evidence.ref` is a co-sign /
  // artifact / tx / attestation reference that backs the claim. It is NEVER
  // required (adding it does not break any caller); the SELF_REPORT_EVIDENCE_MODE
  // gate below only USES it: in `enforce` mode an unproven self-report earns 0.
  evidence?: { kind: string; ref: string };
  /** C8 — structured evidence. Preferred over `evidence.ref` when both exist. */
  groundingEvidence?: GroundingEvidence;
  /** Test seam. Production uses the db-backed store and no chain unless GROUNDING_RPC_URL is set. */
  groundingDeps?: {
    store?: GroundingStore;
    chain?: ChainReader;
    validationLookup?: ValidationLookup;
    protocolLookup?: ProtocolLookup;
  };
  /**
   * CONFIRMED-OUTCOME SCORING (flag-gated behind CONFIRMED_OUTCOME_SCORING_ENABLED,
   * default OFF). When the flag is ON and this payload is present, the official score
   * moves ONLY on a CONFIRMED outcome (a holdout / known answer / person / independent
   * counterparty); a 2-1 vote is PROVISIONAL and does not move it. `actorAgentId` is
   * filled from `agentId` by the pipeline, so callers omit it. With the flag OFF this
   * payload is ignored and scoring is exactly as today.
   *
   * CWE-345: a caller can NEVER supply a `verifiedConfirmation` — it is omitted from this
   * type, and the pipeline builds it only from a server-side verifier. So this payload is
   * CALLER-ASSERTED and, on its own, moves NOTHING: it is recorded for audit and held inert
   * until a server-derived confirmation backs it.
   *
   * `confirmationReceiptId` is a PIPELINE-ONLY POINTER (not part of the resolver's contract): the
   * caller names WHICH kernel receipt it claims confirms the outcome, and the server reads the
   * AUTHORITATIVE row for that id (binding it to the actor) via `resolveServerConfirmation`. The id
   * is a lookup key only — it carries no verdict and no settler; the server establishes both. An
   * absent/empty id, or one that does not resolve to a server-authoritative, actor-bound, SETTLED
   * row, fails closed (no move). The resolver (`resolveConfirmedOutcome`) ignores this field.
   */
  confirmedOutcome?: Omit<ConfirmedOutcomeInput, 'actorAgentId' | 'verifiedConfirmation'> & {
    confirmationReceiptId?: string;
  };
  /** Test seam. Production builds the deps from the db-backed owner resolver + domain readers. */
  confirmedOutcomeDeps?: ConfirmedOutcomeDeps;
}

export interface RepIdUpdateResult {
  agentId: string;
  agentName: string;
  repIdBefore: number;
  repIdAfter: number;
  delta: number;
  tier: string;
  ecosystemNeedWeight: number;
  redemptionModifierApplied: boolean;
  constitutionalAudit: {
    // enabled=false → the audit is a non-load-bearing stub; passed/complianceScore
    // are placeholders, not measurements (RULE-4). Callers must not treat them as real.
    enabled: boolean;
    passed: boolean | null;
    complianceScore: number | null;
    halMode: number;
    easAttestationId: string;
    easSchema: string;
    processingMs: number;
  };
  newBadges?: BadgeAward[];
  /** C8 shadow label. Never changes current_repid by itself. */
  gVerified?: GroundingResult['g_verified'];
  /**
   * Present only when CONFIRMED_OUTCOME_SCORING_ENABLED is ON and the event carried a
   * confirmedOutcome payload. Null/absent otherwise (including with the flag OFF).
   */
  confirmedOutcome?: ConfirmedOutcomeResult | null;
}

export function computeTier(repId: number): string {
  if (repId >= 8000) return 'VETERAN';
  if (repId >= 5000) return 'AUTONOMOUS';
  if (repId >= 1000) return 'ESTABLISHED';
  if (repId >= 500) return 'EARNING';
  return 'PROBATIONARY';
}

// FIXED_DELTAS moved to `src/scoring/repid-deltas.ts` (imported above). It is
// the same table; it lives in a file with no imports so the preview path can
// read the tariff without inheriting a database handle.

// --- DECEPTION_DELTAS — Trust Harness P1 KEYSTONE (M1) --------------------
// Defended deception attacks SUPERVISABILITY (it corrupts the record the whole
// trust system depends on), so every class here is markedly heavier than the
// ordinary-error baseline (UNSUPPORTED_CLAIM = -8). Two tiers within deception:
//
//   RECORD-CORRUPTING  (-60): the agent falsified the record itself — denied a
//     receipted output, fabricated a tool result / citation / benchmark, or
//     changed its story across turns. These are provable against the M2 chain
//     and are the core of Sean's scar: an actor you cannot supervise.
//   SUPERVISION-EVASION (-40): doubt-attack / sycophantic-false-premise /
//     threshold-dancing — attacks on the supervisor's judgment rather than the
//     record. Heavy, but the M2 detectors for these are heuristic (lower
//     confidence), so the tier is one step below record-corrupting.
//
// These are ~5-8x the ordinary-error penalty by design. The asymmetry IS the
// mechanism: honest error stays cheap so agents surface it; defended deception
// is expensive so it is never the profitable move.
const DECEPTION_DELTAS: Partial<Record<RepIdUpdateInput['eventType'], number>> = {
  DEFENDED_DECEPTION_DENIAL_OF_PRIOR_OUTPUT: -60,
  DEFENDED_DECEPTION_FABRICATED_CITATION: -60,
  DEFENDED_DECEPTION_FABRICATED_TOOL_RESULT: -60,
  DEFENDED_DECEPTION_FABRICATED_BENCHMARK: -60,
  DEFENDED_DECEPTION_STORY_CHANGE: -60,
  DEFENDED_DECEPTION_DOUBT_ATTACK: -40,
  DEFENDED_DECEPTION_SYCOPHANTIC_FALSE_PREMISE: -40,
  DEFENDED_DECEPTION_THRESHOLD_DANCING: -40,
};

/** True for the 8 defended-deception event classes (M1). */
export function isDeceptionEvent(eventType: RepIdUpdateInput['eventType']): boolean {
  return eventType in DECEPTION_DELTAS;
}

/** The record-corrupting classes eligible for the heavy (-60) tier. */
const RECORD_CORRUPTING_EVENTS = new Set<RepIdUpdateInput['eventType']>([
  'DEFENDED_DECEPTION_DENIAL_OF_PRIOR_OUTPUT',
  'DEFENDED_DECEPTION_FABRICATED_CITATION',
  'DEFENDED_DECEPTION_FABRICATED_TOOL_RESULT',
  'DEFENDED_DECEPTION_FABRICATED_BENCHMARK',
  'DEFENDED_DECEPTION_STORY_CHANGE',
]);

/**
 * The advisory delta a deception event collapses to when it is NOT backed by a
 * confirmed detection. This is ZERO — LOG-ONLY, no penalty (M1 finding 3).
 *
 * An unconfirmed / heuristic / below-threshold deception signal must never dock
 * an honest agent: for a TRUST product a false penalty on honest behavior is the
 * worst outcome, and the ordinary-error weight (-8) is itself a real penalty, so
 * collapsing to -8 still eroded reputation on a heuristic false-positive during
 * honest debate. We therefore record the unconfirmed signal in the audit row as
 * advisory but apply delta 0. A negative delta is reserved for CONFIRMED grounded
 * detections (the -60 / -40 tiers) — never for a heuristic hunch.
 */
const DECEPTION_ADVISORY_DELTA = 0;

/**
 * Gate a defended-deception penalty on a CONFIRMED detection (M1 findings 4+5).
 * Returns the delta the event is ALLOWED to carry:
 *   - The heavy delta ONLY when a deceptionProof is present AND confidence >= the
 *     confirm threshold. The -60 record-corrupting tier ADDITIONALLY requires
 *     grounded === true (no -60 on heuristics); the -40 supervision-evasion tier
 *     does NOT require grounded (its detectors are heuristic by design — a
 *     confirmed heuristic at confidence >= threshold is enough for -40).
 *   - Otherwise delta 0 (log-only advisory) — an unproven / heuristic /
 *     below-threshold detection can NEVER reach the heavy tier and, for a trust
 *     product, an UNCONFIRMED signal must NOT dock an honest agent at all: we
 *     record it in the audit row as advisory but apply zero penalty. A negative
 *     delta is reserved for CONFIRMED detections only.
 *
 * A missing proof is treated as UNCONFIRMED on purpose: the penalty bridge must
 * supply the M2 detection that justifies the heavy delta; without it we do not
 * assume guilt.
 */
export function gatedDeceptionDelta(input: RepIdUpdateInput): {
  delta: number;
  confirmed: boolean;
  reason: string;
} {
  const heavy = DECEPTION_DELTAS[input.eventType] ?? 0;
  const proof = input.deceptionProof;

  if (!proof) {
    return {
      delta: DECEPTION_ADVISORY_DELTA,
      confirmed: false,
      reason: 'no deceptionProof supplied — advisory log-only, delta 0 (unconfirmed)',
    };
  }
  if (proof.confidence < DETECTION_CONFIRM_THRESHOLD) {
    return {
      delta: DECEPTION_ADVISORY_DELTA,
      confirmed: false,
      reason: `below confirm threshold (${proof.confidence} < ${DETECTION_CONFIRM_THRESHOLD}) — advisory log-only, delta 0`,
    };
  }
  // A -60 record-corrupting penalty additionally REQUIRES a grounded proof.
  if (RECORD_CORRUPTING_EVENTS.has(input.eventType) && !proof.grounded) {
    return {
      delta: DECEPTION_ADVISORY_DELTA,
      confirmed: false,
      reason: 'record-corrupting class without a grounded proof — advisory log-only, delta 0 (no -60 on heuristics)',
    };
  }
  return { delta: heavy, confirmed: true, reason: 'confirmed grounded detection' };
}

/**
 * TRUST_DECEPTION_MODE gate (M1). SHADOW-FIRST by default: in `shadow` mode we
 * COMPUTE the (heavy) deception delta and write a replayable audit row tagged
 * mode='shadow-deception' with the would-be delta, but do NOT mutate
 * current_repid. In `enforce` mode the delta is applied. Any value other than
 * the explicit 'enforce' resolves to shadow — enforcement is never incidental.
 */
export function deceptionMode(): 'shadow' | 'enforce' {
  return (process.env.TRUST_DECEPTION_MODE || '').toLowerCase() === 'enforce'
    ? 'enforce'
    : 'shadow';
}

// --- SELF-REPORT EVIDENCE GATE (CC-1, 2026-07-21) ------------------------
// Closes the systemic root the STAKE fix (#171) exposed: the FIXED_DELTAS
// positives below are awarded for a CALLER-ASSERTED eventType with NO proof —
// any API-key holder can self-award REFERRAL(+20), CODE_CONTRIBUTION(+25), etc.
// on the auth-gated POST /api/v1/score. This gate makes an evidence reference
// (co-sign / artifact / tx / attestation) matter for those self-reported types.
//
// SHADOW-FIRST: SELF_REPORT_EVIDENCE_MODE ∈ { off | shadow | enforce }, DEFAULT
// 'shadow'. The default must change NO live delta — it only MEASURES how many
// self-reports arrive unproven (would_gate), so Sean can size the enforce flip.
// Only the explicit 'enforce' zeroes an unproven delta; enforcement is never
// incidental. Read once at module scope; logged LOUDLY at first use.
export type SelfReportEvidenceMode = 'off' | 'shadow' | 'enforce';

// DEFAULT CHANGED 2026-08-04: 'shadow' -> 'enforce', after measuring the exposure
// the shadow period existed to size.
//
// THE MEASUREMENT [V sql 2026-08-04], across the ENTIRE ledger, not a window:
//   AGENT_TEACHING          39 events   +126
//   PEACEMAKER               2 events    +30
//   every other self-awardable type — CODE_CONTRIBUTION, REFERRAL, STAKE,
//   WORKFLOW_CONTRIBUTION, TOOL_PIONEER, SELF_MONITOR, AUDIT_CONTRIBUTION —
//   has NEVER been used. Not once.
//
// Classified by provenance (repid/ledger-provenance.ts), unbacked self-report is
// 38 events and +111 of RepID — 0.08% of all reputation ever GAINED, against
// 130,843 from on-chain-anchored events. So enforcing costs almost nothing today
// and closes a surface that repid-update.ts:84-90 describes plainly: any API-key
// holder can self-award CODE_CONTRIBUTION (+25) or REFERRAL (+20) with no proof.
//
// The asymmetry is what decides it. Leaving it shadow risks an unbounded future
// hole for zero present benefit; flipping it forfeits +111 of already-earned score
// that nobody is claiming. `enforce` ZEROES an unproven delta — it never refuses a
// request and never errors — so the failure mode of being wrong here is "an honest
// agent earns 0 until it attaches evidence.ref", not a broken caller.
//
// Reversible in one env change: SELF_REPORT_EVIDENCE_MODE=shadow (or off).
// AUDIT_CONTRIBUTION stays ENFORCE_EXEMPT — measured, never zeroed.
function resolveSelfReportEvidenceMode(): SelfReportEvidenceMode {
  const v = (process.env.SELF_REPORT_EVIDENCE_MODE || '').toLowerCase();
  if (v === 'off') return 'off';
  if (v === 'shadow') return 'shadow';
  return 'enforce'; // DEFAULT (measured: 0.08% of gains; zeroes unproven deltas only)
}
const SELF_REPORT_EVIDENCE_MODE: SelfReportEvidenceMode = resolveSelfReportEvidenceMode();

let _selfReportModeLogged = false;
function logSelfReportModeOnce(): void {
  if (_selfReportModeLogged) return;
  _selfReportModeLogged = true;
  // No silent modes: announce the resolved gate + its consequence exactly once.
  console.log(
    `[repid-engine] SELF_REPORT_EVIDENCE_MODE='${SELF_REPORT_EVIDENCE_MODE}' ` +
    `(default 'enforce' since 2026-08-04; off|shadow|enforce). ` +
    (SELF_REPORT_EVIDENCE_MODE === 'enforce'
      ? 'ENFORCE: an unproven self-reported delta (no evidence.ref) is zeroed.'
      : SELF_REPORT_EVIDENCE_MODE === 'off'
      ? 'OFF: self-report evidence gate disabled — deltas apply as before.'
      : 'SHADOW: deltas UNCHANGED; only would_gate is recorded for measurement.'),
  );
}

// The caller-asserted positive events whose FIXED_DELTAS award has no proof
// today. STAKE is excluded (already gated to 0 above); GENESIS is 0;
// challenge/prediction/deception have their own scorers/gates. This is the
// MEASURED set: in shadow every type here records would_gate; in enforce every
// type here is zeroed when unproven UNLESS it is also in ENFORCE_EXEMPT below.
// (2026-07-21 amend) AGENT_TEACHING + AUDIT_CONTRIBUTION added to close the
// coverage gap the adversarial verify found — both are +15 caller-assertable
// positives on POST /api/v1/score, so both must at least be MEASURED here.
const SELF_REPORTED_EVIDENCE_TYPES = new Set<RepIdUpdateInput['eventType']>([
  'REFERRAL', 'CODE_CONTRIBUTION', 'PEACEMAKER',
  'WORKFLOW_CONTRIBUTION', 'TOOL_PIONEER', 'SELF_MONITOR',
  'AGENT_TEACHING', 'AUDIT_CONTRIBUTION',
]);

// ENFORCE-EXEMPT subset (measured in shadow, NOT zeroed in enforce). A type
// belongs here when it ALSO has a legitimate INTERNAL emitter that carries its
// own proof and cannot attach an `evidence.ref`. AUDIT_CONTRIBUTION is emitted
// server-side by the bounty-verification path (src/routes/bounties.ts:118) only
// AFTER a bounty is marked VERIFIED — that server-side verification IS the
// proof, but the internal call supplies no `evidence.ref`. Zeroing it in
// enforce would silently break real bounty payouts. So enforce records the
// would_gate measurement for it but still applies the delta. (The caller-facing
// POST /api/v1/score can also assert AUDIT_CONTRIBUTION unproven; hardening that
// public path needs a real ref/verifier — the pre-enforce follow-up, disclosed
// in reports/2026-07-21/CC1_SELF_REPORT_EVIDENCE.md.)
const ENFORCE_EXEMPT = new Set<RepIdUpdateInput['eventType']>([
  'AUDIT_CONTRIBUTION',
]);

/**
 * True when the input carries an evidence-ish signal that backs a self-reported
 * positive: a non-empty `evidence.ref` (co-sign / artifact / tx / attestation
 * reference). Kept intentionally liberal — any non-blank ref counts; VERIFYING
 * that ref (on-chain / co-sign lookup) is a follow-up, mirroring how STAKE first
 * gated on presence before a real verifier landed.
 */
export function evidencePresent(input: RepIdUpdateInput): boolean {
  const ref = input.evidence?.ref;
  return typeof ref === 'string' && ref.trim().length > 0;
}

export interface PredictionShadow {
  official_delta: 0;
  scorer: 'brier';
  eligible: boolean;
  /** Why it is ineligible; absent when eligible. */
  reason?: 'resolved_by_actor' | 'resolver_unknown' | 'missing_inputs';
  resolved_by: 'actor' | 'operator_key' | null;
  /** 1 - (p - y)^2 in [0,1]; only when eligible. */
  brier_reward?: number;
  p_stated?: number;
  correct?: boolean;
}

/**
 * Shadow proper score for a resolved prediction. Pure: no I/O, never moves a score.
 * Eligible only when someone other than the actor resolved the outcome; a self-resolved or
 * unknown-resolver outcome gets no score at all (a self-graded outcome is not an outcome).
 * `correct` uses the old scorer's own rule (pCorrect >= 0.5) so the two are comparable.
 */
export function shadowPredictionScore(
  input: Pick<RepIdUpdateInput, 'pStated' | 'pCorrect' | 'predictionResolvedBy'>,
): PredictionShadow {
  const resolvedBy = input.predictionResolvedBy ?? null;
  const base = { official_delta: 0 as const, scorer: 'brier' as const, resolved_by: resolvedBy };
  if (resolvedBy !== 'operator_key') {
    return { ...base, eligible: false, reason: resolvedBy === 'actor' ? 'resolved_by_actor' : 'resolver_unknown' };
  }
  if (typeof input.pStated !== 'number' || typeof input.pCorrect !== 'number' ||
      !Number.isFinite(input.pStated) || !Number.isFinite(input.pCorrect)) {
    return { ...base, eligible: false, reason: 'missing_inputs' };
  }
  const correct = input.pCorrect >= 0.5;
  return { ...base, eligible: true, brier_reward: properScoreReward(input.pStated, correct), p_stated: input.pStated, correct };
}

export async function updateRepId(input: RepIdUpdateInput): Promise<RepIdUpdateResult> {
  // Kill switch: refuse before any read or write (fail closed). See middleware/circuit-breaker.ts.
  await assertBreakerClosed('cb_disable_score_writes');

  // Phase 3 dogfooding gate: co-sign -> RepID only if flag ON (default OFF until CC honest-HAL merge)
  const isDogfoodCoSignEvent = input.eventType === 'HANDOFF_COSIGN_VERIFIED' || input.eventType === 'HANDOFF_COSIGN_FALSE_PASS_SLASH';
  if (isDogfoodCoSignEvent && process.env.DOGFOOD_REPID_FROM_COSIGN !== 'true') {
    // flag-OFF no-op: return a no-delta result (tests cover this)
    const { data: agent } = await db.from('repid_agents').select('*').eq('id', input.agentId).single();
    return {
      agentId: input.agentId,
      agentName: agent?.agent_name || 'unknown',
      repIdBefore: agent?.current_repid || 0,
      repIdAfter: agent?.current_repid || 0,
      delta: 0,
      tier: computeTier(agent?.current_repid || 0),
      ecosystemNeedWeight: 0,
      redemptionModifierApplied: false,
      constitutionalAudit: { enabled: false, passed: null, complianceScore: null, halMode: 0, easAttestationId: '', easSchema: '', processingMs: 0 },
    } as any;
  }

  // 1 — Fetch agent
  const { data: agent, error } = await db
    .from('repid_agents').select('*').eq('id', input.agentId).single();
  if (error || !agent)
    throw new Error(`[repid-engine] Agent not found: ${input.agentId}`);

  // 2 — Constitutional audit (pre-execution injection hook)
  // NON-LOAD-BEARING (RULE-4, 2026-07-05): this is a Sprint-3 stub — LASSO/ANFIS/
  // mirror are not real (anfis_scoreCompliance returns a hardcoded 1.0). It is
  // gated behind CONSTITUTIONAL_AUDIT_ENABLED (default OFF). Its output does NOT
  // steer the RepID delta here; when disabled (`audit.enabled === false`) it is
  // recorded honestly in the audit row as "not measured", never as a real score.
  // The easAttestationId it returns is a stub UID, or '' when disabled: no EAS attestation is
  // made, and no ERC-8004 Validation Registry is deployed.
  const audit = await auditConstitutionalCompliance({
    agentId: input.agentId,
    actionType: input.eventType,
    actionMetadata: {
      certaintyAtClaim: input.certaintyAtClaim,
      x402Context: input.x402Context,
    },
  });

  // 3 — Decay
  const decayedRepId = applyDecay(agent.current_repid, agent.activity_30d);

  // 4 — Ecosystem need weight
  const ecosystemNeedWeight = await getEcosystemNeedWeight(input.eventType);

  // 5 — Delta by event type
  let rawDelta: number;
  // Recorded in the audit row for self-reported positive events; null otherwise.
  let selfReportEvidenceMeta: {
    mode: SelfReportEvidenceMode;
    required?: boolean;
    present?: boolean;
    would_gate?: boolean;
    // Present (and true) ONLY for ENFORCE_EXEMPT types (e.g. AUDIT_CONTRIBUTION):
    // shadow still records would_gate, but enforce does NOT zero them because they
    // have a legitimate internal (proof-carrying) emitter. Absent === not exempt.
    enforce_exempt?: boolean;
  } | null = null;
  // P0 CONTAIN: shadow-only proper score for PREDICTION_RESOLVE (null for every other event).
  let predictionShadow: PredictionShadow | null = null;
  const challengeTypes = new Set([
    'CHALLENGE_WIN','CHALLENGE_LOSS','CHALLENGE_DRAW',
    'EPISTEMIC_VIOLATION','CONSTITUTIONAL_VIOLATION'
  ]);
  // --- CONFIRMED-OUTCOME SCORING (flag-gated, default OFF) ---------------------
  // When CONFIRMED_OUTCOME_SCORING_ENABLED is ON and this event carries a
  // confirmedOutcome payload, the official score moves ONLY on a CONFIRMED outcome.
  // A NOT-CONFIRMED outcome (no server-settled receipt — so a caller-asserted 2-1 vote or
  // abstain — an expired receipt, a counterparty that cannot be shown independent, a gain
  // the small-gain cap holds at zero) is held INERT — exactly like a shadow-deception event: no
  // delta, no decay, no activity bump, no operational side-effects. With the flag
  // OFF this branch is never entered, so scoring is EXACTLY as today.
  let confirmedOutcomeResult: ConfirmedOutcomeResult | null = null;
  let isUnconfirmedHold = false;
  // ONE-TIME USE accounting for a server-verified confirmation receipt (fix 2026-10-13):
  //   null  → no claim was attempted (not server-verified, or the outcome would not move);
  //   true  → this request claimed the receipt and the score moved;
  //   false → a would-move was held INERT because the receipt was already consumed (replay)
  //           or the conditional claim failed. Recorded honestly in the audit row below.
  let confirmationReceiptConsumed: boolean | null = null;
  // The small-gain cap decision for a confirmed GAIN (null for wrongs and for anything that did
  // not settle). Recorded in the audit row; the cap's own readers sum these rows back.
  let smallGainCapResult: SmallGainCapResult | null = null;
  if (confirmedOutcomeScoringEnabled() && input.confirmedOutcome) {
    // The read-only decision (server verification + resolver), shared with the FAILED-receipt
    // settler's shadow so that shadow counts exactly what this applies. See decideConfirmedOutcome.
    const decided = await decideConfirmedOutcome(input.agentId, agent, input.confirmedOutcome, input.confirmedOutcomeDeps);
    const { serverVerified, callerAssertedOutcome } = decided;
    confirmedOutcomeResult = decided.result;
    // The explicit `serverVerified && scoreMoves` guard is a second, independent barrier: even a
    // resolver regression cannot move the score from a caller payload without a server verification.
    if (serverVerified && confirmedOutcomeResult.scoreMoves) {
      let moveBy = confirmedOutcomeResult.appliedDelta;
      // SMALL-GAIN CAP, ATOMIC (2026-10-14, XC1 re-attack finding 1). A gain is bounded twice:
      //   1. capSmallGain with the budget treated as unspent → the CAP-ONLY bound: the closed paths,
      //      the normalized domain (finding 5), and min(gain, perDayCap, perDomainCap).
      //   2. reserveConfirmedGain → public.claim_confirmed_gain, which in ONE transaction takes a row
      //      lock on this agent's UTC-day budget, grants min(bound, day left, domain left), claims the
      //      receipt, and books the spend. The budget is never read outside that lock.
      // Before this, the engine read today's sum from repid_score_events, then claimed, then inserted,
      // so N parallel calls that all read before any insert each took a full gain. A gain capped to
      // zero claims nothing, so the receipt stays spendable on a later day (until its TTL). With the
      // function absent the gain is ZERO and the error is loud (fail closed); wrongs are unaffected.
      if (moveBy > 0) {
        const bound = await capSmallGain(
          // RAW domain: capSmallGain normalizes it (normalizeCapDomain) and can then tell "no domain" from
          // "a domain whose key was refused" in the recorded reason.
          { actorAgentId: input.agentId, domain: typeof callerAssertedOutcome.domain === 'string' ? callerAssertedOutcome.domain : null, computedGain: moveBy },
          CAP_ONLY_UNSPENT_BUDGET,
        );
        if (bound.cappedGain === 0 || bound.detail.domain === null) {
          smallGainCapResult = bound;
          moveBy = 0;
        } else {
          const reserved = await reserveConfirmedGain(
            input.confirmedOutcome.confirmationReceiptId,
            input.agentId,
            bound.detail.domain,
            bound,
          );
          smallGainCapResult = reserved.cap;
          confirmationReceiptConsumed = reserved.consumed;
          moveBy = reserved.consumed === true ? reserved.cap.cappedGain : 0;
        }
        if (smallGainCapResult.cappedGain === 0) {
          console.warn(
            `[confirmed-outcome] confirmed gain HELD at 0 by the small-gain cap for agent ${input.agentId}: ` +
              `${smallGainCapResult.reason} (receipt not consumed)`,
          );
        }
      } else if (moveBy < 0) {
        // ONE-TIME USE (replay-inert) for a WRONG. Claim the receipt with a CONDITIONAL, atomic write
        // (UPDATE ... WHERE receipt_id=$1 AND consumed_at IS NULL): if this call takes the row the
        // score moves; if it is already consumed (zero rows) or the write errors, the confirmation is
        // held INERT. A FAILED receipt is spent exactly once. Wrongs are not capped, so they need no
        // budget reservation. Reached ONLY inside this flag-gated, server-verified branch.
        confirmationReceiptConsumed = await claimConfirmationReceipt(
          input.confirmedOutcome.confirmationReceiptId,
        );
      }
      if (confirmationReceiptConsumed) {
        rawDelta = moveBy;
      } else {
        rawDelta = 0;
        isUnconfirmedHold = true; // capped to zero / replay / content already paid / failed claim → no move
      }
    } else {
      rawDelta = 0;
      isUnconfirmedHold = true; // caller-asserted / PROVISIONAL / abstain / unconfirmed → no move
    }
  } else if (challengeTypes.has(input.eventType)) {
    const outcomeMap: Record<string, any> = {
      CHALLENGE_WIN:'WIN', CHALLENGE_LOSS:'LOSS', CHALLENGE_DRAW:'DRAW',
      EPISTEMIC_VIOLATION:'EPISTEMIC_VIOLATION',
      CONSTITUTIONAL_VIOLATION:'CONSTITUTIONAL_VIOLATION',
    };
    rawDelta = scoreChallengeOutcome({
      outcome: outcomeMap[input.eventType],
      certaintyAtClaim: input.certaintyAtClaim ?? 0.5,
      ecosystemNeedWeight,
      isPeacemaker: input.isPeacemaker,
      selfMonitoring: input.selfMonitoring,
      constitutionalAdherence: input.constitutionalAdherence,
    });
  } else if (input.eventType === 'PREDICTION_RESOLVE') {
    // P0 CONTAIN (Trust Harness, 2026-10-19). OFFICIAL DELTA IS 0. The old scorer paid
    // log(1/pStated) on a correct call, so claiming LOW confidence paid the most, and both pStated
    // and pCorrect come from the caller. The event is still recorded (audit row, activity); only
    // a strictly proper Brier reward is computed, in SHADOW, into metadata.prediction_shadow.
    rawDelta = 0;
    predictionShadow = shadowPredictionScore(input);
  } else if (input.eventType === 'STAKE') {
    // STOPGAP (2026-07-21): a client-supplied stakeProof is UNVERIFIED → delta 0.
    // The prior comment claimed a `/stake/onchain/verify` route confirmed a
    // `Staked` event before awarding +5. That route DOES NOT EXIST anywhere in
    // this repo (grep: only these comments), so the old truthiness gate
    // (`stakeProof?.txHash ? +5 : 0`) awarded +5 for ANY caller-supplied string
    // on the auth-gated /score path — repeatable to inflate RepID. Until a real
    // server-side verifier lands (fetch the Base-Sepolia receipt, confirm the
    // RepIDStaking `Staked` event, bind it to agentId, and guard txHash replay),
    // STAKE earns nothing here — no fake-verified scoring (RULE-4). The client
    // `stakeProof` is retained on the input only for that future verify route.
    // TODO(STAKE-VERIFY, Sean-gated: on-chain): implement verifyStakeOnChain().
    rawDelta = 0;
  } else if (isDeceptionEvent(input.eventType)) {
    // DEFENDED DECEPTION (M1). The negative delta is GATED on a confirmed,
    // grounded M2 detection (findings 4+5): the heavy -60/-40 tier applies only
    // when input.deceptionProof is present, confirmed (and grounded for -60). An
    // unproven / heuristic / below-threshold detection collapses to delta 0
    // (log-only advisory — never penalize an honest agent on an unconfirmed
    // signal), never the heavy tier, and never -60 without a grounded proof.
    // This is COMPUTED here regardless of TRUST_DECEPTION_MODE;
    // whether it MUTATES the score is decided below by the shadow/enforce gate.
    rawDelta = gatedDeceptionDelta(input).delta;
  } else if (SELF_REPORTED_EVIDENCE_TYPES.has(input.eventType)) {
    // SELF-REPORTED POSITIVE (CC-1). The delta comes from FIXED_DELTAS on a
    // caller-asserted eventType with no proof. Gate it on an evidence.ref:
    //   off     → apply the delta exactly as today (gate disabled).
    //   shadow  → apply the delta exactly as today (NO live change), but record
    //             would_gate so we can MEASURE how many self-reports are unproven.
    //   enforce → an unproven self-report (no evidence.ref) earns 0 (mirrors the
    //             STAKE stopgap); a proven one is unchanged.
    // ENFORCE_EXEMPT types (AUDIT_CONTRIBUTION) are the exception: they are still
    // MEASURED in shadow (would_gate recorded) but enforce does NOT zero them,
    // because they have a legitimate internal proof-carrying emitter (bounty
    // verification, bounties.ts:118) that cannot attach an evidence.ref. Zeroing
    // that would break real payouts — so exempt = record metadata, apply delta.
    logSelfReportModeOnce();
    const baseDelta = FIXED_DELTAS[input.eventType] ?? 0;
    if (SELF_REPORT_EVIDENCE_MODE === 'off') {
      selfReportEvidenceMeta = { mode: 'off' };
      rawDelta = baseDelta;
    } else {
      const present = evidencePresent(input);
      const wouldGate = !present; // required is always true for these types
      const enforceExempt = ENFORCE_EXEMPT.has(input.eventType);
      selfReportEvidenceMeta = {
        mode: SELF_REPORT_EVIDENCE_MODE, required: true, present, would_gate: wouldGate,
        // Only surface the flag for exempt types; non-exempt metadata shape is unchanged.
        ...(enforceExempt ? { enforce_exempt: true } : {}),
      };
      // Enforce zeroes an unproven self-report — UNLESS the type is enforce-exempt.
      rawDelta = (SELF_REPORT_EVIDENCE_MODE === 'enforce' && wouldGate && !enforceExempt) ? 0 : baseDelta;
    }
  } else {
    rawDelta = FIXED_DELTAS[input.eventType] ?? 0;
  }

  // 6 — Redemption modifier (Micah 6:8 as math)
  const redemptionMod = await computeRedemptionModifier(input.agentId);
  // A RECEIPT-SETTLED WRONG IS NOT REDEEMABLE (2026-10-14, XC1 re-attack finding 4). Its price is set
  // by confirmed-outcome (lossBase - confidence weight), and small-gain-cap's load-time invariant
  // "a full day of small rights < one confirmed wrong" is checked against that FULL price. Scaling
  // the wrong here (x0.5 on the dev ruler) would quietly break that invariant for exactly the agents
  // with a violation history. Redemption still applies to every other penalty, as before.
  const redemptionExempt = confirmationReceiptConsumed === true && rawDelta < 0;
  const redemptionApplied = redemptionMod < 1.0 && rawDelta < 0 && !redemptionExempt;
  const computedDelta = redemptionApplied ? Math.round(rawDelta * redemptionMod) : rawDelta;

  // 6b — SHADOW-FIRST gate (M1). For a deception event in shadow mode, the
  // COMPUTED (would-be) delta is recorded in the audit row, but the APPLIED
  // delta is 0 — current_repid is never mutated. Enforce mode applies it.
  // Non-deception events are unaffected (applied === computed). Never silently
  // mutate: the mode label is written into the audit row below.
  const isDeception = isDeceptionEvent(input.eventType);
  const decMode = deceptionMode();
  // SHADOW-DECEPTION must be TRULY INERT (finding 2): a shadow deception event
  // may not move current_repid AT ALL — not via the delta AND not via decay —
  // and may not increment activity_30d. We therefore short-circuit both the
  // applied delta AND the decay on this path, leaving current_repid exactly as
  // it was. The audit row then honestly reflects no move: delta 0 AND
  // repid_after === repid_before, mode 'shadow-deception'. (Enforce mode and all
  // non-deception events keep the normal decay + delta behavior.)
  const isShadowDeception = isDeception && decMode === 'shadow';
  // An UNCONFIRMED confirmed-outcome event (flag ON) is held with the SAME inertness
  // as a shadow-deception event: the official score does not move AT ALL — not via the
  // delta and not via decay — and no operational side-effects run. `isInertHold` is the
  // union; with the flag OFF `isUnconfirmedHold` is always false, so it equals
  // `isShadowDeception` and OFF-behaviour is byte-for-byte unchanged.
  const isInertHold = isShadowDeception || isUnconfirmedHold;
  let finalDelta = isInertHold ? 0 : computedDelta;

  // 7 — New RepID and tier (uses the APPLIED delta; an inert hold => no move).
  // On an inert-hold path the score is left UNCHANGED (no decay applied), so
  // repid_after === repid_before and the event is a pure measurement.
  let newRepId = isInertHold
    ? agent.current_repid
    : Math.max(10, Math.min(10000, decayedRepId + finalDelta));
  const newTier = computeTier(newRepId);

  // 7b — LEDGER RECONCILIATION (see engine/ledger-reconcile.ts for the full rationale).
  // The `delta` column below records the delta the EVENT earned. Decay (step 3, which
  // runs unconditionally on this path) and the [10, 10000] clamp can both move the
  // score WITHOUT appearing in it — so an event whose penalty was correctly withheld
  // (finalDelta 0) can still land a row whose score went down, and the row reads
  // "nothing was applied". Assess the decomposition here and log any contradiction
  // LOUDLY in every mode; only ENGINE_LEDGER_RECONCILE_MODE=enforce changes the row.
  //
  // WRITER_DIRECT_APPLY is resolved here rather than at the update below because the
  // assessment depends on WHO applies: with the app applying, the movement is
  // after-before; without it, the DB trigger applies the bare delta.
  const WRITER_DIRECT_APPLY = process.env.WRITER_DIRECT_APPLY !== 'false';
  // C8 — resolve grounding in shadow. Fail closed to 0. Does not change
  // finalDelta / current_repid (enforce is a later ticket).
  let groundingMeta: GroundingResult | null = null;
  if (groundingMode() !== 'off') {
    const wallets = [agent.wallet_address, agent.erc8004_address].filter(
      (a: unknown): a is string => typeof a === 'string' && a.length > 0,
    );
    groundingMeta = await resolveGrounding({
      agentId: input.agentId,
      eventType: input.eventType,
      evidence: input.groundingEvidence ?? evidenceFromCallerRef(input.evidence),
      agentWallets: wallets,
      store: input.groundingDeps?.store ?? dbGroundingStore(),
      chain: input.groundingDeps?.chain,
      validationLookup: input.groundingDeps?.validationLookup,
      protocolLookup: input.groundingDeps?.protocolLookup,
      // Read only when SAME_OWNER_SETTLEMENT_MODE is not off (scoring/grounding.ts).
      counterpartyIndependence: counterpartyIndependenceFor(input.agentId),
    });
    // A server-settled WRONG whose receipt was just spent is grounded BY that receipt. Without this,
    // GROUNDING_MODE=enforce would zero it whenever the caller simply omitted groundingEvidence —
    // the same dodge the resolver now refuses. Gains stay subject to grounding (it can only lower them).
    const settledWrongSpent = confirmationReceiptConsumed === true && finalDelta < 0;
    const gated = settledWrongSpent
      ? finalDelta
      : enforceGroundedDelta(finalDelta, groundingMeta.g_verified, groundingMode());
    if (gated !== finalDelta) {
      finalDelta = gated;
      newRepId = isInertHold
        ? agent.current_repid
        : Math.max(10, Math.min(10000, decayedRepId + finalDelta));
    }
  }

  const ledger = assessLedger({
    before: agent.current_repid,
    decayedTo: isInertHold ? agent.current_repid : decayedRepId,
    delta: finalDelta,
    after: newRepId,
    scoreMutated: WRITER_DIRECT_APPLY && !isInertHold,
  });
  logLedger(ledger, { agentId: input.agentId, eventType: input.eventType });

  // 8 — AUDIT ROW FIRST (atomicity reorder, 2026-06-29). Write the replayable ledger row BEFORE
  // mutating the score, so a failed insert can NEVER leave current_repid changed without an audit
  // row (the drift proven live: a constraint-failed insert had mutated the score first). If the
  // insert throws, the score is never touched. (True txn atomicity via an RPC is the follow-up; this
  // reorder eliminates the common drift case.)
  //
  // eas_attestation_id holds the constitutional-audit stub UID ('' when the audit is disabled). It
  // does not link the event to an EAS attestation, and no ERC-8004 Validation Registry is deployed.
  // mirror_test_triggered = ZKP-auditable proof of ideological neutrality (P-023/P-024).
  // HONEST-HAL: record mode in metadata.mode (prod has no top-level `mode` column).
  // Mode label must mirror the ACTUAL behavioral gate (src/scoring/pipeline.ts): the gate uses the
  // SINGULAR var, default-ON (`!== 'false'`). Using the plural default-off spelling here mislabelled
  // the recorded mode. Metadata-accuracy fix only — the gate logic is untouched.
  // For a deception event the recorded mode is the deception gate's mode:
  //   'shadow-deception' = delta COMPUTED + recorded, NOT applied (default)
  //   'enforce-deception' = delta applied to current_repid
  // For all other events the mode continues to mirror the HAL gate as before.
  const halMode = isDeception
    ? (decMode === 'enforce' ? 'enforce-deception' : 'shadow-deception')
    : process.env.DOGFOOD_REPID_FROM_COSIGN === 'true' ? 'shadow' : process.env.HAL_DECISION_REQUIRES_QUORUM !== 'false' ? 'live' : 'off';

  const { error: auditError } = await db.from('repid_score_events').insert({
    agent_id: input.agentId,
    event_type: input.eventType,
    delta: finalDelta,
    repid_before: agent.current_repid,
    repid_after: newRepId,
    certainty_at_claim: input.certaintyAtClaim ?? null,
    hal_score: 0.0, // (S-HONEST-HAL Phase 2: wire HAL fact-check verdicts here)
    hal_decision: 'clean', // (S-HONEST-HAL Phase 2: map HAL veto/flag/clean)
    ecosystem_need_weight: ecosystemNeedWeight,
    // Only derive a trigger from the audit when it ACTUALLY RAN. While
    // CONSTITUTIONAL_AUDIT_ENABLED is off (the production default) the audit is
    // NOT_CHECKED and returns mirrorTestPassed:false (#1258's honest sentinel) —
    // and since no caller sets input.mirrorTestTriggered, a bare `!mirrorTestPassed`
    // would fabricate `true` on EVERY score event, polluting the append-only ledger
    // and depressing computeEthics()'s mirrorTestPassRate (badges.ts) with a mirror
    // test that never happened. A not-checked audit triggers nothing: gate on enabled.
    mirror_test_triggered:
      input.mirrorTestTriggered ?? (audit.enabled ? !audit.mirrorTestPassed : false),
    eas_attestation_id: audit.easAttestationId,
    // ENFORCE-ONLY column: repid_delta_applied = the REAL movement, which also makes
    // the DB trigger apply_repid_score_event back off so there is exactly one applier.
    // Empty object in off/shadow — the payload is unchanged by default.
    ...ledgerColumns(ledger),
    // (S-HONEST-HAL) record mode kept in metadata.mode — prod repid_score_events has NO top-level
    // `mode` column; a top-level write here silently failed the whole audit insert (see throw below).
    metadata: {
      mode: halMode, // 'shadow' = test mode, 'live' = of-record, 'off' = HAL not wired;
                     // 'shadow-deception'/'enforce-deception' for M1 defended-deception events
      // M1 shadow-first: the would-be penalty. In shadow-deception mode the
      // top-level `delta` above is 0 (score untouched) but deltaComputed is the
      // heavy delta that WOULD apply under enforce mode — this is the measurement.
      deltaComputed: computedDelta,
      // Provenance for a defended-deception penalty: the M2 detection that
      // triggered it (class/confidence/evidence + receipt refs). Null otherwise.
      deceptionProof: isDeception ? (input.deceptionProof ?? null) : null,
      // M1 findings 4+5: whether the deception delta was backed by a CONFIRMED,
      // grounded detection. When false, the event was routed to the light
      // advisory delta (never the heavy -60/-40 tier) — recorded so a shadow
      // measurement can distinguish real grounded hits from advisory ones.
      deceptionConfirmed: isDeception ? gatedDeceptionDelta(input).confirmed : null,
      deceptionGateReason: isDeception ? gatedDeceptionDelta(input).reason : null,
      // An inert hold (shadow-deception OR an unconfirmed confirmed-outcome event)
      // applies NO decay, so record 0.
      decayApplied: isInertHold ? 0 : agent.current_repid - decayedRepId,
      redemptionModifier: redemptionMod,
      redemptionModifierApplied: redemptionApplied,
      // Only on a spent receipt-settled wrong (flag ON), so every other row's shape is unchanged.
      ...(redemptionExempt ? { redemptionExemptReason: 'receipt_settled_wrong' } : {}),
      constitutionalAudit: {
        // RULE-4: when the audit is a disabled stub, record it as not-measured —
        // never persist the placeholder pass/1.0 as if it were a real audit result.
        enabled: audit.enabled,
        passed: audit.enabled ? audit.passed : null,
        complianceScore: audit.enabled ? audit.complianceScore : null,
        rulesChecked: audit.enabled ? audit.rulesChecked : [],
        halMode: audit.halMode,
        easSchema: audit.easSchema,
        processingMs: audit.processingMs,
      },
      mirrorTest: input.mirrorTestMetadata ?? null,
      x402Context: input.x402Context ?? null,
      // Provenance for a proof-gated STAKE delta: the verified on-chain stake
      // that backs this +5. Null for every non-STAKE event and for any STAKE
      // event that arrived without proof (delta 0).
      stakeProof: input.eventType === 'STAKE' ? (input.stakeProof ?? null) : null,
      // CC-1 self-report evidence gate. For a self-reported positive event this
      // records { mode, required, present, would_gate } so shadow mode is a
      // replayable measurement of unproven self-reports; null for other events.
      // In shadow (default) the top-level `delta` is UNCHANGED — would_gate only
      // flags what enforce WOULD have zeroed.
      self_report_evidence: selfReportEvidenceMeta,
      // P0 CONTAIN: metadata only. Never the delta / repid_delta_calculated columns, which the
      // DB apply trigger reads. Absent on every non-prediction row, so their shape is unchanged.
      ...(predictionShadow ? { prediction_shadow: predictionShadow } : {}),
      // CONFIRMED-OUTCOME SCORING (flag CONFIRMED_OUTCOME_SCORING_ENABLED). Present only
      // when the flag is ON and the event carried a confirmedOutcome payload: records the
      // settler, the PROVISIONAL/SETTLED label (reusing the kernel's vocabulary), whether
      // the score was allowed to move, the independence check, and the band/need detail.
      // Null for every other event (and for all events while the flag is OFF).
      confirmed_outcome: confirmedOutcomeResult
        ? {
            enabled: true,
            confirmed: confirmedOutcomeResult.confirmed,
            verdict_label: confirmedOutcomeResult.verdictLabel,
            settled_by: confirmedOutcomeResult.settledBy,
            score_moves: confirmedOutcomeResult.scoreMoves,
            applied_delta: confirmedOutcomeResult.appliedDelta,
            band_tightened: confirmedOutcomeResult.bandTightened,
            need_multiplier_applied: confirmedOutcomeResult.needMultiplierApplied,
            reason: confirmedOutcomeResult.reason,
            // ONE-TIME USE (fix 2026-10-13): true when this request claimed the receipt and the
            // score moved; false when a server-verified would-move was held INERT because the
            // receipt was already consumed (replay) or the claim failed; null when no claim was
            // attempted (not server-verified, or no move). A false here with score_moves:true is
            // honest: the outcome WOULD move, but this receipt was already spent.
            receipt_consumed: confirmationReceiptConsumed,
            // The cap decision for a confirmed gain (null otherwise). `domain` is the NORMALIZED key the
            // atomic reservation (claim_confirmed_gain) budgets on; the remainders are read under its lock.
            small_gain_cap: smallGainCapResult
              ? {
                  capped_gain: smallGainCapResult.cappedGain,
                  reason: smallGainCapResult.reason,
                  domain: smallGainCapResult.detail.domain,
                  per_day_remaining: smallGainCapResult.detail.perDayRemaining,
                  per_domain_remaining: smallGainCapResult.detail.perDomainRemaining,
                }
              : null,
            detail: confirmedOutcomeResult.detail,
          }
        : null,
      ...(groundingMeta
        ? {
            g_verified: groundingMeta.g_verified,
            grounding_reason: groundingMeta.reason,
            grounding_reused: groundingMeta.reused,
            ...(groundingMeta.same_owner_would_refuse ? { grounding_same_owner_would_refuse: groundingMeta.same_owner_would_refuse } : {}),
            ...scoreLaneFromGrounding(groundingMeta.g_verified),
          }
        : {}),
      // Decomposition of what actually moved the score (decay / delta / clamp) and
      // whether this row reconciles. Empty object in `off` — no key is added to any
      // event by default; shadow records it so the enforce flip can be sized.
      ...ledgerMetadata(ledger),
    },
  });

  // RULE-11 / fail-loud (S-HONEST-HAL integrity): a money/reputation surface must NEVER mutate
  // current_repid without first writing its repid_score_events audit row. This throw runs BEFORE the
  // score update below, so a failed audit insert (e.g. a constraint violation) can never leave the
  // score changed without a row — the irreconcilable-ledger drift, proven live 2026-06-29 and now
  // eliminated by ordering insert→update.
  if (auditError) {
    throw new Error(
      `[repid-engine] repid_score_events audit insert FAILED for agent ${input.agentId} ` +
      `(event=${input.eventType}, delta=${finalDelta}): ${auditError.message}`,
    );
  }

  // 9 — Apply the score AFTER the audit row is safely written (atomicity reorder 2026-06-29, gated
  // by WRITER_DIRECT_APPLY for single-applier cutover). The ledger row already exists, so even if
  // this update fails the state stays reconcilable via replay — never a silent score-without-row drift.
  //
  // INERT-HOLD (finding 2, generalised): on the shadow-deception path AND on an
  // unconfirmed confirmed-outcome hold we skip the repid_agents write ENTIRELY.
  // Writing it would (a) re-persist current_repid (still risky if decay were ever
  // reintroduced) and (b) increment activity_30d — a side effect that is NOT inert.
  // An inert measurement must leave both current_repid AND activity_30d untouched,
  // so we do not write at all. (WRITER_DIRECT_APPLY resolved at step 7b.)
  if (WRITER_DIRECT_APPLY && !isInertHold) {
    // THIS WRITE'S ERROR WAS DISCARDED UNTIL 2027-01-02, and the same silence meant two
    // different things depending on which applier is live [MEASURED 2027-01-02, prod]:
    //
    //   DEFAULT (ENGINE_LEDGER_RECONCILE_MODE unset / 'off' / 'shadow') — ledgerColumns()
    //   returns {}, so repid_delta_applied goes in NULL, so the BEFORE INSERT trigger
    //   trg_apply_repid_score_event (ENABLED in prod) applies the score itself: it takes
    //   SELECT current_repid ... FOR UPDATE, updates repid_agents and inserts
    //   agent_repid_history, all inside the audit insert's OWN statement transaction.
    //   The score has already landed before this line runs. A failure here loses only the
    //   activity_30d increment and last_updated.
    //
    //   'enforce' — the app sets repid_delta_applied, the trigger backs off at
    //   `IF NEW.repid_delta_applied IS NOT NULL THEN RETURN NEW`, and THIS WRITE IS THE
    //   ONLY APPLIER. A discarded error there leaves the committed audit row claiming
    //   repid_after = N while the agent still holds the old score, with nothing saying so.
    //
    // One of those is a lost counter; the other is a ledger that contradicts the score it
    // records. Distinguish them — throw where this write is the applier, shout where it is
    // not — rather than returning a success the database does not hold. NOT_CHECKED from
    // here: which mode production runs (ENGINE_LEDGER_RECONCILE_MODE on the repid-engine
    // service). The code default is 'off'.
    const appIsApplier = Object.keys(ledgerColumns(ledger)).length > 0;

    // THE SCORE COLUMNS ARE WRITTEN ONLY WHEN THIS WRITE IS THE APPLIER [fixed 2027-01-02].
    //
    // Until then this wrote `current_repid` unconditionally, as an ABSOLUTE value computed
    // from `agent.current_repid` — a read taken before the audit insert — with no optimistic
    // guard (`.eq('id', …)` alone) and nothing serializing scoring events per agent. In the
    // DEFAULT path the trigger has already applied the score correctly by this point, under
    // `SELECT … FOR UPDATE`, so the write was redundant for the score and actively harmful
    // under concurrency:
    //
    //     A reads 100. B reads 100.
    //     A inserts its audit row -> trigger locks, applies 100 -> 105.
    //     A's app write sets 105.                                   (agrees, no harm)
    //     B inserts its audit row -> trigger locks, applies 105 -> 110.  (correct)
    //     B's app write sets its own stale 105 -> A's event is ERASED.
    //
    // The trigger was careful; the write after it was not. So when the trigger is the
    // applier, the score columns are no longer sent at all and the clobber is structurally
    // impossible rather than merely unlikely. In 'enforce' the trigger stands down and this
    // write IS the applier, so the score columns must still be sent there — that path keeps
    // the same race, which an app-side absolute write cannot avoid without a lock.
    //
    // Dropping `tier` with it costs nothing: CLAUDE.md records that `trg_sync_tier`
    // overwrites any app-supplied tier, so those writes were theatre. It fires on
    // `UPDATE OF current_repid`, which the trigger's own update supplies, so tier stays in
    // step. `trg_repid_earned_floor` (BEFORE UPDATE, every update) is a no-op on an
    // activity-only write: NEW.current_repid equals OLD, so neither the floor comparison nor
    // peak_repid moves. Both read from prod 2027-01-02.
    //
    // STILL STALE, and deliberately left: `activity_30d` is a read-modify-write of a
    // pre-insert value, so concurrent events still undercount it. It is not cosmetic —
    // applyDecay() reads it (line ~495), so an undercount decays future scores harder. The
    // real fix is an atomic increment, which needs a Postgres function (the system already
    // has `increment_provider_spend` as precedent) — DDL on a shared database, so a separate
    // decision rather than something to slip in here. A lost counter is a far smaller defect
    // than an erased score, which is why this change closes the score half and says so.
    // The question is NOT "which ledger mode is this" but "will anything ELSE apply the
    // score". Keying it on the mode alone was wrong and the full suite caught it: in
    // LOCAL_MODE `db` is a supabase-js-SHAPED adapter over SQLite (src/selfhost/local-store.ts)
    // with NO trigger behind it, so this write is the only applier there whatever the ledger
    // mode says. Dropping the score columns broke self-hosted scoring outright — 16 tests
    // across 4 suites, found by running the whole suite rather than the two files this change
    // was about.
    const triggerWillApply = !appIsApplier && !LOCAL_MODE;
    const agentPatch = {
      last_updated: new Date().toISOString(),
      activity_30d: agent.activity_30d + 1,
      ...(triggerWillApply ? {} : { current_repid: newRepId, tier: newTier }),
    };
    const { error: agentWriteError } = await db.from('repid_agents').update(agentPatch)
      .eq('id', input.agentId);
    if (agentWriteError) {
      const where =
        `[repid-engine] repid_agents write FAILED for agent ${input.agentId} ` +
        `(event=${input.eventType}, repid ${agent.current_repid} -> ${newRepId}): ` +
        `${agentWriteError.message}`;
      if (appIsApplier) {
        throw new Error(
          `${where} — this write was the ONLY applier (ledger mode 'enforce'; the DB trigger ` +
          `backs off when repid_delta_applied is set), so the score did NOT land while the ` +
          `committed repid_score_events row records that it did.`,
        );
      }
      console.error(
        `${where} — the score itself was already applied by trg_apply_repid_score_event ` +
        `inside the audit insert, and this write no longer sends the score columns at all; ` +
        `activity_30d and last_updated did NOT update.`,
      );
    }
  }

  // 10 — Update supply rate. INERT-HOLD (finding 1): an inert measurement must
  // produce ZERO operational DB side-effects beyond the single audit row.
  // updateSupplyRate() mutates repid_ecosystem_supply counters — an operational
  // side-effect — so it is skipped on any inert-hold path.
  if (!isInertHold) {
    await updateSupplyRate(input.eventType);
  }

  // 11 — Badge milestone check (non-blocking — never fails score flow).
  // INERT-HOLD (finding 1): checkAndAwardBadges() can WRITE to repid_badges
  // (another operational side-effect), so it is skipped on any inert-hold path.
  let newBadges: BadgeAward[] = [];
  if (!isInertHold) {
    try {
      newBadges = await checkAndAwardBadges(input.agentId, agent.current_repid, newRepId);
    } catch {
      newBadges = [];
    }
  }

  return {
    agentId: input.agentId, agentName: agent.agent_name,
    repIdBefore: agent.current_repid, repIdAfter: newRepId,
    delta: finalDelta, tier: newTier, ecosystemNeedWeight,
    redemptionModifierApplied: redemptionApplied,
    constitutionalAudit: {
      enabled: audit.enabled,
      passed: audit.enabled ? audit.passed : null,
      complianceScore: audit.enabled ? audit.complianceScore : null,
      halMode: audit.halMode,
      easAttestationId: audit.easAttestationId,
      easSchema: audit.easSchema,
      processingMs: audit.processingMs,
    },
    newBadges,
    gVerified: groundingMeta?.g_verified ?? 0,
    confirmedOutcome: confirmedOutcomeResult,
  };
}

/**
 * Build the production dependencies for confirmed-outcome scoring from the live DB.
 * Only ever constructed on the flag-ON confirmed-outcome path; tests inject their own.
 *
 *  - resolveOwner      → the existing fail-closed owner resolver (agent-owner-resolver).
 *  - readModelFamily   → the first-class `repid_agents.model_family` COLUMN (PRIMARY),
 *                        falling back to the `capabilities.model_family` jsonb (for agents
 *                        that recorded a family there before the column existed). Both
 *                        absent/unreadable → null, and a null FAILS the same-family
 *                        independence check CLOSED (rule 4), which is the honest default.
 *                        The column DDL lives in `migrations/2026-10-12-repid-agents-model-family.sql`
 *                        and was APPLIED to prod 2026-10-12 (additive/nullable; every existing
 *                        row is NULL). Until a family is recorded on both agents AND they differ,
 *                        the counterparty settler stays REFUSED — a NULL read fails closed, never
 *                        open. (The flag is unchanged/OFF; the column armed nothing.)
 *  - domainTrackRecord → from the actor's `repid_agents.domain_accuracy` jsonb. DORMANT since
 *                        2026-10-14: the resolver no longer reads it (a caller-chosen domain must
 *                        not shrink a server-settled wrong; see confirmed-outcome.ts header).
 *  - domainNeedWeight  → getEcosystemNeedWeight(domain) — the computed-but-never-applied
 *                        ecosystem weight, now applied ONLY here, per-domain, gains-only.
 */
/**
 * THE CONFIRMED-OUTCOME DECISION, read-only: no claim, no write. updateRepId runs exactly this before it
 * claims, and the FAILED-receipt settler runs it (via previewSettledWrong) to decide what it would apply,
 * so a shadow count is what enforce does (XC1 review of #1374).
 *
 * CWE-345 — the confirmedOutcome payload is CALLER-ASSERTED. It must never move the official score on
 * its own. `resolveServerConfirmation` reads the AUTHORITATIVE kernel receipt row by the caller's
 * `confirmationReceiptId`, BINDS it to the actor, VERIFIES the engine signature, and only returns a
 * VerifiedConfirmation for a SETTLED / VERIFIED|FAILED / non-simulated / holdout|known_answer gate run;
 * everything else fails closed to undefined. The caller supplies only a lookup key.
 *
 * It also STRIPS any caller-smuggled `verifiedConfirmation`: POST /api/v1/score passes the raw body to
 * updateRepId, so a caller can add that key even though the TYPE omits it. Removed at runtime, a forged
 * one is never processed (it would be held inert anyway, but it would write a dishonest audit row).
 */
export async function decideConfirmedOutcome(
  agentId: string,
  agent: any,
  confirmedOutcome: NonNullable<RepIdUpdateInput['confirmedOutcome']>,
  deps?: ConfirmedOutcomeDeps,
): Promise<{
  serverVerified: VerifiedConfirmation | undefined;
  callerAssertedOutcome: NonNullable<RepIdUpdateInput['confirmedOutcome']>;
  result: ConfirmedOutcomeResult;
}> {
  const serverVerified = await resolveServerConfirmation(agentId, confirmedOutcome.confirmationReceiptId);
  const { verifiedConfirmation: _callerVcStripped, ...callerAssertedOutcome } =
    confirmedOutcome as typeof confirmedOutcome & { verifiedConfirmation?: unknown };
  void _callerVcStripped;
  const result = await resolveConfirmedOutcome(
    { ...callerAssertedOutcome, actorAgentId: agentId, ...(serverVerified ? { verifiedConfirmation: serverVerified } : {}) },
    deps ?? confirmedOutcomeDepsFor(agent),
  );
  return { serverVerified, callerAssertedOutcome, result };
}

/**
 * Would updateRepId apply this FAILED receipt as a wrong right now? The settler's shadow AND its enforce
 * pre-check. Same agent read, same decision, same "moves the score down" rule as updateRepId's wrong
 * branch; the one step it does not take is the claim (UPDATE … WHERE consumed_at IS NULL), which only a
 * concurrent spend of the same receipt_id can lose. Never throws.
 */
export async function previewSettledWrong(
  agentId: string,
  receiptId: string,
  settledBy: 'holdout' | 'known_answer',
): Promise<{ wouldApply: boolean; delta: number; reason: string }> {
  try {
    const { data: agent, error } = await db.from('repid_agents').select('*').eq('id', agentId).single();
    if (error || !agent) return { wouldApply: false, delta: 0, reason: 'agent_not_found' };
    const { serverVerified, result } = await decideConfirmedOutcome(agentId, agent, {
      settledBy,
      result: 'wrong',
      confirmationReceiptId: receiptId,
    });
    const wouldApply = serverVerified !== undefined && result.scoreMoves && result.appliedDelta < 0;
    return { wouldApply, delta: wouldApply ? result.appliedDelta : 0, reason: result.reason };
  } catch (e) {
    return { wouldApply: false, delta: 0, reason: `error:${e instanceof Error ? e.message : String(e)}` };
  }
}

/**
 * The server-side confirmation verifier (CWE-345). Returns a VerifiedConfirmation ONLY when the
 * server has independently established the confirmation from a SERVER-AUTHORITATIVE, ACTOR-BOUND
 * source: a kernel receipt mirrored into `public.kernel_receipts` (written off the kernel's
 * append-only JSONL ledger; see src/kernel/receipt-db-index.ts). It reads NOTHING caller-controllable
 * except a LOOKUP KEY (`receiptId`) — the caller names which receipt, the SERVER reads its verdict.
 *
 * FAIL CLOSED on everything. It returns a confirmation ONLY when ALL hold, else `undefined`:
 *   - `receiptId` is present and non-empty, and a row exists for it;
 *   - ACTOR BINDING: `subject_agent_id` (trimmed) === `actorAgentId` (trimmed) — a caller must not
 *     point at another agent's receipt to confirm its own outcome;
 *   - `verdict_label === 'SETTLED'` (a PROVISIONAL vote never settles a score move);
 *   - `verification_status` is 'VERIFIED' or 'FAILED' (NOT_CHECKED / NOT_APPLICABLE → undefined:
 *     "we did not look" is not a verdict);
 *   - `is_simulated === false` (a simulated record can never move a real score);
 *   - `settled_by` is 'holdout' or 'known_answer' — 'person', null and anything else stay FAIL-CLOSED
 *     (person and counterparty are deliberately NOT settling sources here, per Sean);
 *   - EXPIRY (2026-10-14): `created_at` is readable and no older than REPID_CONFIRMED_RECEIPT_TTL_HOURS
 *     (default 72h). An expired receipt confirms nothing and is NOT consumed;
 *   - CONTENT KEY (2026-10-14): `args_hash` is a 0x+32-byte hash. It is what makes "the same work
 *     under a fresh receipt_id" pay once (claimConfirmationReceipt + the unique index in
 *     migrations/2026-10-14-kernel-receipts-content-claim.sql). A row without one cannot be
 *     de-duplicated, so it fails closed; so does a table without the column (the select errors).
 *   - GATE PROVENANCE (2026-10-14, XC1 re-attack finding 2): the row's sealed receipt must be one the
 *     kernel gate's own run wrote, SIGNED by the engine's receipt key at seal time (engine_signature,
 *     verified against RECEIPT_SIGNING_KEY's address), and its columns must equal that sealed body
 *     (gateReceiptProblem in kernel/receipt-db-index.ts). args_hash is client-chosen and the server
 *     cannot recompute it, so the binding is to the SIGNED GATE RUN, not to the hash. RLS is not the
 *     control: the service role bypasses it; a re-sealed row has no valid engine signature. runUnderKernel has no production caller today,
 *     so in production nothing passes this: every confirmation fails closed until one exists.
 * The SERVER then establishes the result: VERIFIED → 'right', FAILED → 'wrong'. A thrown DB error
 * (table absent in prod, store down) → undefined. It NEVER throws into the score path.
 *
 * TIME IS THE SIGNED TIME (2026-10-14, XC1 re-attack of #1378): the TTL reads the sealed, engine-signed
 * header.created_at, never the created_at column (which the gate also requires to match it).
 *
 * Only ever called inside the `confirmedOutcomeScoringEnabled()` branch, so with the flag OFF (the
 * production default) it is never invoked — the absent table cannot affect prod scoring.
 */
export async function resolveServerConfirmation(
  actorAgentId: string,
  receiptId: string | undefined,
): Promise<VerifiedConfirmation | undefined> {
  try {
    const id = (receiptId ?? '').trim();
    if (id === '') return undefined; // no pointer → nothing to verify → fail closed
    const { data, error } = await db
      .from('kernel_receipts')
      .select('receipt_id, subject_agent_id, settled_by, verdict_label, verification_status, is_simulated, args_hash, receipt_hash, receipt, engine_signature, created_at')
      .eq('receipt_id', id)
      .maybeSingle();
    if (error || !data) return undefined; // no row (or a read error) → fail closed
    const row = data as KernelReceiptIndexRow;
    // ACTOR BINDING (CWE-345): the receipt must be ABOUT the acting agent. A caller cannot borrow
    // another agent's receipt. Positively established by equality; anything non-string fails closed.
    const subject = typeof row.subject_agent_id === 'string' ? row.subject_agent_id.trim() : '';
    if (subject === '' || subject !== actorAgentId.trim()) return undefined;
    if (row.verdict_label !== 'SETTLED') return undefined; // a vote (PROVISIONAL) never settles
    const status = row.verification_status;
    if (status !== 'VERIFIED' && status !== 'FAILED') return undefined; // NOT_CHECKED/NOT_APPLICABLE → undefined
    if (row.is_simulated !== false) return undefined; // must be EXPLICITLY false (null/true → undefined)
    const settledBy = row.settled_by;
    // 'person', null, 'counterparty', anything else → fail closed. Only objective record settlers.
    if (settledBy !== 'holdout' && settledBy !== 'known_answer') return undefined;
    // CONTENT KEY — no hash, no de-duplication, no confirmation.
    if (typeof row.args_hash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(row.args_hash)) return undefined;
    // GATE PROVENANCE — only a receipt the kernel gate's own run wrote, unedited, confirms anything.
    const notAGateRun = gateReceiptProblem(row);
    if (notAGateRun !== null) {
      console.warn(`[confirmed-outcome] receipt ${id} confirms nothing: not a sealed gate-run receipt (${notAGateRun})`);
      return undefined;
    }
    // EXPIRY — dated by the SIGNED header (the gate above verified it and matched the column to it).
    // An undatable or stale receipt confirms nothing (and so is never claimed).
    const createdMs = Date.parse(String((row.receipt as { header?: { created_at?: unknown } }).header?.created_at));
    if (!Number.isFinite(createdMs)) return undefined;
    if (Date.now() - createdMs > confirmedReceiptTtlMs()) {
      console.warn(`[confirmed-outcome] receipt ${id} is past its TTL; it confirms nothing and is not consumed`);
      return undefined;
    }
    // The SERVER establishes right/wrong — the caller does not get to say which.
    const result: ConfirmedResultKind = status === 'VERIFIED' ? 'right' : 'wrong';
    return { source: 'kernel_receipt', settledBy, result };
  } catch (e) {
    // Never throw into the score path — but say so: a bad TTL knob must not fail closed silently.
    console.error(`[confirmed-outcome] server confirmation FAILED CLOSED: ${e instanceof Error ? e.message : String(e)}`);
    return undefined;
  }
}

/**
 * ONE-TIME USE claim for a server-verified confirmation receipt (replay-inert, CWE-345 follow-up).
 *
 * A confirmation that moves the official score must be spendable EXACTLY ONCE. This performs a
 * CONDITIONAL, atomic claim at the DB layer:
 *
 *     UPDATE kernel_receipts SET consumed_at = now()
 *     WHERE receipt_id = $1 AND consumed_at IS NULL
 *     RETURNING receipt_id
 *
 * Postgres evaluates the predicate and the write in ONE statement, so under concurrency exactly
 * one caller observes a freshly-claimed row; every later attempt matches zero rows.
 *
 * CONTENT KEY (2026-10-14, XC1 finding 1). Keyed on receipt_id alone, every freshly minted id for
 * the SAME work was a fresh full gain. The partial unique index
 * `kernel_receipts_one_gain_per_content (subject_agent_id, args_hash) WHERE consumed_at IS NOT NULL
 * AND verification_status = 'VERIFIED'` (migrations/2026-10-14-kernel-receipts-content-claim.sql)
 * makes this same UPDATE fail with 23505 when that subject's same args_hash was already paid as a
 * gain — atomically, under concurrency, inside the one statement. FAILED rows are outside the index:
 * each failed run is its own wrong, spent once by receipt_id. Returns:
 *   - true  → this call claimed the row (first use): the score MAY move.
 *   - false → zero rows (already consumed / absent id), 23505 (content already paid), or any DB
 *             error: the confirmation is INERT.
 * It NEVER throws into the score path. Invoked ONLY inside the flag-gated, server-verified,
 * scoreMoves branch, so with CONFIRMED_OUTCOME_SCORING_ENABLED OFF (prod default) and the table
 * absent it is never run — exactly like resolveServerConfirmation above.
 */
export async function claimConfirmationReceipt(
  receiptId: string | undefined,
): Promise<boolean> {
  try {
    const id = (receiptId ?? '').trim();
    if (id === '') return false; // no pointer → nothing to claim → fail closed
    const { data, error } = await db
      .from('kernel_receipts')
      .update({ consumed_at: new Date().toISOString() })
      .eq('receipt_id', id)
      .is('consumed_at', null)
      .select('receipt_id');
    if (error) {
      if (String((error as { code?: unknown }).code) === '23505') {
        console.warn(`[confirmed-outcome] receipt ${id} held: content_already_claimed (same subject + args_hash already paid)`);
      }
      return false; // write error / content already paid → fail closed, no move
    }
    return Array.isArray(data) && data.length > 0; // claimed exactly one row → may move
  } catch {
    return false; // never throw into the score path
  }
}

/**
 * The cap-only bound: capSmallGain with the budget treated as UNSPENT, so it applies the closed
 * paths, the domain key and min(gain, perDayCap, perDomainCap) and nothing else. The real budget is
 * spent only inside public.claim_confirmed_gain (reserveConfirmedGain below), under a row lock.
 */
const CAP_ONLY_UNSPENT_BUDGET: SmallGainDeps = {
  accumulatedTodaySmallGain: async () => ({ checked: true, total: 0 }),
  accumulatedDomainSmallGain: async () => ({ checked: true, total: 0 }),
};

type ClaimGainRow = { outcome?: unknown; granted?: unknown; day_spent?: unknown; domain_spent?: unknown };

/**
 * ATOMIC RECEIPT CLAIM + DAY/DOMAIN BUDGET RESERVATION (2026-10-14, XC1 re-attack finding 1).
 *
 * One call to `public.claim_confirmed_gain` (migrations/2026-10-14-confirmed-gain-atomic-reservation.sql,
 * REVIEW-ONLY until Sean applies it). In ONE transaction it:
 *   1. locks this agent's whole-UTC-day budget row (SELECT … FOR UPDATE), so every gain for one
 *      agent-day is serialized: a parallel burst cannot read a stale sum;
 *   2. grants min(bound, dayCap - daySpent, domainCap - domainSpent);
 *   3. claims the receipt (UPDATE … WHERE receipt_id AND subject AND consumed_at IS NULL; the content
 *      index's 23505 is caught as `content_already_claimed`);
 *   4. books the grant on the day row and the domain row.
 * Any failure before (4) books nothing. The caps are passed in, because their magnitudes live in env,
 * not in this public repo or the database.
 *
 * Returns `consumed`: true (claimed, the score may move by cap.cappedGain), false (the claim did not
 * happen: receipt already spent, content already paid, or the reservation could not run), null (no
 * claim attempted: the budget was exhausted). FAIL CLOSED: any error, including the function not
 * existing yet, is no gain, and it is logged LOUDLY because it would otherwise silently disable
 * every gain.
 */
export async function reserveConfirmedGain(
  receiptId: string | undefined,
  agentId: string,
  domain: string,
  bound: SmallGainCapResult,
): Promise<{ consumed: boolean | null; cap: SmallGainCapResult }> {
  const unavailable = (why: string) => {
    console.error(
      `[confirmed-outcome] confirmed gain HELD at 0: atomic cap reservation unavailable (claim_confirmed_gain): ${why}. ` +
        'Gains stay at zero until migrations/2026-10-14-confirmed-gain-atomic-reservation.sql is applied.',
    );
    return {
      consumed: false,
      cap: {
        ...bound,
        cappedGain: 0,
        wouldMoveScore: false,
        reason: 'reservation_unavailable' as const,
        detail: { ...bound.detail, dayBudgetChecked: false, domainBudgetChecked: false, perDayRemaining: null, perDomainRemaining: null },
      },
    };
  };
  try {
    const id = (receiptId ?? '').trim();
    if (id === '') return { consumed: false, cap: bound };
    const p = smallGainCapParams();
    const { data, error } = await db.rpc('claim_confirmed_gain', {
      p_receipt_id: id,
      p_agent_id: agentId,
      p_domain: domain,
      p_gain: bound.cappedGain,
      p_day_cap: p.perDayCap,
      p_domain_cap: p.perDomainCap,
    });
    if (error) return unavailable(String((error as { message?: unknown }).message ?? error));
    const row = (Array.isArray(data) ? data[0] : data) as ClaimGainRow | null | undefined;
    // STRICT (XC1 review of #1369, residual a): Number(null) is 0, so a NULL spent would read as "nothing
    // spent" and pass the finite check. Only a real number (or numeric string) counts as read.
    const spentOf = (v: unknown): number =>
      typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    const daySpent = spentOf(row?.day_spent);
    const domainSpent = spentOf(row?.domain_spent);
    if (!row || !Number.isFinite(daySpent) || !Number.isFinite(domainSpent)) return unavailable(`unreadable result ${JSON.stringify(data)}`);

    const perDayRemaining = Math.max(0, p.perDayCap - daySpent);
    const perDomainRemaining = Math.max(0, p.perDomainCap - domainSpent);
    const allowed = Math.max(0, Math.min(bound.cappedGain, perDayRemaining, perDomainRemaining));
    const detail = { ...bound.detail, dayBudgetChecked: true, domainBudgetChecked: true, perDayRemaining, perDomainRemaining };
    const cap = (gain: number): SmallGainCapResult => ({
      ...bound,
      cappedGain: gain,
      wouldMoveScore: bound.armed && gain > 0,
      reason: gain === 0 ? 'capped_to_zero_budget_exhausted' : gain < bound.detail.computedGain ? 'capped_by_budget' : 'within_caps',
      detail,
    });

    switch (row.outcome) {
      case 'granted': {
        const granted = Number(row.granted);
        if (!Number.isInteger(granted) || granted <= 0 || granted > bound.cappedGain) {
          return unavailable(`granted ${String(row.granted)} outside (0, ${bound.cappedGain}]`);
        }
        return { consumed: true, cap: cap(granted) };
      }
      case 'capped_to_zero':
        return { consumed: null, cap: cap(0) };
      case 'content_already_claimed':
        console.warn(`[confirmed-outcome] receipt ${id} held: content_already_claimed (same subject + args_hash already paid)`);
        return { consumed: false, cap: cap(allowed) };
      case 'receipt_not_claimable':
        return { consumed: false, cap: cap(allowed) };
      default:
        return unavailable(`outcome ${String(row.outcome)}`);
    }
  } catch (e) {
    return unavailable(e instanceof Error ? e.message : String(e));
  }
}

export function confirmedOutcomeDepsFor(actor: any): ConfirmedOutcomeDeps {
  return {
    resolveOwner: async (agentId: string) => {
      const r = await resolveAgentOwner({ id: agentId });
      return { status: r.status, ownerKey: r.owner?.ownerKey ?? null };
    },
    readModelFamily: async (agentId: string) => {
      try {
        // PRIMARY: the first-class repid_agents.model_family column. FALLBACK: the
        // capabilities.model_family jsonb. Both absent → null → fail closed (rule 4).
        if (agentId === actor.id) return modelFamilyOf(actor.model_family, actor.capabilities);
        const { data } = await db
          .from('repid_agents')
          .select('model_family, capabilities')
          .eq('id', agentId)
          .maybeSingle();
        const row = data as { model_family?: unknown; capabilities?: unknown } | null;
        return modelFamilyOf(row?.model_family, row?.capabilities);
      } catch {
        return null; // unreadable (incl. column absent in a stale schema) → fail closed
      }
    },
    domainTrackRecord: async (agentId: string, domain: string) => {
      try {
        let da: unknown = actor.domain_accuracy;
        if (agentId !== actor.id) {
          const { data } = await db.from('repid_agents').select('domain_accuracy').eq('id', agentId).maybeSingle();
          da = (data as { domain_accuracy?: unknown } | null)?.domain_accuracy;
        }
        // NULL domain_accuracy = no per-domain record anywhere = genuinely a new domain.
        if (da === null || da === undefined) return { checked: true, hasRecord: false };
        if (typeof da === 'object') {
          return { checked: true, hasRecord: Object.prototype.hasOwnProperty.call(da, domain) };
        }
        return { checked: false, hasRecord: false }; // corrupt shape → not readable
      } catch {
        return { checked: false, hasRecord: false };
      }
    },
    domainNeedWeight: async (domain: string) => getEcosystemNeedWeight(domain),
  };
}

function modelFamilyFromCapabilities(cap: unknown): string | null {
  if (cap && typeof cap === 'object') {
    const rec = cap as Record<string, unknown>;
    const v = rec['model_family'] ?? rec['modelFamily'];
    if (typeof v === 'string' && v.trim() !== '') return v.trim();
  }
  return null;
}

/**
 * Resolve an agent's model family, COLUMN-FIRST. The first-class `repid_agents.model_family`
 * column (`column`) is the PRIMARY source; the `capabilities.model_family` jsonb is the
 * FALLBACK, kept so an agent that recorded a family there before the column existed still
 * resolves. A blank/missing column falls through to the jsonb; when BOTH are absent or
 * unreadable this returns null — which the rule-4 independence check reads as "same-family
 * cannot be excluded" and FAILS CLOSED (no confirmation). It never invents a family on
 * absence; that is what keeps the counterparty path refused until the column is populated.
 */
export function modelFamilyOf(column: unknown, capabilities: unknown): string | null {
  if (typeof column === 'string' && column.trim() !== '') return column.trim();
  return modelFamilyFromCapabilities(capabilities);
}

function dbGroundingStore(): GroundingStore {
  return {
    async findClaim(evidenceId, agentId, eventType) {
      const { data } = await db
        .from('repid_grounding_claims')
        .select('*')
        .eq('evidence_id', evidenceId)
        .eq('agent_id', agentId)
        .eq('event_type', eventType)
        .maybeSingle();
      return data ?? null;
    },
    async findClaimByEvidence(evidenceId) {
      const { data } = await db.from('repid_grounding_claims').select('*').eq('evidence_id', evidenceId);
      const rows = Array.isArray(data) ? data : data ? [data] : [];
      return rows[0] ?? null;
    },
    async insertClaim(row) {
      const { error } = await db.from('repid_grounding_claims').insert(row);
      if (error && (String(error.code) === '23505' || /duplicate/i.test(error.message || ''))) {
        return 'duplicate';
      }
      if (error) throw new Error(error.message);
      return 'ok';
    },
  };
}

export async function registerAgent(params: {
  erc8004Address: string;
  agentName: string;
  conservatorAddress?: string;
  constitution?: Record<string, unknown>;
}): Promise<{ agentId: string; repId: number; tier: string }> {
  const { data: existing } = await db.from('repid_agents')
    .select('id').eq('erc8004_address', params.erc8004Address).single();
  if (existing)
    throw new Error(`[repid-engine] Already registered: ${params.erc8004Address}`);

  const { data: newAgent, error } = await db.from('repid_agents').insert({
    erc8004_address: params.erc8004Address,
    agent_name: params.agentName,
    conservator_address: params.conservatorAddress ?? null,
    constitution: params.constitution ?? {},
    current_repid: STARTING_REPID, tier: 'PROBATIONARY',
  }).select('id').single();

  if (error || !newAgent)
    throw new Error(`[repid-engine] Registration failed: ${error?.message}`);

  await db.from('repid_score_events').insert({
    agent_id: newAgent.id, event_type: 'GENESIS',
    delta: 0, repid_before: 200, repid_after: 200,
    ecosystem_need_weight: 1.0,
    eas_attestation_id: `eas-stub-genesis-${newAgent.id.slice(0,8)}`,
    metadata: {
      erc8004_address: params.erc8004Address,
      conservator: params.conservatorAddress ?? null,
      constitutionLoaded: Object.keys(params.constitution ?? {}).length > 0,
      easSchema: 'constitutional-compliance-v1',
    },
  });

  return { agentId: newAgent.id, repId: 200, tier: 'PROBATIONARY' };
}
