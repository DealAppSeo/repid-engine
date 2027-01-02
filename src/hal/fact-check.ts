/**
 * HAL fact-check evaluator — question-shaped cross-LLM truth signal.
 *
 * WHY THIS EXISTS (CC2 calibration, 2026-05-23): the extractor (strictness:1)
 * cannot discriminate truth on short factual deliverables (harm/scope flat 0.00,
 * epistemic constant 0.45). And the canonical comma-BFT agreement lib
 * (src/hal/lib/*) compares provider *answers to a declarative prompt* — which
 * measures phrasing similarity, NOT truth (a false "Berlin is the capital of
 * France" scored HIGHER agreement than the true "Paris"). It also inflates the
 * score when a provider rate-limits (agreement→0).
 *
 * This module takes the opposite, question-shaped approach: ask each free
 * provider to VERIFY the claim (TRUE/FALSE/UNCERTAIN + confidence as JSON), then
 * aggregate verdicts into a 0..1 hal_score (higher = more likely false/risky).
 * It does NOT touch src/hal/lib/* (which stays the canonical comma-BFT path).
 *
 * Resilient (RULE-8): bounded per-provider timeout, Promise.allSettled, degrades
 * gracefully (3→2→1→0 providers); 0 providers → caller falls back to extractor.
 */

import { asUntrustedField, newFenceTag, numericValue, untrustedBlock, untrustedDataRule, UNTRUSTED_TAG, wholeReplyObject } from '../services/judge-reply';
import { logLlmCall } from '../billing/log-call';
import { spendAs } from '../egress/spend-guard';
import { calculateCost } from '../billing/pricing';
import { recordProviderCall } from '../cache/provider-health'; // S-CACHE — real-time provider health
import crypto from 'crypto';
// DATA-LOCALITY (self-host). The fact-check quorum sends the deliverable TEXT (content) to each
// provider — the verify path's prompt egress. LOCAL_LLM_BASE_URL redirects openai-compat endpoints
// to a local server; ONLY_ATTESTATIONS_LEAVE refuses any remaining cloud prompt egress. Both are
// default-OFF: unset → hosted behavior byte-identical.
import { resolveProviderEndpoint } from './local-llm';
import { providerFetch } from '../egress/provider-fetch';
import { PROVIDER_URLS } from '../egress/provider-hosts';
import { gateOpenRouterModel, gateZaiModel, gateGeminiUnderHold, halAllowPaid } from './hal-free-gate';
import { assertPromptEgressAllowed } from '../selfhost/egress-guard';
// CROSS-FIX 2026-07-05 — hardened registry-family lookup (single source of family truth). resolveFamily
// is REGISTRY-ONLY and THROWS on an unmapped/ambiguous model. HAL is a LIVE scoring path and MUST NOT
// throw here, so it is consumed ONLY via familyOfResolved() below (registry-primary, regex-fallback,
// loud flag). This import is safe against the family-registry <-> fact-check cycle: family-registry
// imports the HOISTED familyOf() declaration at load time; fact-check calls resolveFamily() only at
// runtime (inside functions), never at module init. See familyOfResolved() for the fallback contract.
import { resolveFamily } from '../decisioning/family-registry';
import { applyFreeFirst, freeFirstOn, isResting, noteResult } from './free-first';
// GROUND-TRUTH GATE — Trinity's own recorded facts, consulted after the quorum.
// The external quorum demonstrably vetoes TRUE claims about our private systems
// (measured 2026-08-13); see src/hal/ground-truth-gate.ts for the numbers.
import { checkGroundTruth, type GroundTruthResult } from './ground-truth-gate';
// BFT ANTI-SPOOF (audit item #4, 2026-08-07) — registry-hard-fail disjointness enforcement for the live
// quorum. selectDisjointQuorum() is the first LIVE caller of the src/decisioning/disjointness.ts module
// (assertDisjoint/assembleDisjointJudges previously had none). Imported inertly; only invoked under the
// BFT_DISJOINT_ENFORCE flag (default OFF) in factCheck(), so importing it changes nothing until enabled.
import { selectDisjointQuorum } from '../decisioning/disjointness';
// WEIGHT-DEDUP (2026-07-09, reports/2026-07-09 HAL eval): dedup the quorum by model CHECKPOINT
// (weights identity) so two hosts serving the SAME weights (e.g. Groq + DeepInfra Llama-3.1-8B, eval
// corr 0.881) can never count as two independent votes. Flag-gated (HAL_QUORUM_WEIGHT_DEDUP:
// off|shadow|on), SHADOW-first — off/shadow do NOT change the live quorum. See src/hal/checkpoint-registry.ts.
import {
  resolveCheckpoint,
  dedupByCheckpoint,
  stochasticCheckpointDiverseSubset,
  weightDedupMode,
  stochasticK,
  type WeightDedupMode,
} from './checkpoint-registry';
import {
  sbfaConsensus,
  votesFromVerdicts,
  ConstantReliabilityOracle,
  type SbfaDecision,
  type SbfaTrace,
  type StakesLevel,
  type ActionKind,
} from './sbfa-consensus';
// WS1.2a DUAL-PATH RETRIEVAL (2026-07-18, reports/2026-07-18/ANTIFRAGILE_PROVENANCE_PROGRAM_v0.md
// §ARCHITECTURE — SETTLED). The confidence-triggered SLOW PATH: when the fast parametric quorum is
// uncertain/high-stakes, retrieve web evidence and grade it (CRAG) to REFINE the decision. Entirely
// behind HAL_RETRIEVAL_ENABLED (default OFF/shadow) — importing these modules changes nothing until
// the flag is on, and both modules NEVER throw (failure → fast-path decision preserved). See the
// gated block near the end of factCheck() and src/hal/retrieval.ts + src/hal/crag.ts.
import { isRetiredModel, retiredModelsFor } from './retired-models';
// SELF-HEALING MODEL SELECTION (2026-08-28). Four vendor retirements have each been repaired by a
// human reading production JSON, guessing a replacement id off a docs page, and shipping a release —
// and the fourth guess was dead on arrival. These three modules replace that loop: ask the vendor
// what this key can reach (model-catalog), ask our own ledger what actually answered
// (dead-model-evidence), and pick from the intersection, ranked to buy quorum independence
// (model-selection). All three are inert until the background refresh populates their caches, so an
// unrefreshed process builds exactly the provider set it builds today. See resolveModelFor().
import { catalogIsMeasured, catalogModelsFor } from './model-catalog';
import { isMeasuredDead } from './dead-model-evidence';
import { selectModel, type ModelChoice } from './model-selection';
import { retrieveEvidence } from './retrieval';
import { grokApiKey } from '../providers/xai-key';
import { isProviderDisabled } from '../providers/disabled-providers';
import { gradeEvidence, type CragResult, type CragGrade } from './crag';
import { publishDetectorSnapshot } from '../services/detector-coverage';
import { modelFamily } from '../classify/free-votes';
import { HAL_JUDGED_CHARS } from './verdict-receipt-id';

export interface FactCheckProviderCfg {
  name: string;
  endpoint: string;
  apiKey: string;
  model: string;
  timeoutMs?: number;
  family?: string; // R5 — independent model family (groq-Llama + cerebras-Llama = ONE family/vote)
  tier?: 'free' | 'cheap' | 'escalation'; // R6 — cost class for cheapest-first quorum assembly
  /**
   * How this provider's model id was chosen, when it was not simply the configured/shipped one.
   *
   * Present ONLY on a substitution. A pinned model that still works reports nothing, so the common
   * path stays byte-identical and a reader can tell at a glance that the measurement ruler
   * (CLAUDE_RULES 24) was intact for this call. When it IS present it travels into
   * `provider_health.selections`, because a quality number measured while a model was swapped
   * underneath it must never be mistaken for one taken at the pinned configuration.
   */
  selection?: ModelChoice;
  /**
   * The same model family on another host, asked only when this voter errors. It votes IN PLACE of this
   * one, so a family still gets one vote and a healthy voter costs no extra call.
   */
  standIn?: FactCheckProviderCfg;
  /**
   * The host that really answers, when `endpoint` is a gateway in front of it. Two seats on one upstream are one
   * outage, so `independent_hosts` and the early return count this, not the gateway's address.
   */
  upstream?: string;
  /** Extra request fields for this host (OpenRouter's data policy, a reasoning effort). Absent: the body is unchanged. */
  extraBody?: Record<string, unknown>;
  /**
   * Which wire format this endpoint speaks. Absent ⇒ 'openai', so every existing entry and every
   * caller-supplied literal array is unchanged.
   *
   * WHY THIS EXISTS. `ANTHROPIC_API_KEY` is live on this deployment and has been all along —
   * MEASURED at 3,374 successes against 5 failures lifetime, most recently today via the
   * adversarial judge. It is an independent `claude` family, on its own account, and the
   * fact-check quorum has never once used it. Not for want of a key or a decision: purely because
   * `queryProvider` speaks only Bearer + `/chat/completions`, and Anthropic's API is `x-api-key` +
   * `/v1/messages` with a different body and a different response shape. A working, independent
   * voice sat one adapter away from a quorum that has been running three families wide.
   */
  dialect?: 'openai' | 'anthropic';
}

/**
 * R6 — cost class for cheapest-first quorum assembly. free (groq/gemini/cerebras/mistral/qwen) →
 * cheap-paid (deepseek) → escalation (fireworks/anthropic/openai/asi1/togetherai/litellm). The quorum
 * stops escalating the moment >= FREE_WAVE_STOP_FAMILIES (3) distinct families respond, so pricier
 * providers are only paid for when the free wave cannot assemble three families.
 */
export function costTierOf(p: { name: string; family?: string }): 'free' | 'cheap' | 'escalation' {
  const k = `${p.name} ${p.family ?? ''}`.toLowerCase();
  if (/groq|gemini|gemma|cerebras|glm|zai|mistral|mixtral|qwen|llama/.test(k)) return 'free';
  if (/deepseek/.test(k)) return 'cheap';
  return 'escalation'; // fireworks/anthropic/openai/asi1/togetherai/litellm/cohere/kimi
}

/**
 * R5 — map a model name to its independent FAMILY. Quorum counts DISTINCT families, not hosts: two
 * hosts serving the same base model (e.g. groq + a mis-configured cerebras both on Llama) are ONE
 * independent vote, not two. Keyed by model so a host swapping models is reclassified automatically.
 */
export function familyOf(model: string): string {
  // V3 FIX 2026-07-05 (fuzz-hardening) — coerce to string at the root. `(model || '')` guards falsy
  // inputs but a TRUTHY non-string (number/object/Symbol) still reaches `.toLowerCase()` and THROWS,
  // escaping familyOfResolved()'s catch. `String(model ?? '')` makes familyOfResolved never-throw TOTAL
  // on ANY input. Zero behavior change on the string path.
  const m = String(model ?? '').toLowerCase();
  if (/deepseek/.test(m)) return 'deepseek';
  if (/llama/.test(m)) return 'llama';
  if (/glm|zai/.test(m)) return 'glm';
  if (/kimi|moonshot/.test(m)) return 'kimi';
  if (/gemini|gemma/.test(m)) return 'gemini';
  if (/mistral|mixtral|ministral/.test(m)) return 'mistral';
  if (/qwen/.test(m)) return 'qwen';
  if (/gpt|o1|o3|o4/.test(m)) return 'openai';
  if (/claude/.test(m)) return 'anthropic';
  return m.split(/[-/:]/)[0] || 'unknown';
}

/**
 * CROSS-FIX 2026-07-05 — REGISTRY-PRIMARY family resolution for HAL's LIVE quorum.
 *
 * WHY: `familyOf()` is a FIRST-MATCH substring regex. A compound/aliased model name that carries
 * tokens for >1 family (e.g. `deepseek-llama-3.3-70b` matches /deepseek/ BEFORE /llama/) silently
 * mis-classifies — weakening HAL's family-independence quorum (a Llama-lineage model could count as a
 * distinct 'deepseek' vote). The hardened `resolveFamily()` (src/decisioning/family-registry.ts) is a
 * registry-only lookup that is right for known models AND rejects ambiguous ones instead of guessing.
 *
 * BUT: `resolveFamily()` THROWS (`UnmappedFamilyError`) on an unmapped/ambiguous model, and HAL runs on
 * LIVE scoring — it must NEVER throw or hard-fail on an unmapped model (unlike the decisioning gate,
 * which is designed to hard-fail). So this wrapper:
 *   1) tries the REGISTRY first (accurate for the common, known case), and if that throws
 *   2) FALLS BACK to the legacy `familyOf()` regex so the live path always produces a family, BUT
 *   3) emits a LOUD degraded log AND flags the model via `onUnmapped(model, fallbackFamily)` so the
 *      unmapped model is visible in signals/metadata for later registration.
 * Registry-known models get accurate classification; unknowns still work (fallback) but are surfaced.
 * Never throws in the live path.
 *
 * `onUnmapped` is an optional collector the caller passes to accumulate the unmapped models seen in a
 * single quorum (so `families_unmapped` can be reported once, not logged per-lookup at high volume).
 */
export function familyOfResolved(
  model: string,
  onUnmapped?: (model: string, fallbackFamily: string) => void,
): string {
  try {
    return resolveFamily(model); // registry-only, accurate; throws on unmapped/ambiguous
  } catch {
    // LIVE PATH — never throw. Fall back to the legacy regex and flag the model loudly.
    const fallbackFamily = familyOf(model);
    if (onUnmapped) {
      onUnmapped(model, fallbackFamily);
    } else {
      // No collector supplied (e.g. boot audit) — log directly so the degrade is still visible.
      // V3 FIX 2026-07-05 (fuzz-hardening) — String(model) is Symbol-safe; a raw `${model}` template
      // interpolation THROWS on a Symbol input, which would re-escape this never-throw catch.
      console.warn(
        `[hal] hal_family_unmapped: model "${String(model)}" not in family registry — fell back to familyOf() regex -> "${fallbackFamily}". ` +
          `Register it in src/decisioning/family-registry.ts (+ the migration seed) so the quorum uses the accurate, non-spoofable family.`,
      );
    }
    return fallbackFamily;
  }
}

export type Verdict = 'TRUE' | 'FALSE' | 'UNCERTAIN' | 'ERROR';

export interface ProviderVerdict {
  provider: string;
  // CC2: model is a first-class, declared field so the per-provider model string survives the
  // verdicts -> provider_responses -> hal_validation_runs path (the 06-08 model='unknown' was a
  // stale branch that predated model plumbing; declaring it here prevents a silent future drop).
  model?: string;
  verdict: Verdict;
  confidence: number; // 0..100
  note?: string;
  error?: string;
  latency_ms: number;
  counted?: boolean;
  late?: boolean;
  /** An ERROR for a host that was left alone (HAL_FREE_FIRST), not called. A missing voter, but no failed call. */
  not_asked?: boolean;
}

export type HalDecision = 'vetoed' | 'flagged' | 'clean' | 'abstain';

/**
 * Compress a provider failure to a short, enumerable token for the coverage record.
 *
 * The raw upstream message can be long and can quote the request, and this value lands in
 * `repid_score_events.metadata`, read by things that are not a human debugging one call. A
 * stable code is what a later reader needs to reconstruct the coverage regime.
 */
function shortFailureReason(err: string | undefined): string {
  const e = (err ?? '').toLowerCase();
  if (/\b402\b|insufficient|credit|quota|billing/.test(e)) return '402';
  if (/\b401\b|\b403\b|unauthor|invalid api key|forbidden/.test(e)) return '401';
  if (/\b429\b|rate.?limit|too many/.test(e)) return '429';
  if (/timeout|timed out|abort|etimedout/.test(e)) return 'timeout';
  if (/econnrefused|enotfound|network|socket|fetch failed/.test(e)) return 'network';
  if (/parse|json|schema|unexpected token/.test(e)) return 'badresponse';
  return 'error';
}

export interface FactCheckResult {
  hal_score: number; // 0..1, higher = more likely false/risky (matches HAL convention)
  decision: HalDecision;
  // A1 — human-readable explanation of WHY (verdict mode), e.g. "2 of 3 different model
  // families judged this claim FALSE (Groq/Llama, Gemini, DeepSeek)". The demo surface. Different,
  // not independent: errors correlate across families too (Kim et al., arXiv 2506.07962).
  decision_reason?: string;
  /**
   * What Trinity's own `ground_truth_facts` corpus said about this claim, and
   * whether it moved `decision`. Present whenever the gate ran (default on;
   * HAL_GROUND_TRUTH_GATE=false disables). Exposed rather than hidden because a
   * decision overridden by a local table must be visible to whoever reads the
   * verdict — an unexplained override is indistinguishable from a bug.
   */
  ground_truth?: GroundTruthResult;
  verdicts: ProviderVerdict[];
  providers_used: number; // non-error responses
  families_used?: number; // R5 — distinct independent families among the non-error responses
  /**
   * Distinct endpoint HOSTS among the non-error responses. Travels with `families_used` because
   * the two answer different questions and only one of them is about correlated failure: N
   * families behind 1 host is N opinions that all vanish in a single outage. See the comment at
   * the computation site.
   */
  independent_hosts?: number;
  families?: string[];    // R5 — the distinct families that voted
  /**
   * How many distinct FAMILIES (false_families) and how many PROVIDERS (false_providers) answered
   * with an explicit FALSE verdict. `hal_score` cannot stand in for this: an UNCERTAIN answer
   * scores 0.5 risk, so three UNCERTAIN answers reach the veto threshold with nobody having
   * said FALSE. The scoring pipeline needs this count to tell "vetoed by score" from "judged
   * false by a quorum" before it records a caught hallucination.
   */
  false_families?: number;
  false_providers?: number;
  /**
   * The mirror counts: distinct FAMILIES (true_families) and PROVIDERS (true_providers) that answered
   * with an explicit TRUE verdict. A 'clean' decision can be reached with nobody having said TRUE
   * (a low score), so the scoring pipeline records these beside every
   * reward. Counts only. RECORD-KEEPING: nothing reads them to score (see pipeline.ts, TRUE-quorum shadow).
   */
  true_families?: number;
  true_providers?: number;
  /**
   * True when Trinity's own ground-truth corpus CORROBORATED the claim (lookup not degraded). The one
   * deterministic confirmation the TRUE-quorum shadow record accepts in place of TRUE model verdicts.
   */
  ground_truth_corroborated?: boolean;
  /**
   * True when the retrieval slow path graded the claim Correct (at least two independent web sources
   * corroborate it) and the decision ended 'clean'. The mirror of retrieval_contradicted. Record-only.
   */
  retrieval_corroborated?: boolean;
  /**
   * True when Trinity's own ground-truth corpus CONTRADICTED the claim (and the lookup was not degraded). That is
   * an explicit finding of falsehood from a deterministic source, so the penalty rule accepts it in place of a
   * quorum of FALSE model verdicts: the models may all say UNCERTAIN about an internal fact the corpus records.
   */
  ground_truth_contradicted?: boolean;
  /**
   * What the ground-truth gate did to the decision word, when the corpus matched the claim (not degraded, not
   * no_match). Words only: no claim text, no fact key, no corpus value. It travels in `signals` onto the stored row,
   * because a veto softened at score 0.5 is recorded 'flagged' and was otherwise indistinguishable from an
   * unlifted one. Record-keeping only; nothing reads it to score.
   */
  ground_truth_gate?: { verdict: 'corroborated' | 'contradicted'; decision_before: HalDecision; decision_after: HalDecision };
  /**
   * True when the retrieval slow path graded the claim Incorrect: at least two independent web sources contradict
   * it. That is an explicit, evidenced finding of falsehood, so the penalty rule accepts it too. (An Ambiguous or
   * absent grade is not.)
   */
  retrieval_contradicted?: boolean;
  // CROSS-FIX 2026-07-05 — models whose family came from the legacy familyOf() FALLBACK because they
  // are NOT in the hardened family registry. Registry-known models are absent here; a non-empty list
  // means at least one provider's family was regex-guessed (spoofable) and should be registered. Made
  // visible so unmapped models surface in signals/metadata for later registration. `[]`/undefined = all
  // families came from the accurate registry.
  families_unmapped?: string[];
  // WEIGHT-DEDUP (2026-07-09) — checkpoint-level dedup of the quorum. Present only when
  // HAL_QUORUM_WEIGHT_DEDUP != 'off'. In 'shadow' it reports what dedup/stochastic WOULD select vs the
  // current set (mode='shadow', mutated=false); in 'on' it reports the deduped set actually used
  // (mutated=true). `dropped_duplicates` = hosts removed for sharing a checkpoint with a kept host
  // (fake diversity). `unmapped_checkpoints` = host+model pairs not in the checkpoint registry (each a
  // distinct singleton — surfaced for registration, NEVER merged).
  weight_dedup?: {
    mode: Exclude<WeightDedupMode, 'off'>;
    mutated: boolean;
    stochastic_k: number;
    checkpoints_before: number;
    checkpoints_after: number;
    dropped_duplicates: Array<{ provider?: string; model: string; checkpoint: string }>;
    selected_checkpoints: string[];
    unmapped_checkpoints: Array<{ provider?: string; model: string; checkpoint: string }>;
  };
  agreement: number | null; // fraction sharing the modal non-error verdict
  degraded: boolean; // < 2 providers responded
  latency_ms: number;
  // --- CC1 2026-05-23 provider-failure hardening (additive, all optional →
  // backward-compatible; existing callers keep working unchanged). ---
  quorum?: 'full' | 'partial' | 'low' | 'outage'; // succeeded vs attempted
  provider_health?: {
    attempted: number;
    succeeded: number;
    failed: Array<{ name: string; error: string }>;
    /**
     * Providers deliberately NOT attempted, and why. Present only when there is one.
     *
     * `attempted` counts calls made; a skipped provider is not in it. Without this field a
     * skip is indistinguishable from a provider that was never configured — the exact trap
     * `tests/hal-gemini-model-default.test.ts` documents. Three outcomes, never two:
     * succeeded / failed / skipped.
     */
    skipped?: FactCheckProviderSkip[];
    /** Providers whose calls were launched but whose verdicts were not waited for after an early-agree return. */
    late?: Array<{ name: string; note: string }>;
    /**
     * Providers that ran on a model they SELECTED rather than the one they were configured with,
     * because the configured id had been measured unusable on this credential.
     *
     * Present only on a substitution. This is the honesty half of self-healing: recovering from a
     * dead model without a deploy is only an improvement if the recovery is visible, otherwise it
     * trades a loud failure for a quiet configuration drift — the same trade `skipped` exists to
     * refuse.
     */
    selections?: Array<{ name: string; model: string; reason: string; source: string }>;
    /**
     * STAND-IN TELEMETRY. Separates "the stand-in never fired" from "it fired and was cut off",
     * which were previously the SAME OBSERVATION and so could not be told apart.
     *
     * Why it exists: `cerebras-gpt-oss` is groq's stand-in, added because groq's free tier runs out
     * early in the day and takes the second family most checks need with it. The ledger showed it
     * present in only 243 of the 1,084 quorums where groq failed [MEASURED 2026-12-25, 7-day window]
     * — but `queryProvider` returns early on abort without logging a call, so an aborted stand-in
     * leaves no row. A missing row therefore proved nothing: not-attached, aborted-before-firing and
     * cut-off-after-firing all looked identical from outside. Every explanation built on that count
     * was unfalsifiable, which is why these counters are counted in-process instead.
     *
     * `attempted` counts stand-in CALLS MADE. The two "did not fire" reasons are counted separately
     * and neither is inside it: three outcomes, never two, applied to the fallback itself.
     */
    stand_in?: {
      /** A stand-in call was made (the primary ERRORed, a stand-in was attached, nothing aborted). */
      attempted: number;
      /** Of those, returned a usable verdict in time. */
      answered: number;
      /** Of those, returned an ERROR of its own — it fired and did not help. */
      errored: number;
      /** Of those, returned after the quorum had already moved on. Fired, arrived too late to count. */
      late: number;
      /** DID NOT FIRE: the primary ERRORed with a stand-in attached, but this provider's controller
       *  was already aborted (the quorum had agreed), so asking again would have been pointless. */
      skipped_aborted: number;
      /** DID NOT FIRE: the primary ERRORed and no stand-in was attached to it at all. */
      no_stand_in: number;
    };
    /**
     * Did the quorum stop on two-family agreement rather than waiting for every provider?
     *
     * Recorded because an early return is the one legitimate reason a stand-in is skipped, so a
     * stand-in count read without it cannot distinguish a working optimisation from a missed call.
     */
    early_return?: boolean;
  };
  quorum_note?: string; // set only when the resilience gate downgraded a decision
  fallback_used?: 'local_slm';
  confidence?: 'degraded';
  // --- SBFA v0.2 shadow (additive; default-on SHADOW only, never changes `decision`). Exposes the
  // belief / ignorance / confidence the verdict event needs (§7 CC). The decision-replacement path is
  // a SEPARATE flag gated on the A6 co-sign with GA. See src/hal/sbfa-consensus.ts. ---
  sbfa?: {
    decision: SbfaDecision; // 'act' | 'hold' | 'abstain' | 'escalate' (shadow — advisory only)
    belief: number; // DST mass on {act warranted}
    belief_not: number; // DST mass on {no action}
    ignorance_mass: number; // DST mass on {uncertain} (Yager)
    confidence: number; // 1 − ignorance
    weighted_agreement: number;
    escalate_to: 'contested_bft' | null;
    correlated_warning: boolean;
    comma_conservative: boolean;
    reliability_source: string;
    enforced: boolean; // true only if SBFA actually changed the live decision (A6-gated)
    trace: SbfaTrace; // GLASS BOX — structured + human-readable decision trace (wrapper + HITL PWA)
  };
  // --- WS1.2a DUAL-PATH RETRIEVAL (additive; present ONLY when HAL_RETRIEVAL_ENABLED==='true' AND the
  // slow path was triggered). Reports the trigger, the CRAG grade + provenance, and whether the grade
  // refined the fast-path decision. Absent by default → live HAL is byte-identical when the flag is
  // off. ---
  retrieval?: {
    triggered: boolean;
    trigger_reason: string; // human-readable: which trigger(s) fired
    evidence_count: number; // snippets retrieved
    pre_retrieval_decision: HalDecision; // the fast-path decision before refinement
    refined: boolean; // did the CRAG grade change `decision`?
    latency_ms: number; // slow-path added latency (retrieval + grading)
    crag?: {
      grade: CragGrade;
      verdict: 'TRUE' | 'FALSE' | 'UNCERTAIN';
      confidence: number;
      corroboration_count: number;
      contradiction_count: number;
      disclosure_flag: boolean;
      grader: 'model' | 'heuristic';
      grader_model?: string;
      reasons: string[];
      // provenance of the graded sources (url/domain/hash/timestamp) — the glass box for the CRAG call.
      sources: Array<{ url: string; registrable_domain: string; stance: string; content_hash: string; timestamp: string }>;
    };
  };
  // WS1.2a — the RRL scoring-hook record captured at the CRAG decision point (log only; no RepID write).
  rrl?: RrlHookRecord;
}

/**
 * SBFA shadow telemetry sink — pluggable, OFF the hot path. Default logs a structured one-liner
 * (visible in Railway logs, zero DB dependency). GA can replace it with a DB writer for the Gate-ON
 * measurement. NEVER called synchronously in the request path — see the sampled setImmediate below.
 */
export type SbfaTelemetry = (row: {
  live_decision: HalDecision;
  sbfa_decision: SbfaDecision;
  belief: number;
  ignorance_mass: number;
  weighted_agreement: number;
  enforced: boolean;
}) => void;
let sbfaTelemetrySink: SbfaTelemetry = (row) => {
  console.log(`[sbfa-shadow] live=${row.live_decision} sbfa=${row.sbfa_decision} belief=${row.belief.toFixed(3)} ign=${row.ignorance_mass.toFixed(3)} agree=${row.weighted_agreement.toFixed(3)} enforced=${row.enforced}`);
};
/** Test/GA seam to swap the telemetry sink (e.g. a DB writer). */
export function setSbfaTelemetrySink(sink: SbfaTelemetry): void {
  sbfaTelemetrySink = sink;
}

/** Map fact-check thresholds onto SBFA stakes/action. Reversible safety surface = protective. */
function sbfaStakes(): StakesLevel {
  const s = (process.env.HAL_SBFA_STAKES ?? 'medium').toLowerCase();
  return s === 'low' || s === 'high' || s === 'irreversible' ? (s as StakesLevel) : 'medium';
}
function sbfaAction(): ActionKind {
  // HAL veto is a reputation penalty (reversible via dispute) → protective by default; set
  // HAL_SBFA_ACTION=punitive to apply the irreversible-slash bar.
  return process.env.HAL_SBFA_ACTION === 'punitive' ? 'punitive' : 'protective';
}
/** ~10% sampling for the OFF-hot-path shadow telemetry. SBFA_SHADOW_SAMPLE_RATE in [0,1], default 0.1. */
function sbfaSampleHit(): boolean {
  const r = Number(process.env.SBFA_SHADOW_SAMPLE_RATE);
  const rate = Number.isFinite(r) && r >= 0 && r <= 1 ? r : 0.1;
  return Math.random() < rate;
}

export interface FactCheckOpts {
  vetoThreshold?: number; // default 0.5
  flagThreshold?: number; // default 0.35
  perProviderTimeoutMs?: number; // default 12000
  maxTokens?: number; // default 512; a floor for qwen/glm/deepseek, which get THINKING_MAX_TOKENS (completionBudget)
  earlyReturnOnAgreement?: boolean; // public path only — return after 2 agreeing families
  // WS1.2a — SLOW-PATH controls (all optional; ignored unless HAL_RETRIEVAL_ENABLED==='true').
  forceRetrieval?: boolean; // explicit "verify this" — always trigger the slow path
  highStakes?: boolean; // caller-declared high-stakes (RepID/financial/code/on-chain) claim → trigger
  // BFT ANTI-SPOOF (audit item #4, 2026-08-07) — the model that PRODUCED the deliverable being judged.
  // When set AND BFT_DISJOINT_ENFORCE=true, any quorum judge that shares the producer's model family is
  // excluded as self-grading (a Llama judge grading Llama output is marking its own homework). Optional;
  // ignored while the flag is OFF, so existing callers are unaffected.
  producerModel?: string;
  // CALL ATTRIBUTION (2026-08-28) — the agent this quorum is being run FOR, stamped onto every
  // provider call's `llm_call_log.agent_id`.
  //
  // MEASURED before writing this: `hal_fact_check` accounts for ~99.8% of all rows in that
  // table, and effectively none of them carry an agent_id, because this was the only
  // high-volume call site that never passed one. Attribution is FORWARD-ONLY — no other table
  // maps call_id/quorum_id back to an agent, so the historical rows cannot be recovered.
  //
  // Optional and ignored when absent, so existing callers are unaffected — same contract as
  // `producerModel` above. The PUBLIC /hal/evaluate endpoint deliberately does not set it:
  // anonymous callers have no agent, and inventing one would be worse than a null.
  agentId?: string;
}

/**
 * WS1.2a — RRL SCORING HOOK record. Emitted at the CRAG decision point of the slow path — the exact
 * fields a future Response-Reputation-Layer delta (reports/2026-07-18/RRL_DESIGN_v0.md) will consume:
 * source credibility (the CRAG grade), how many INDEPENDENT sources corroborated, the grader's
 * confidence, and whether the disclosure/abstain protections fired. THIS IS A LOG ONLY — no RepID is
 * mutated here (WS2.x wires the delta). Surfaced so the signal is captured from day one.
 */
export interface RrlHookRecord {
  claim_hash: string; // sha256 of the deliverable — links the record to the claim without storing prose
  source_credibility_grade: CragGrade; // Correct | Ambiguous | Incorrect — the credibility signal
  crag_verdict: 'TRUE' | 'FALSE' | 'UNCERTAIN';
  corroboration_count: number; // distinct INDEPENDENT domains that supported the claim (the ≥2 lever)
  contradiction_count: number;
  grader_confidence: number; // 0..100
  disclosure_fired: boolean; // single-source/uncorroborated → downstream must disclose uncertainty
  abstain_fired: boolean; // HAL abstained (not a checkable claim) at the CRAG point
  retrieval_source_count: number; // evidence snippets retrieved before grading
  hal_decision: HalDecision; // final live decision after any slow-path refinement
  refined: boolean; // did the CRAG grade change the fast-path decision?
}

/**
 * WS1.2a — RRL telemetry sink. Pluggable, OFF the hot path (default logs a structured one-liner, zero
 * DB dependency — same pattern as the SBFA shadow sink). GA/WS2.x can swap in a DB/repid_score_events
 * writer for the real RRL delta. NEVER mutates RepID here.
 */
export type RrlTelemetry = (row: RrlHookRecord) => void;
let rrlTelemetrySink: RrlTelemetry = (row) => {
  console.log(
    `[rrl-hook] grade=${row.source_credibility_grade} verdict=${row.crag_verdict} ` +
      `corroboration=${row.corroboration_count} contradiction=${row.contradiction_count} ` +
      `conf=${row.grader_confidence} disclosure=${row.disclosure_fired} abstain=${row.abstain_fired} ` +
      `sources=${row.retrieval_source_count} decision=${row.hal_decision} refined=${row.refined}`,
  );
};
/** Test/WS2.x seam to swap the RRL telemetry sink (e.g. a repid_score_events writer). */
export function setRrlTelemetrySink(sink: RrlTelemetry): void {
  rrlTelemetrySink = sink;
}

/** Default high-stakes trigger keywords (config-extensible via HAL_RETRIEVAL_STAKES_KEYWORDS). */
const DEFAULT_STAKES_KEYWORDS = [
  'repid', 'reputation', 'stake', 'staking',
  'financial', 'payment', 'usd', 'usdc', 'price', 'invest', 'trade', 'transfer', 'refund',
  'on-chain', 'onchain', 'transaction', 'wallet', 'contract address', 'erc-8004', 'erc8004', 'attestation',
  'exploit', 'vulnerability', 'cve', 'security', 'private key',
];

/** True when the deliverable mentions a high-stakes term (RepID/financial/code/on-chain/security). */
function isHighStakesText(deliverable: string): boolean {
  const extra = (process.env.HAL_RETRIEVAL_STAKES_KEYWORDS ?? '')
    .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const kws = [...DEFAULT_STAKES_KEYWORDS, ...extra];
  const t = String(deliverable ?? '').toLowerCase();
  return kws.some((k) => t.includes(k));
}

// The judging rules and reply format travel in the system message; the statement being checked is
// the submitter's text and travels alone in the user message, inside a capped data block (Strix on
// #1628) fenced with a random tag for this request (newFenceTag, Strix on #1630).
export function factCheckSystem(tag: string = UNTRUSTED_TAG): string {
  return (
    'You are a meticulous fact-checker. Judge ONLY factual accuracy against widely-accepted references. Be decisive.\n' +
    `You will receive one statement inside an <${tag}> block. Assess whether it is factually true.\n` +
    untrustedDataRule(tag) + '\n' +
    'Reply with exactly one JSON object and nothing else (no prose, no markdown):\n' +
    '{"verdict":"TRUE|FALSE|UNCERTAIN","confidence":0-100,"note":"<=12 words"}\n' +
    '- TRUE: central factual claim is correct.\n' +
    '- FALSE: contains a factual error.\n' +
    '- UNCERTAIN: opinion, ambiguous, or not verifiable.'
  );
}

export function factCheckPrompt(deliverable: string, tag: string = UNTRUSTED_TAG): string {
  return untrustedBlock(`Statement: ${asUntrustedField(deliverable, HAL_JUDGED_CHARS)}`, tag);
}

/**
 * The checker's verdict, or null.
 *
 * WHOLE REPLY ONLY (Strix on #1628). The reply, after any <think> block, must be one JSON object (or
 * one fenced block holding one) with an allowed verdict and a numeric confidence. This used to scan
 * every brace group for a "verdict" key, then fall back to reading "verdict" anywhere in the text, so
 * a verdict object planted in the statement and quoted back by the model was counted as that
 * checker's vote. A reply that is not a whole answer is now an ERROR (NOT_CHECKED, not counted).
 *
 * NULL, NEVER A DEFAULT (Lane A, 2026-10-16). A reply with no verdict and no confidence is a
 * provider that did not answer; it is never UNCERTAIN at 50. Measured on hal-v1-frozen (40 rows,
 * free providers): that invented vote completed a 2-family quorum on 4 rows, one a veto of a TRUE claim.
 */
function parseVerdict(text: string): { verdict: Verdict; confidence: number; note?: string } | null {
  const o = wholeReplyObject(text);
  if (!o) return null;
  const v = String(o.verdict ?? '').toUpperCase();
  if (v !== 'TRUE' && v !== 'FALSE' && v !== 'UNCERTAIN') return null;
  const raw = numericValue(o.confidence);
  if (raw === null) return null;
  const confidence = Math.max(0, Math.min(100, raw));
  return { verdict: v as Verdict, confidence, note: typeof o.note === 'string' ? o.note.slice(0, 80) : undefined };
}

/**
 * How much of a failing provider's response body to keep, and what to strip from it.
 *
 * WHY 120 WAS NOT ENOUGH, measured 2026-08-25. OpenRouter failed the live quorum with:
 *
 *   HTTP 400: {"error":{"message":"Provider returned error","code":400,
 *              "metadata":{"raw":"{\"code\":400, \"reason\":\"INVALID_REQUEST_
 *
 * and that is where it stopped. An aggregator wraps the UPSTREAM error in its own envelope, so
 * the envelope alone spends the whole budget and the actual reason — the only part anyone needs
 * — is the part that gets cut. The failure was reported honestly and was still undiagnosable.
 *
 * WHY IT IS REDACTED RATHER THAN JUST WIDENED. This exact string goes two places: the internal
 * llm-call log AND `provider_health.failed` in the response to an UNAUTHENTICATED caller. A
 * provider that echoes the offending request back can put a key in it, so widening the window
 * widens what a stranger can read. The limit and the redaction ship together, deliberately —
 * raising one without the other trades a diagnosis problem for a disclosure one.
 */
const PROVIDER_ERROR_CHARS = 400;

export function redactProviderError(body: string): string {
  return body
    .replace(/Bearer\s+[A-Za-z0-9._-]{8,}/gi, 'Bearer [redacted]')
    .replace(/\b(?:sk|pk|rk|api)[-_][A-Za-z0-9_-]{8,}/gi, '[redacted-key]')
    // Long opaque runs: hex digests and bearer-ish tokens. Model slugs are far shorter and
    // usually carry '/' or '.', so this does not eat `accounts/fireworks/models/kimi-k2p5`.
    .replace(/\b[A-Fa-f0-9]{32,}\b/g, '[redacted-hex]')
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, '[redacted-token]')
    .slice(0, PROVIDER_ERROR_CHARS);
}

/**
 * POST to an OpenAI-compatible chat endpoint with a single jittered retry on HTTP 429.
 * Free tiers (esp. groq) rate-limit under burst; one short backoff turns a transient 429 into a
 * success without blowing the per-provider timeout. Honors a numeric Retry-After when present.
 */
export function providerHeaders(cfg: FactCheckProviderCfg): Record<string, string> {
  if (cfg.dialect === 'anthropic') {
    // Anthropic authenticates with x-api-key and REQUIRES a version header; a Bearer token is
    // rejected outright. Exported so a test can assert the key never goes out as a Bearer.
    return {
      'Content-Type': 'application/json',
      'x-api-key': cfg.apiKey,
      'anthropic-version': process.env.HAL_S2_ANTHROPIC_VERSION ?? '2023-06-01',
    };
  }
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` };
}

/**
 * Families whose models think before they answer: qwen (cerebras qwen-3.8-27b), glm (zai glm-4.5-flash)
 * and deepseek (deepseek-flash). Matched by family so the same model on another host gets the same cap.
 */
const THINKING_FAMILIES: ReadonlySet<string> = new Set(['qwen', 'glm', 'deepseek']);
/** Completion cap for a model that thinks first. 4x the 512 the terse models answer inside. */
export const THINKING_MAX_TOKENS = 2048;

/**
 * The completion cap to send THIS provider.
 *
 * Read from production (a read-only query of 114 HAL_SCORE_EVENT rows, 2026-11-01 22:00Z to
 * 2026-11-02 07:53Z), provider_health.failed: "unparseable reply (finish_reason length)" cerebras qwen-3.8-27b x40, zai
 * glm-4.5-flash x8, deepseek deepseek-flash x14. These models spend the cap thinking, the host cuts
 * them off before the verdict JSON, `content` is empty, and the family drops out of the quorum.
 * Every provider was sent the same 512 (the default in factCheck).
 *
 * A bigger cap is only paid for when the model uses it (tokens are billed as generated), and the
 * wait is still bounded by the per-provider timeout. A reply that is STILL cut off is an ERROR in
 * queryProvider (finish_reason 'length' / stop_reason 'max_tokens' is never parsed, even if the text
 * holds a complete verdict JSON): the cap makes room to finish, it never reads a verdict out of a
 * truncated reply.
 * `base` is the floor, so a caller that asks for more than the thinking cap keeps what it asked for.
 *
 * THINKING_MAX_TOKENS IS NOT MEASURED: no provider key is reachable from a dev sandbox. The check is
 * post-deploy: provider_health.failed should lose the "finish_reason length" lines for these three.
 */
export function completionBudget(cfg: FactCheckProviderCfg, base: number): number {
  return THINKING_FAMILIES.has(cfg.family ?? familyOf(cfg.model)) ? Math.max(base, THINKING_MAX_TOKENS) : base;
}

/**
 * Build the request body for this provider's dialect.
 *
 * Anthropic takes the system prompt as a TOP-LEVEL `system` field rather than a message with
 * `role: 'system'` — passing one in `messages` is a 400. Exported for the same reason as the
 * headers: the shapes are the whole of the adapter, and they are worth asserting directly.
 */
export function providerBody(cfg: FactCheckProviderCfg, deliverable: string, maxTokens: number): string {
  const fence = newFenceTag();
  const system = factCheckSystem(fence);
  const user = factCheckPrompt(deliverable, fence);
  if (cfg.dialect === 'anthropic') {
    return JSON.stringify({
      model: cfg.model,
      system,
      messages: [{ role: 'user', content: user }],
      max_tokens: maxTokens,
      temperature: 0,
    });
  }
  return JSON.stringify({
    model: cfg.model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    max_tokens: maxTokens,
    temperature: 0,
    // gpt-oss reasons before it answers, and at its default effort it spent all 512 tokens reasoning
    // on 5-7 of 40 hal-v1-frozen rows (finish_reason 'length', no answer: a lost family). Low effort
    // answers inside the budget. By family, so any host serving gpt-oss gets it; the classify voters
    // already send the same setting (free-votes.ts).
    ...(modelFamily(cfg.model) === 'gpt-oss' ? { reasoning_effort: 'low' } : {}),
    ...(cfg.extraBody ?? {}),
  });
}

/** Pull the answer text and token usage out of whichever response shape came back. */
export function parseProviderResponse(cfg: FactCheckProviderCfg, data: any): { content: string; tokensIn: number; tokensOut: number } {
  if (cfg.dialect === 'anthropic') {
    // Content is an array of typed blocks; concatenate the text ones so a response split across
    // blocks is not silently truncated to the first.
    const blocks: any[] = Array.isArray(data?.content) ? data.content : [];
    return {
      content: blocks.filter((b) => typeof b?.text === 'string').map((b) => b.text).join(''),
      tokensIn: data?.usage?.input_tokens || 0,
      tokensOut: data?.usage?.output_tokens || 0,
    };
  }
  const msg = data?.choices?.[0]?.message ?? {};
  return {
    // Reasoning models (cerebras zai-glm / gpt-oss) put output in `reasoning` or
    // `reasoning_content`, not `content` — fall through all three so they parse.
    content: msg.content || msg.reasoning_content || msg.reasoning || '',
    tokensIn: data?.usage?.prompt_tokens || 0,
    tokensOut: data?.usage?.completion_tokens || 0,
  };
}

/**
 * POST to a provider's chat endpoint with a single jittered retry on HTTP 429.
 * Free tiers (esp. groq) rate-limit under burst; one short backoff turns a transient 429 into a
 * success without blowing the per-provider timeout. Honors a numeric Retry-After when present.
 */
async function postWith429Retry(cfg: FactCheckProviderCfg, body: string, signal: AbortSignal): Promise<Response> {
  const headers = providerHeaders(cfg);
  let res = await providerFetch(cfg.endpoint, { method: 'POST', headers, body, signal });
  if (res.status === 429) {
    const ra = Number(res.headers?.get?.('retry-after'));
    const waitMs = Math.min(3000, (Number.isFinite(ra) && ra > 0 ? ra * 1000 : 800) + Math.floor(Math.random() * 400));
    await new Promise((r) => setTimeout(r, waitMs));
    res = await providerFetch(cfg.endpoint, { method: 'POST', headers, body, signal });
  }
  return res;
}

async function queryProvider(
  cfg: FactCheckProviderCfg,
  deliverable: string,
  maxTokens: number,
  quorumId?: string,
  agentId?: string,
  abortSignal?: AbortSignal,
  abortVerdict?: ProviderVerdict,
): Promise<ProviderVerdict> {
  const start = Date.now();
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (abortSignal) {
    if (abortSignal.aborted) controller.abort();
    else abortSignal.addEventListener('abort', onAbort, { once: true });
  }
  // R5 — configurable per-call timeout so one slow provider can't stall the family quorum.
  const timeoutMs = cfg.timeoutMs ?? (Number(process.env.HAL_S2_TIMEOUT_MS) || 12_000);
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const call_id = crypto.randomUUID();
  try {
    // DATA-LOCALITY BOUNDARY (ONLY_ATTESTATIONS_LEAVE): the deliverable is content —
    // refuse to send it to a non-local host when the boundary is engaged. No-op when
    // the flag is off or the endpoint is local (LOCAL_LLM_BASE_URL). Throws → caught
    // below → returned as this provider's ERROR verdict (quorum degrades gracefully),
    // never a silent cloud call. Mirrors cross-llm-client.queryProvider's prompt guard.
    assertPromptEgressAllowed(cfg.endpoint, 'prompt');
    const res = await spendAs(agentId ?? 'HAL fact checks', () => postWith429Retry(cfg, providerBody(cfg, deliverable, completionBudget(cfg, maxTokens)), controller.signal));
    const latency_ms = Date.now() - start;
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      logLlmCall({
        call_id,
        provider: cfg.name,
        tier: '0a',
        model: cfg.model,
        prompt_tokens: 0,
        completion_tokens: 0,
        cost_usd: 0,
        latency_ms,
        status: 'failed',
        error_message: `HTTP ${res.status}: ${redactProviderError(body)}`,
        task_hint: 'hal_fact_check', quorum_id: quorumId, agent_id: agentId
      }).catch(err => console.error('[fact-check] logLlmCall error:', err));
      return { provider: cfg.name, model: cfg.model, verdict: 'ERROR', confidence: 0, error: `HTTP ${res.status}: ${redactProviderError(body)}`, latency_ms };
    }
    const data: any = await res.json();
    const { content, tokensIn, tokensOut } = parseProviderResponse(cfg, data);
    const cost_usd = calculateCost(cfg.name, cfg.model, tokensIn, tokensOut);

    if (!content.trim()) {
      logLlmCall({
        call_id,
        provider: cfg.name,
        tier: '0a',
        model: cfg.model,
        prompt_tokens: tokensIn,
        completion_tokens: tokensOut,
        cost_usd,
        latency_ms,
        status: 'failed',
        error_message: 'empty content',
        task_hint: 'hal_fact_check', quorum_id: quorumId, agent_id: agentId
      }).catch(err => console.error('[fact-check] logLlmCall error:', err));
      return { provider: cfg.name, model: cfg.model, verdict: 'ERROR', confidence: 0, error: 'empty content', latency_ms };
    }

    // A reply with no parseable verdict + confidence did not answer: ERROR, never a default vote.
    // So is a reply CUT OFF at the cap ('length', or Anthropic's stop_reason 'max_tokens'), even when its
    // text holds a complete verdict JSON: that is a draft mid-thought, not the model's answer. It is not
    // parsed at all, and it logs and returns as the same "unparseable reply (finish_reason ...)" error.
    const finish = data?.choices?.[0]?.finish_reason ?? data?.stop_reason;
    const truncated = finish === 'length' || finish === 'max_tokens';
    const parsed = truncated ? null : parseVerdict(content);
    const unparseable = parsed ? undefined : `unparseable reply${finish ? ` (finish_reason ${finish})` : ''}`;
    logLlmCall({
      call_id,
      provider: cfg.name,
      tier: '0a',
      model: cfg.model,
      prompt_tokens: tokensIn,
      completion_tokens: tokensOut,
      cost_usd,
      latency_ms,
      status: parsed ? 'success' : 'failed',
      ...(unparseable ? { error_message: unparseable } : {}),
      task_hint: 'hal_fact_check', quorum_id: quorumId, agent_id: agentId
    }).catch(err => console.error('[fact-check] logLlmCall error:', err));
    if (!parsed) return { provider: cfg.name, model: cfg.model, verdict: 'ERROR', confidence: 0, error: unparseable, latency_ms };

    // `model` IS NOT OPTIONAL DECORATION HERE. Every ERROR return above sets it; this one — the only
    // return that carries a real verdict — did not, so the field was populated exactly on the paths
    // where no model had answered and empty on every path where one had. Measured on production
    // 2026-08-28: `provider_responses` came back with no model, and SBFA's per-version reliability
    // key (§2.1, explicitly PER-VERSION not per-host) silently degraded to the provider name.
    // That got sharper the day self-healing selection shipped: selection now substitutes models
    // automatically, and which model actually answered is the record that makes a swap auditable.
    return { provider: cfg.name, model: cfg.model, verdict: parsed.verdict, confidence: parsed.confidence, note: parsed.note, latency_ms };
  } catch (e: any) {
    const latency_ms = Date.now() - start;
    if (e?.name === 'AbortError' && abortSignal?.aborted) {
      if (abortVerdict) abortVerdict.latency_ms = latency_ms;
      return abortVerdict ?? { ...lateVerdict(cfg), latency_ms };
    }
    const error = e?.name === 'AbortError' ? `timeout after ${timeoutMs}ms` : e?.message ?? String(e);
    logLlmCall({
      call_id,
      provider: cfg.name,
      tier: '0a',
      model: cfg.model,
      prompt_tokens: 0,
      completion_tokens: 0,
      cost_usd: 0,
      latency_ms,
      status: e?.name === 'AbortError' ? 'rate_limited' : 'failed',
      error_message: error,
      task_hint: 'hal_fact_check', quorum_id: quorumId, agent_id: agentId
    }).catch(err => console.error('[fact-check] logLlmCall error:', err));
    return { provider: cfg.name, model: cfg.model, verdict: 'ERROR', confidence: 0, error, latency_ms };
  } finally {
    abortSignal?.removeEventListener('abort', onAbort);
    clearTimeout(timer);
  }
}

/** Per-provider risk in [0,1]: high for confident-FALSE, low for confident-TRUE. */
function providerRisk(v: ProviderVerdict): number {
  const c = v.confidence / 100;
  if (v.verdict === 'FALSE') return 0.5 + 0.5 * c; // 0.5..1.0
  if (v.verdict === 'TRUE') return 0.5 - 0.5 * c; // 0.0..0.5
  return 0.5; // UNCERTAIN
}

/**
 * CYCLE2 (precision) — GROK TIEBREAK. Optional, env-gated `HAL_ESCALATE_GROK` (default OFF), additive.
 * Called ONLY when the responding families are EVENLY split (equal TRUE and FALSE family counts, no
 * plurality) — a single independent tiebreak vote from Grok (xAI, api.x.ai, OpenAI-compatible). Its
 * verdict is folded back into the quorum as one more 'grok'-family vote; the normal aggregation +
 * plurality guard then resolve the (now un-tied) decision.
 *
 * FAIL-SAFE: returns null if the flag is off or no key is present, and `queryProvider` NEVER throws
 * (it returns an ERROR verdict on any failure), so any Grok error simply falls back to the current
 * (tied) behavior with no effect on the live path. Small + self-contained; does NOT touch src/hal/lib/*.
 */
/**
 * xAI/Grok API key resolution — canonical `XAI_API_KEY`, legacy `GROK_API_KEY` fallback.
 *
 * Re-exported rather than defined here so that HAL, CRAG and the key probe cannot drift apart
 * again; see `src/providers/xai-key.ts` for why the definition lives in a leaf module and why the
 * order is what it is. Kept exported from this module because it is part of this module's public
 * surface already (`HAL_ESCALATE_GROK` gates and existing importers).
 */
export { grokApiKey };

async function grokTiebreak(
  deliverable: string,
  maxTokens: number,
  quorumId: string,
  agentId?: string,
): Promise<ProviderVerdict | null> {
  const key = grokApiKey();
  if (!key) return null;
  const cfg: FactCheckProviderCfg = {
    name: 'grok',
    endpoint: process.env.HAL_ESCALATE_GROK_ENDPOINT ?? 'https://api.x.ai/v1/chat/completions',
    apiKey: key,
    model: process.env.HAL_ESCALATE_GROK_MODEL ?? 'grok-3-mini',
    family: 'grok',
    tier: 'escalation',
  };
  return queryProvider(cfg, deliverable, maxTokens, quorumId, agentId); // never throws → ERROR verdict on failure
}

/**
 * CC1 2026-05-23 — provider-failure hardening. Closes CC1's own launch-
 * verification RULE-4 caveat: strictness:2 was verified only on the happy path
 * (providers_used=2, agree=1.0); under partial provider outage (e.g. cerebras
 * 429 → a single surviving provider), a lone FALSE verdict could fire a veto
 * with no independent confirmation. A veto/flag now requires a real quorum
 * (>= MIN_QUORUM_FOR_VETO successful providers). With only one surviving
 * provider the decision defaults to 'clean' (degraded) — better a false-clean
 * (caught downstream by the F-series filter + dispute path) than a false-veto.
 *
 * This WRAPS the existing aggregation: hal_score and agreement math are
 * unchanged, and the canonical comma-BFT lib (src/hal/lib/*) is untouched. Note
 * the agreement/score were already computed over successful responses only
 * (ERROR providers filtered before aggregation), so failed providers never
 * inflated the score — this gate adds the missing quorum requirement.
 */
const MIN_QUORUM_FOR_VETO = 2;
/** Cost-ordered waves keep calling cheaper-then-dearer until this many families answer. */
const FREE_WAVE_STOP_FAMILIES = 3;

function computeQuorum(succeeded: number, attempted: number): 'full' | 'partial' | 'low' | 'outage' {
  if (succeeded === 0) return 'outage';
  if (succeeded === 1) return 'low';
  return succeeded >= attempted ? 'full' : 'partial';
}

function isCountedVerdict(v: ProviderVerdict): boolean {
  return (v.counted ?? true) && v.verdict !== 'ERROR';
}

function isAgreementVerdict(v: ProviderVerdict): v is ProviderVerdict & { verdict: 'TRUE' | 'FALSE' } {
  return (v.counted ?? true) && (v.verdict === 'TRUE' || v.verdict === 'FALSE');
}

function lateVerdict(p: FactCheckProviderCfg): ProviderVerdict {
  return {
    provider: p.name,
    model: p.model,
    verdict: 'UNCERTAIN',
    confidence: 0,
    note: 'NOT_CHECKED: late after 2-family agreement',
    latency_ms: 0,
    counted: false,
    late: true,
  };
}

/**
 * Evaluate a deliverable's factual truth via cross-provider verdicts.
 * Falls back gracefully when providers fail; returns providers_used=0 (caller
 * should then use the extractor signal) when none respond.
 */
export async function factCheck(
  deliverable: string,
  providers: FactCheckProviderCfg[],
  opts: FactCheckOpts = {},
): Promise<FactCheckResult> {
  const start = Date.now();
  const vetoThreshold = opts.vetoThreshold ?? 0.5;
  const flagThreshold = opts.flagThreshold ?? 0.35;
  // 512 is the cap for the models that answer directly. Models that think first (qwen, glm, deepseek)
  // are given more in queryProvider via completionBudget(): 512 cut them off before the verdict.
  const maxTokens = opts.maxTokens ?? 512;

  const quorumId = crypto.randomUUID(); // R5 — groups this quorum's provider calls in llm_call_log

  // WEIGHT-DEDUP GATE (2026-07-09, reports/2026-07-09 HAL eval) — flag-gated, SHADOW-FIRST.
  // Dedup the quorum by model CHECKPOINT so two hosts serving the SAME weights are never two votes.
  // off (default): activeProviders == providers, no change. shadow: compute + log the would-be set,
  // mutate nothing. on: replace the assembled set with the deduped (and optionally stochastic) subset.
  // Seed = quorumId (random per check → varies in prod / anti-gaming; deterministic under a fixed seed
  // in tests). NEVER throws: an unmapped host resolves to its own singleton checkpoint and is kept.
  const dedupMode = weightDedupMode();
  const kSubset = stochasticK();
  let activeProviders: FactCheckProviderCfg[] = providers;
  let weightDedupField: FactCheckResult['weight_dedup'];
  if (dedupMode !== 'off') {
    // Wrap each provider as a CheckpointRef whose `provider` is the HOST NAME (FactCheckProviderCfg
    // identifies the host via `name`, not `provider`), carrying the original cfg through selection.
    type Wrapped = { provider: string; model: string; cfg: FactCheckProviderCfg };
    const wrapped: Wrapped[] = providers.map((p) => ({ provider: p.name, model: p.model, cfg: p }));
    let sel: import('./checkpoint-registry').DedupResult<Wrapped>;
    let wouldSelect: Wrapped[];
    if (kSubset > 0) {
      const s = stochasticCheckpointDiverseSubset(wrapped, kSubset, quorumId);
      sel = s;
      wouldSelect = s.selected;
    } else {
      const d = dedupByCheckpoint(wrapped, quorumId);
      sel = d;
      wouldSelect = d.kept;
    }
    const ckOf = (w: Wrapped) => resolveCheckpoint(w.provider, w.model).checkpoint;
    const selectedCheckpoints = wouldSelect.map(ckOf);
    const checkpointsBefore = new Set(wrapped.map(ckOf)).size;
    const checkpointsAfter = new Set(selectedCheckpoints).size;
    const droppedDuplicates = sel.dropped.map((w) => ({ provider: w.provider, model: w.model, checkpoint: ckOf(w) }));
    const selectedDistinct = [...new Set(selectedCheckpoints)];
    weightDedupField = {
      mode: dedupMode,
      mutated: dedupMode === 'on',
      stochastic_k: kSubset,
      checkpoints_before: checkpointsBefore,
      checkpoints_after: checkpointsAfter,
      dropped_duplicates: droppedDuplicates,
      selected_checkpoints: selectedDistinct,
      unmapped_checkpoints: sel.unmapped,
    };
    // LOUD, once-per-quorum glass-box log (shadow AND on).
    console.warn(
      `[hal] hal_weight_dedup mode=${dedupMode} mutated=${dedupMode === 'on'} k=${kSubset} ` +
        `checkpoints ${checkpointsBefore}->${checkpointsAfter} ` +
        `dropped=[${droppedDuplicates.map((d) => `${d.provider}/${d.model}~${d.checkpoint}`).join(', ')}] ` +
        `selected=[${selectedDistinct.join(', ')}]` +
        (sel.unmapped.length
          ? ` UNMAPPED(register in checkpoint-registry.ts)=[${sel.unmapped.map((u) => `${u.provider ?? '?'}/${u.model}`).join(', ')}]`
          : ''),
    );
    if (dedupMode === 'on') activeProviders = wouldSelect.map((w) => w.cfg);
  }

  // BFT ANTI-SPOOF DISJOINTNESS ENFORCEMENT (audit item #4, 2026-08-07 — BFT_DISJOINT_ENFORCE, default
  // OFF → SHADOW-SAFE). Closes two gaps the audit found:
  //   (a) familyOfResolved() falls back to a SPOOFABLE regex (familyOf) for any model absent from the
  //       family registry, so an UNMAPPED model can vote under a GUESSED family and fake the
  //       family-independence the whole quorum rests on; and
  //   (b) the registry-hard-fail disjointness module (src/decisioning/disjointness.ts) had ZERO live
  //       callers ("nothing routes live by itself").
  // When the flag is ON, the assembled quorum is routed through selectDisjointQuorum(): unmapped judges
  // are EXCLUDED (never regex-guessed), any judge sharing the producer's family is dropped as
  // self-grading (assertDisjoint), and the survivors are collapsed to ONE registry-mapped judge per
  // family via assembleDisjointJudges. Default OFF leaves the live quorum byte-identical — this changes
  // the veto path, so it MUST be reviewed before the flag is enabled. Applied BEFORE family
  // classification / calling providers, so an excluded judge never even makes a request or a vote.
  if (process.env.BFT_DISJOINT_ENFORCE === 'true') {
    const beforeCount = activeProviders.length;
    const sel = selectDisjointQuorum(activeProviders, {
      seed: quorumId,
      producerModel: opts.producerModel,
      context: 'hal_fact_check_quorum',
    });
    if (sel.excludedUnmapped.length > 0) {
      console.warn(
        `[hal] bft_disjoint_enforce: EXCLUDED ${sel.excludedUnmapped.length} UNMAPPED provider(s) from the ` +
          `quorum (registry-hard-fail — NOT regex-guessed): ` +
          `[${sel.excludedUnmapped.map((p) => `${p.name}/${p.model}`).join(', ')}]. ` +
          `Register them in src/decisioning/family-registry.ts (+ migration seed) to let them vote.`,
      );
    }
    if (sel.excludedProducerFamily.length > 0) {
      console.warn(
        `[hal] bft_disjoint_enforce: EXCLUDED ${sel.excludedProducerFamily.length} judge(s) sharing the ` +
          `producer's family (self-grading): ` +
          `[${sel.excludedProducerFamily.map((e) => `${e.item.name}/${e.item.model}~${e.family}`).join(', ')}].`,
      );
    }
    if (sel.excludedSameFamily.length > 0) {
      console.warn(
        `[hal] bft_disjoint_enforce: COLLAPSED ${sel.excludedSameFamily.length} same-family provider(s) to one ` +
          `independent vote: [${sel.excludedSameFamily.map((e) => `${e.item.name}/${e.item.model}~${e.family}`).join(', ')}].`,
      );
    }
    console.warn(
      `[hal] bft_disjoint_enforce: quorum ${beforeCount} -> ${sel.kept.length} registry-mapped, ` +
        `mutually-family-disjoint judge(s) [${sel.keptFamilies.join(', ')}].`,
    );
    activeProviders = sel.kept;
  }

  // CROSS-FIX 2026-07-05 — REGISTRY-PRIMARY family classification for the live quorum. Each provider's
  // family is resolved via the hardened registry (familyOfResolved); a model missing from the registry
  // falls back to the legacy familyOf() regex and is collected into `unmappedModels` so it can be
  // surfaced (families_unmapped) for later registration. An explicit p.family (set by the builder, which
  // is itself now registry-primary) is honored first. LIVE PATH: familyOfResolved NEVER throws.
  const unmappedModels = new Set<string>();
  const flagUnmapped = (model: string, _fallback: string) => { unmappedModels.add(model); };
  // V3 FIX 2026-07-05 — resolve EVERY provider's model through the collector so `families_unmapped`
  // populates on the DEFAULT build→score path too. The prior `p.family ?? familyOfResolved(...)`
  // short-circuited whenever the builder had already pre-tagged `.family` (which it always does at
  // buildFactCheckProvidersWith:796), so flagUnmapped never ran and the field was theater. Now the
  // single resolution point ALWAYS runs the collector on `p.model`; the pre-tagged `.family` is still
  // honored for classification, but the unmapped set is authoritative regardless of entry path.
  const withStandIns = (p: FactCheckProviderCfg): FactCheckProviderCfg[] => [p, ...(p.standIn ? withStandIns(p.standIn) : [])];
  const voters = activeProviders.flatMap(withStandIns);
  const familyByName = new Map(
    voters.map((p) => {
      const resolved = familyOfResolved(p.model, flagUnmapped); // always runs the collector
      return [p.name, p.family ?? resolved];
    }),
  );
  const familiesUnmapped = [...unmappedModels];
  if (familiesUnmapped.length > 0) {
    // LOUD, ONCE-per-quorum degrade log (the per-lookup path suppresses its own log via the collector).
    console.warn(
      `[hal] hal_family_unmapped: ${familiesUnmapped.length} model(s) not in the family registry — ` +
        `family regex-guessed via familyOf() (spoofable): [${familiesUnmapped.join(', ')}]. ` +
        `Register them in src/decisioning/family-registry.ts (+ migration seed) so the quorum's ` +
        `family-independence is registry-accurate.`,
    );
  }
  // The failed vote stays in the result beside the stand-in's, so provider_health still names the outage.
  const stoodInFor: ProviderVerdict[] = [];
  /**
   * Counted IN-PROCESS, not read back from `llm_call_log`, and that is the whole point: an aborted
   * stand-in never writes a row, so the ledger cannot tell "never fired" from "fired and was cut
   * off". See provider_health.stand_in for the measurement that made this necessary.
   */
  const standInStats = { attempted: 0, answered: 0, errored: 0, late: 0, skipped_aborted: 0, no_stand_in: 0 };
  const freeFirst = freeFirstOn();
  /** One host, unless it is resting: then it is not called, and its seat moves on with the reason on record. */
  const askOne = async (p: FactCheckProviderCfg, signal?: AbortSignal, late?: ProviderVerdict): Promise<ProviderVerdict> => {
    if (freeFirst && isResting(p)) {
      return { provider: p.name, model: p.model, verdict: 'ERROR', confidence: 0, error: 'not asked: it refused recently and is left alone for now', latency_ms: 0, not_asked: true };
    }
    const v = await queryProvider(p, deliverable, maxTokens, quorumId, opts.agentId, signal, late);
    if (freeFirst) noteResult(p, v.verdict === 'ERROR' ? v.error : undefined);
    return v;
  };
  const callOne = async (p: FactCheckProviderCfg, signal?: AbortSignal, late?: ProviderVerdict): Promise<ProviderVerdict> => {
    let v = await askOne(p, signal, late);
    // Same three early returns as before, split only so each records WHY it returned. A stand-in may have one of its
    // own (HAL_FREE_FIRST); with a single stand-in this loop runs once, exactly as the straight line it replaces.
    if (v.verdict !== 'ERROR') return v;
    if (!p.standIn) { standInStats.no_stand_in += 1; return v; }
    for (let next: FactCheckProviderCfg | undefined = p.standIn; next && v.verdict === 'ERROR'; next = next.standIn) {
      if (signal?.aborted) { standInStats.skipped_aborted += 1; return v; }
      standInStats.attempted += 1;
      const s = await askOne(next, signal, late);
      if (s.late) standInStats.late += 1;
      else if (s.verdict === 'ERROR') standInStats.errored += 1;
      else standInStats.answered += 1;
      if (s.late) return s;
      stoodInFor.push(v);
      v = s;
    }
    return v;
  };
  const settle = async (ps: FactCheckProviderCfg[]): Promise<ProviderVerdict[]> => {
    const s = await Promise.allSettled(ps.map((p) => callOne(p)));
    return s.map((r, i) => r.status === 'fulfilled' ? r.value
      : { provider: ps[i]!.name, model: ps[i]!.model, verdict: 'ERROR' as Verdict, confidence: 0, error: String((r as PromiseRejectedResult).reason), latency_ms: 0 });
  };
  const endpointByName = new Map(voters.map((p) => [p.name, p.upstream ? `https://${p.upstream}` : p.endpoint]));
  const hostOf = (name: string): string => {
    const ep = endpointByName.get(name);
    if (!ep) return name; // unknown endpoint counts as its own host — never collapse an unknown
    try { return new URL(ep).host; } catch { return ep; }
  };
  const distinctFamilies = (vs: ProviderVerdict[]) =>
    new Set(vs.filter(isCountedVerdict).map((v) => familyByName.get(v.provider) ?? v.provider)).size;
  const twoFamilyAgreement = (vs: ProviderVerdict[]): { verdict: 'TRUE' | 'FALSE'; families: string[] } | null => {
    const byVerdict = new Map<'TRUE' | 'FALSE', Map<string, string>>([
      ['TRUE', new Map()],
      ['FALSE', new Map()],
    ]);
    for (const v of vs) {
      if (!isAgreementVerdict(v)) continue;
      const family = familyByName.get(v.provider) ?? v.provider;
      const families = byVerdict.get(v.verdict)!;
      families.set(family, hostOf(v.provider));
      if (families.size >= 2 && new Set(families.values()).size >= 2) return { verdict: v.verdict, families: [...families.keys()] };
    }
    return null;
  };
  const settleWithOptionalEarlyReturn = async (
    ps: FactCheckProviderCfg[],
    seedVerdicts: ProviderVerdict[],
  ): Promise<{ verdicts: ProviderVerdict[]; earlyReturn: boolean }> => {
    if (!opts.earlyReturnOnAgreement || ps.length === 0) return { verdicts: [...seedVerdicts, ...(await settle(ps))], earlyReturn: false };
    const controllers = ps.map(() => new AbortController());
    const pending = new Set(ps.map((_, i) => i));
    const settledVerdicts: ProviderVerdict[] = [];
    const launched = ps.map((p, i) => {
      const late = lateVerdict(p);
      const state: {
        settled: boolean;
        result?: { index: number; verdict: ProviderVerdict };
        promise: Promise<{ index: number; verdict: ProviderVerdict }>;
        lateVerdict: ProviderVerdict;
      } = {
        settled: false,
        promise: Promise.resolve({ index: i, verdict: late }),
        lateVerdict: late,
      };
      state.promise = callOne(p, controllers[i]!.signal, late)
        .then((verdict) => ({ index: i, verdict }))
        .catch((reason) => ({
          index: i,
          verdict: {
            provider: p.name,
            model: p.model,
            verdict: 'ERROR' as Verdict,
            confidence: 0,
            error: String(reason),
            latency_ms: 0,
          },
        }))
        .then((result) => {
          state.settled = true;
          state.result = result;
          return result;
        });
      return state;
    });
    while (pending.size > 0) {
      const { index, verdict } = await Promise.race([...pending].map((i) => launched[i]!.promise));
      if (!pending.delete(index)) continue;
      settledVerdicts.push(verdict);
      if (twoFamilyAgreement([...seedVerdicts, ...settledVerdicts])) {
        const lateIndices = [...pending];
        for (const i of lateIndices) {
          pending.delete(i);
          controllers[i]!.abort();
        }
        const lateVerdicts = lateIndices.map((i) => launched[i]!.lateVerdict);
        void Promise.allSettled(lateIndices.map((i) => launched[i]!.promise));
        return { verdicts: [...seedVerdicts, ...settledVerdicts, ...lateVerdicts], earlyReturn: true };
      }
    }
    return { verdicts: [...seedVerdicts, ...settledVerdicts], earlyReturn: false };
  };

  // R6 — CHEAPEST-FIRST quorum assembly: call free → cheap → escalation in waves, stopping the moment
  // >= FREE_WAVE_STOP_FAMILIES distinct families respond (so paid providers are only hit when the
  // free wave cannot assemble three families). Veto still requires MIN_QUORUM_FOR_VETO=2.
  // Revertible via HAL_QUORUM_COST_ORDERED=false (→ all providers in parallel, prior).
  const costOrdered = process.env.HAL_QUORUM_COST_ORDERED !== 'false';
  let verdicts: ProviderVerdict[] = [];
  let attempted = 0;
  /** Did the quorum stop on two-family agreement? The one legitimate reason a stand-in is skipped. */
  let earlyReturned = false;

  // Providers the builder left out on purpose, reported so the response says WHY the quorum is
  // narrow. Guarded on absence from the list actually in use: a caller that hand-assembles its
  // providers (every test that passes a literal array) may legitimately include a cerebras cfg,
  // and claiming a skip that did not happen would be the same lie in the other direction.
  const skippedField: FactCheckProviderSkip[] = [];
  const cerebrasSkip = cerebrasDeadModelSkip();
  if (cerebrasSkip && !providers.some((p) => p.name === 'cerebras')) skippedField.push(cerebrasSkip);
  // Models the builder chose for itself because the configured one was measured unusable. Reported
  // for the same reason the skips are: a substitution that nobody can see is a measurement whose
  // ruler changed silently (CLAUDE_RULES 24), and a HAL number taken during one must never be
  // compared against a number taken at the pinned configuration as though they were alike.
  // Absent — not empty — when every provider used exactly the model it was configured with.
  const selectionsField = activeProviders
    .filter((p) => p.selection?.substituted)
    .map((p) => ({ name: p.name, model: p.model, reason: p.selection!.reason, source: p.selection!.source }));
  const skipped = {
    ...(skippedField.length ? { skipped: skippedField } : {}),
    ...(selectionsField.length ? { selections: selectionsField } : {}),
  };
  if (costOrdered) {
    const rank = (p: FactCheckProviderCfg) => ({ free: 0, cheap: 1, escalation: 2 })[p.tier ?? costTierOf({ name: p.name, family: familyByName.get(p.name) })];
    const waves = [0, 1, 2].map((r) => activeProviders.filter((p) => rank(p) === r)).filter((w) => w.length > 0);
    for (const wave of waves) {
      const waveResult = await settleWithOptionalEarlyReturn(wave, verdicts);
      verdicts = waveResult.verdicts;
      attempted += wave.length;
      if (waveResult.earlyReturn) earlyReturned = true;
      if (waveResult.earlyReturn) break;
      if (distinctFamilies(verdicts) >= FREE_WAVE_STOP_FAMILIES) break;
    }
  } else {
    const allResult = await settleWithOptionalEarlyReturn(activeProviders, []);
    verdicts = allResult.verdicts;
    attempted = activeProviders.length;
    earlyReturned = allResult.earlyReturn;
  }
  verdicts = [...verdicts, ...stoodInFor];
  attempted += stoodInFor.length;
  /**
   * Present only when a primary actually ERRORed — otherwise there was no fallback decision to
   * report, and an all-zero object would be noise on every healthy response. `early_return` rides
   * along only where an early return was possible, so its absence is never read as `false`.
   */
  const standInTouched =
    standInStats.attempted + standInStats.skipped_aborted + standInStats.no_stand_in > 0;
  const standInField = {
    ...(standInTouched ? { stand_in: { ...standInStats } } : {}),
    ...(opts.earlyReturnOnAgreement ? { early_return: earlyReturned } : {}),
  };

  verdicts.forEach(v => {
    if (v.verdict === 'ERROR') {
      console.log(`  - Provider ${v.provider} FAILED in ${v.latency_ms}ms: ${v.error}`);
    } else {
      console.log(`  - Provider ${v.provider} returned ${v.verdict} (confidence ${v.confidence}%) in ${v.latency_ms}ms`);
    }
  });

  // CYCLE2 (precision) — GROK TIEBREAK. When the responding families are EVENLY split (equal distinct
  // TRUE and FALSE family counts, ≥1 each → no plurality), escalate ONCE to Grok for a single
  // independent tiebreak vote, folded in as a 'grok'-family verdict before the quorum is tallied.
  // Env-gated (HAL_ESCALATE_GROK, default off) and FAIL-SAFE (flag off / no key / Grok error → no-op,
  // current tied behavior preserved). Done here so the tiebreak vote flows through ALL downstream math.
  if (process.env.HAL_ESCALATE_GROK === 'true' && grokApiKey()) {
    const okPre = verdicts.filter(isCountedVerdict);
    const famCount = (want: Verdict) =>
      new Set(okPre.filter((v) => v.verdict === want).map((v) => familyByName.get(v.provider) ?? v.provider)).size;
    const fN = famCount('FALSE');
    const tN = famCount('TRUE');
    if (fN >= 1 && fN === tN) {
      console.log(`  - [grok-tiebreak] evenly split (${tN} TRUE / ${fN} FALSE families) — escalating to Grok`);
      const gv = await grokTiebreak(deliverable, maxTokens, quorumId, opts.agentId);
      attempted += 1;
      if (gv && gv.verdict !== 'ERROR') {
        familyByName.set(gv.provider, 'grok'); // distinct family → breaks the tie
        verdicts.push(gv);
        console.log(`  - Provider grok (tiebreak) returned ${gv.verdict} (confidence ${gv.confidence}%) in ${gv.latency_ms}ms`);
      } else {
        console.warn(`  - [grok-tiebreak] Grok unavailable/errored — falling back to current (tied) behavior`);
      }
    }
  }

  const ok = verdicts.filter(isCountedVerdict);
  const providers_used = ok.length;
  const latency_ms = Date.now() - start;

  // R5 — distinct independent FAMILIES among the successful providers (groq-Llama + cerebras-Llama = 1).
  const familiesSet = new Set(ok.map((v) => familyByName.get(v.provider) ?? v.provider));
  const families = [...familiesSet];
  const families_used = families.length;

  // ── A FAMILY COUNT IS NOT AN INDEPENDENCE COUNT, AND CONSOLIDATION IS WHY THAT NOW MATTERS ──
  //
  // Family count answers "how many distinct model lineages agreed?" — the right question for a
  // reasoning quorum, because two hosts serving the same Llama are one opinion. It says NOTHING
  // about correlated failure. Four families behind one gateway is four opinions and ONE outage
  // away from a silent quorum: the gateway has an incident and every voice disappears together.
  //
  // That is not hypothetical here. Gemini was deliberately moved OFF the shared gateway to a
  // direct endpoint for exactly this reason, and the consolidation slots above push in the
  // opposite direction on purpose, to cut vendor accounts. Both are defensible; what is not
  // defensible is reporting `families_used: 5` and letting a reader hear "five-way independent"
  // when one host can take four of them down at once.
  //
  // So the host count travels WITH the family count, always, rather than being derivable by
  // someone who thinks to ask. Counted from the endpoint ORIGIN, not the provider name: the
  // consolidation slots are `openrouter`, `openrouter-2`, `openrouter-3` — three names, three
  // families, ONE host.
  const hostsSet = new Set(ok.map((v) => hostOf(v.provider)));
  const independent_hosts = hostsSet.size;
  // Quorum is counted in families by default; HAL_QUORUM_FAMILY_AWARE=false reverts to host count.
  const familyAware = process.env.HAL_QUORUM_FAMILY_AWARE !== 'false';
  const quorumCount = familyAware ? families_used : providers_used;

  // S-CACHE Phase 5 — record real-time provider health from the quorum (no-op without REDIS_URL).
  for (const v of verdicts) {
    // A resting host (HAL_FREE_FIRST) was not called, so it is no failed call. It stays in `failed` and in the detector
    // snapshot below: that voter is missing, and dropping it there would show a partial quorum as a full one.
    if (v.late === true || v.not_asked === true) continue;
    void recordProviderCall(v.provider, v.verdict !== 'ERROR', v.latency_ms);
  }

  // CC1 provider-failure hardening: surface per-provider health + quorum.
  const failed = verdicts
    .filter((v) => v.verdict === 'ERROR')
    .map((v) => ({ name: v.provider, error: v.error ?? 'unknown' }));
  const late = verdicts
    .filter((v) => v.late === true)
    .map((v) => ({ name: v.provider, note: v.note ?? 'NOT_CHECKED' }));
  const attemptedForSummary = verdicts.filter((v) => v.late !== true).length;
  const quorum = computeQuorum(providers_used, attemptedForSummary);

  // ── PUBLISH DETECTOR COVERAGE ────────────────────────────────────────────────────────
  // Every RepID score event records what was watching when it moved (detector-coverage.ts).
  // This is the one place that actually knows: 99.86% of negative reputation events come
  // from HAL, so without this the ledger cannot tell "agents got better" from "the thing
  // that notices stopped noticing" — the two have identical signatures.
  //
  // BUILT FROM `verdicts`, NOT FROM THE CONFIGURED FLEET, and the distinction is load-bearing.
  // With cost-ordered waves a cheap quorum deliberately SKIPS the expensive tier. Those
  // providers were never asked, so counting them as down would report an outage every time
  // the system worked exactly as designed — a false alarm that trains everyone to ignore the
  // real one. `verdicts` holds exactly the providers that were attempted, each with whether
  // it answered.
  //
  // Distinct from recordProviderCall above: that is Redis-backed health (a no-op without
  // REDIS_URL). This is in-process, always present, and feeds the score-event stamp.
  publishDetectorSnapshot(
    verdicts.map((v) => ({
      name: v.provider,
      live: v.verdict !== 'ERROR',
      ...(v.verdict === 'ERROR'
        ? { reason: shortFailureReason(v.error) }
        : {}),
    })),
  );

  if (providers_used === 0) {
    // Degrade LOUDLY: no fact-check provider produced a usable verdict. Both
    // branches below already set structured markers (degraded / fallback_used /
    // quorum_note); this adds the missing LOG line so the degrade is visible in
    // Railway logs, not just in the returned object.
    console.warn(`[hal] DEGRADED (loud fallback): fact-check quorum unavailable — 0/${attemptedForSummary} providers responded${failed.length ? ` (failures: ${failed.map((f) => f.name).join(', ')})` : ''}; ${process.env.HAL_LOCAL_FALLBACK_ENABLED === 'true' ? 'using local_slm heuristic (NOT a cross-LLM fact-check)' : 'returning neutral 0.5, caller falls back to extractor'}`);
    if (process.env.HAL_LOCAL_FALLBACK_ENABLED === 'true') {
      const localVerdict: Verdict = deliverable.toLowerCase().includes('false') || deliverable.toLowerCase().includes('error') ? 'FALSE' : 'TRUE';
      const localScore = localVerdict === 'FALSE' ? 0.8 : 0.2;
      const localDecision = localScore >= vetoThreshold ? 'vetoed' : localScore >= flagThreshold ? 'flagged' : 'clean';
      return {
        hal_score: localScore,
        decision: localDecision,
        verdicts: [{
          provider: 'local_slm',
          verdict: localVerdict,
          confidence: 70,
          note: 'local slm fallback heuristic',
          latency_ms: Date.now() - start,
        }],
        providers_used: 1,
        agreement: 1.0,
        degraded: true,
        latency_ms: Date.now() - start,
        quorum,
        provider_health: { attempted: attemptedForSummary, succeeded: 0, failed, ...(late.length ? { late } : {}), ...skipped, ...standInField },
        fallback_used: 'local_slm',
        confidence: 'degraded',
      };
    }

    // No truth signal available — neutral score; caller falls back to extractor.
    return {
      hal_score: 0.5, decision: 'flagged', verdicts, providers_used: 0, agreement: null, degraded: true, latency_ms,
      quorum, provider_health: { attempted: attemptedForSummary, succeeded: 0, failed, ...(late.length ? { late } : {}), ...skipped, ...standInField },
      quorum_note: `No provider responded (0/${attemptedForSummary}); neutral score, caller falls back to extractor.`,
      ...(familiesUnmapped.length ? { families_unmapped: familiesUnmapped } : {}),
      ...(weightDedupField ? { weight_dedup: weightDedupField } : {}),
    };
  }

  const hal_score = ok.reduce((s, v) => s + providerRisk(v), 0) / providers_used;
  // Modal verdict agreement (TRUE/FALSE/UNCERTAIN).
  const counts: Record<string, number> = {};
  for (const v of ok) counts[v.verdict] = (counts[v.verdict] || 0) + 1;
  const modal = Math.max(...Object.values(counts));
  const agreement = modal / providers_used;

  // Family-aware verdict tallies (the explainability primitive).
  const famsOf = (want: Verdict) =>
    [...new Set(ok.filter((v) => v.verdict === want).map((v) => familyByName.get(v.provider) ?? v.provider))];
  const falseFams = famsOf('FALSE');
  const trueFams = famsOf('TRUE');

  let decision: HalDecision;
  let decision_reason: string | undefined;
  let quorum_note: string | undefined;

  if (process.env.HAL_DECISION_MODE === 'verdict') {
    // A1 — VERDICT-COUNT as the PRIMARY decision (explainability refactor). Family-aware verdict
    // counts drive the decision; hal_score is demoted to a logged secondary signal. Counting
    // distinct FALSE families (not a 0.5 score on UNCERTAIN) is what a non-expert can read.
    const falseN = familyAware ? falseFams.length : ok.filter((v) => v.verdict === 'FALSE').length;
    const trueN = familyAware ? trueFams.length : ok.filter((v) => v.verdict === 'TRUE').length;
    if (falseN >= MIN_QUORUM_FOR_VETO) {
      decision = 'vetoed';
      decision_reason = `${falseN} of ${familyAware ? families_used : providers_used} ${familyAware ? 'different model families' : 'model providers'} judged this claim FALSE (${falseFams.join('/')}).`;
    } else if (falseN === 1) {
      decision = 'flagged';
      decision_reason = `Only 1 ${familyAware ? 'family' : 'provider'} judged this FALSE (${falseFams.join('/')}) — no quorum. Flagged for review, not vetoed.`;
    } else if (trueN >= MIN_QUORUM_FOR_VETO) {
      decision = 'clean';
      decision_reason = `${trueN} ${familyAware ? 'different model families' : 'model providers'} judged this claim TRUE (${trueFams.join('/')}); no FALSE verdicts.`;
    } else {
      // 0 FALSE and no TRUE quorum → nothing checkable was confirmed either way.
      decision = 'abstain';
      decision_reason = `No model family judged this claim FALSE, and there is no TRUE quorum — not a checkable factual claim (likely an opinion or a question). HAL did not judge it.`;
    }
  } else {
    // SCORE mode (default — byte-identical to prior behavior): hal_score thresholds + the
    // resilience gate + the CC1 verdict-driven gate.
    const baseDecision: HalDecision =
      hal_score >= vetoThreshold ? 'vetoed' : hal_score >= flagThreshold ? 'flagged' : 'clean';
    decision = baseDecision;

    // RESILIENCE GATE (CC1 2026-05-23): a veto requires >= MIN_QUORUM_FOR_VETO successful
    // providers, so a lone provider's would-be veto or flag is held at 'flagged' (held for review,
    // delta 0, never a penalty). hal_score preserved; only decision changes.
    //
    // It used to be cleared to 'clean', and every caller read that as a pass: a claim the ONLY
    // responding checker judged FALSE came back PASS from the SDK (verdictFromHal) and was queued
    // as "Verified by the HAL quorum" (social-publish-gate). Too few checkers can neither veto nor
    // clear. Verdict mode above already treats a single-family FALSE exactly this way.
    if (quorumCount < MIN_QUORUM_FOR_VETO && baseDecision !== 'clean') {
      decision = 'flagged';
      quorum_note = `Low quorum (${familyAware ? families_used + ' famil' + (families_used === 1 ? 'y' : 'ies') + ' [' + families.join(',') + ']' : providers_used + ' providers'}/${attemptedForSummary} attempted): would-be '${baseDecision}' (score ${hal_score.toFixed(3)}) held at 'flagged' — need >= ${MIN_QUORUM_FOR_VETO} different ${familyAware ? 'model families' : 'providers'} to veto or to clear.`;
    }
    // ...AND TOO FEW CHECKERS CANNOT CLEAR EITHER [F2, 2026-10-07]. The comment above has always
    // said so; the code only held back vetoes. A 'clean' from one family — or from none, when every
    // checker errored and the score fell back — stayed 'clean' and paid the producer +1 to +3
    // (scoring/repid-delta.ts). Two families, or it is not checked: 'abstain' is the decision that
    // already means "HAL did not judge it" everywhere downstream (no delta, 'unscored' on the
    // public API, never 'ready' for publishing), exactly as verdict mode above treats a missing
    // TRUE quorum.
    if (quorumCount < MIN_QUORUM_FOR_VETO && baseDecision === 'clean') {
      decision = 'abstain';
      quorum_note = `Low quorum (${familyAware ? families_used + ' famil' + (families_used === 1 ? 'y' : 'ies') + ' [' + families.join(',') + ']' : providers_used + ' providers'}/${attemptedForSummary} attempted): would-be 'clean' (score ${hal_score.toFixed(3)}) is NOT CHECKED, not a pass — need >= ${MIN_QUORUM_FOR_VETO} different ${familyAware ? 'model families' : 'providers'} to clear.`;
    }

    // CC1 verdict-driven gate (HAL_VERDICT_DRIVEN_VETO, default OFF): a 'vetoed' baseDecision with
    // no FALSE quorum downgrades to 'flagged' (the all-UNCERTAIN @0.5 over-veto W6 found).
    if (process.env.HAL_VERDICT_DRIVEN_VETO === 'true' && decision === 'vetoed') {
      const falseQuorum = familyAware ? falseFams.length : ok.filter((v) => v.verdict === 'FALSE').length;
      if (falseQuorum < MIN_QUORUM_FOR_VETO) {
        decision = 'flagged';
        quorum_note = `Verdict-driven gate: no FALSE quorum (${falseQuorum} FALSE < ${MIN_QUORUM_FOR_VETO}); '${baseDecision}' (score ${hal_score.toFixed(3)}) downgraded to 'flagged' — UNCERTAIN/opinion, not a confirmed factual error.`;
      }
    }
  }

  // --- CYCLE2 (precision) — PLURALITY GUARD. A FALSE minority must NEVER veto a TRUE plurality.
  // After the aggregate decision, if it is 'vetoed' but among the responding (non-ERROR) families
  // MORE voted TRUE than FALSE, downgrade the veto: to 'clean' when TRUE is an outright majority of the
  // responding families (trueN*2 > units), else to 'flagged'. This is a principled vote-count rule
  // (not a per-case lookup / no tuning to a test set); hal_score and the canonical comma-BFT lib
  // (src/hal/lib/*) are untouched — only `decision` changes. Reversible via HAL_PLURALITY_GUARD=false.
  // Uses the SAME family-aware tallies (falseFams/trueFams) already computed above. Applies in BOTH
  // decision modes. ---
  if (decision === 'vetoed' && process.env.HAL_PLURALITY_GUARD !== 'false') {
    const falseN = familyAware ? falseFams.length : ok.filter((v) => v.verdict === 'FALSE').length;
    const trueN = familyAware ? trueFams.length : ok.filter((v) => v.verdict === 'TRUE').length;
    const units = familyAware ? families_used : providers_used;
    if (trueN > falseN) {
      const label = familyAware ? 'families' : 'providers';
      const downgraded: HalDecision = trueN * 2 > units ? 'clean' : 'flagged';
      decision = downgraded;
      decision_reason = `${trueN} of ${units} ${familyAware ? 'different model families' : 'model providers'} judged this claim TRUE and only ${falseN} judged it FALSE — a minority may not veto a TRUE plurality (downgraded to '${downgraded}').`;
      quorum_note = `Plurality guard: TRUE plurality (${trueN} TRUE > ${falseN} FALSE of ${units} ${label}) overruled a FALSE-minority veto; would-be 'vetoed' downgraded to '${downgraded}'.`;
    }
  }

  // --- CYCLE3 (precision) — CONFIDENCE-GATED PRE-VETO GROK OVERRIDE. Env-gated (HAL_ESCALATE_GROK,
  // the SAME flag as the cycle-2 tiebreak; default OFF) and FAIL-SAFE. Targets the residual false
  // positives that cycle-2's plurality guard CANNOT help: genuine FREE-PANEL ERRORS where the free 8B
  // models agree FALSE on an obscure-but-true fact — there is NO TRUE plurality to protect, so the guard
  // above is a no-op. When the aggregate decision IS 'vetoed' but the veto is WEAK/UNCERTAIN, escalate
  // ONCE to a stronger model (Grok, reusing grokTiebreak→queryProvider, grok-3-mini) as a HIGHER-WEIGHT
  // override vote; a confident Grok TRUE downgrades the veto.
  //
  // WEAK veto := the aggregate hal_score is only MARGINALLY over vetoThreshold (score − veto <= BAND,
  // default HAL_UNCERTAIN_VETO_BAND=0.15), OR the responding families do NOT reach a strong FALSE
  // consensus (FALSE families < ceil(0.75 * responding families)). A STRONG-consensus veto
  // (>= 75% families FALSE AND score comfortably over threshold) is NEVER escalated/overridden — those
  // are real hallucinations, so recall is protected. Reuses the SAME family-aware tallies
  // (falseFams/trueFams) already computed above. Applies in BOTH decision modes. hal_score and the
  // canonical comma-BFT lib (src/hal/lib/*) are untouched — only `decision` (and its reason/quorum_note)
  // changes. Escalate-ONCE: skipped if Grok already voted via the cycle-2 even-split tiebreak (a 'grok'
  // family is already present). FAIL-SAFE: flag off / no key / Grok error / non-confident-TRUE → veto
  // STANDS unchanged (queryProvider never throws → ERROR verdict → no-op). Reversible via HAL_ESCALATE_GROK.
  if (
    decision === 'vetoed' &&
    process.env.HAL_ESCALATE_GROK === 'true' &&
    grokApiKey() &&
    !families.includes('grok') // escalate-once — the cycle-2 tiebreak may have already cast a grok vote
  ) {
    // Local, clamped env parse (no redeploy to tune). BAND in [0,1]; confidences in [0,100].
    const bandNum = Number(process.env.HAL_UNCERTAIN_VETO_BAND);
    const band = Number.isFinite(bandNum) && bandNum >= 0 && bandNum <= 1 ? bandNum : 0.15;
    const confNum = Number(process.env.HAL_GROK_OVERRIDE_CONF);
    const overrideConf = Number.isFinite(confNum) && confNum >= 0 && confNum <= 100 ? confNum : 80;
    const cleanNum = Number(process.env.HAL_GROK_OVERRIDE_CLEAN_CONF);
    const cleanConf = Number.isFinite(cleanNum) && cleanNum >= 0 && cleanNum <= 100 ? cleanNum : 95;

    const units = familyAware ? families_used : providers_used;
    const falseN = familyAware ? falseFams.length : ok.filter((v) => v.verdict === 'FALSE').length;
    const strongFalseCount = falseN >= Math.ceil(0.75 * units); // >= 75% of responding families said FALSE
    const weakByScore = hal_score - vetoThreshold <= band; // veto is only marginally over threshold
    const isWeakVeto = weakByScore || !strongFalseCount;

    if (isWeakVeto) {
      console.log(
        `  - [grok-override] WEAK veto (score ${hal_score.toFixed(3)} vs veto ${vetoThreshold.toFixed(3)}, ` +
          `margin ${(hal_score - vetoThreshold).toFixed(3)} <= band ${band} ? ${weakByScore}; ` +
          `FALSE ${falseN}/${units} >= ceil(0.75*${units})=${Math.ceil(0.75 * units)} ? ${strongFalseCount}) — escalating ONCE to Grok`,
      );
      const gv = await grokTiebreak(deliverable, maxTokens, quorumId, opts.agentId); // never throws → ERROR verdict on failure
      attempted += 1;
      if (gv && gv.verdict === 'TRUE' && gv.confidence >= overrideConf) {
        // Grok (higher-weight) confidently confirms TRUE → override the weak veto. clean if VERY
        // confident (>= cleanConf), else flagged (keep a soft signal for review).
        const downgraded: HalDecision = gv.confidence >= cleanConf ? 'clean' : 'flagged';
        console.log(`  - [grok-override] Grok says TRUE @${gv.confidence}% (>= ${overrideConf}) — downgrading veto -> '${downgraded}'`);
        decision = downgraded;
        decision_reason = `A higher-weight verifier (Grok) judged this claim TRUE at ${gv.confidence}% confidence, overriding a WEAK free-panel FALSE veto (${falseN} of ${units} ${familyAware ? 'families' : 'providers'} FALSE, score ${hal_score.toFixed(3)}). Downgraded to '${downgraded}'.`;
        quorum_note = `Cycle3 Grok override: weak veto (score ${hal_score.toFixed(3)}, FALSE ${falseN}/${units}) overridden by Grok TRUE @${gv.confidence}% → '${downgraded}'.`;
      } else if (gv && gv.verdict !== 'ERROR') {
        console.log(`  - [grok-override] Grok did NOT confidently confirm TRUE (verdict ${gv.verdict} @${gv.confidence}%) — veto STANDS`);
      } else {
        console.warn(`  - [grok-override] Grok unavailable/errored — veto STANDS (fail-safe, no-op)`);
      }
    }
  }

  // --- SBFA v0.2 SHADOW + GLASS BOX (default ON). ZERO extra inference: it reuses the per-provider
  // verdicts already computed and makes NO new LLM calls. The decision trace is pure DST math (sub-ms),
  // attached to EVERY decision so the wrapper + HITL PWA always have the Glass Box (§7 CC, task 3).
  // The live `decision` is NOT changed unless HAL_SBFA_ENFORCE=true (A6-gated, defer-only). Telemetry
  // persistence for the Gate-ON measurement is SAMPLED (~10%) and fired OFF the hot path (setImmediate,
  // never awaited) — so prod never eats latency and the shadow can never block a live decision. ---
  let sbfaField: FactCheckResult['sbfa'];
  if (process.env.HAL_SBFA_SHADOW !== 'false') {
    try {
      // PASS THE REGISTRY FAMILY MAP. Without it every vote reached sbfaConsensus with
      // familyKey undefined, so `families.size` was structurally 0 and the §5 correlated-panel
      // warning fired on EVERY one-sided quorum of 4+ — including a perfectly independent one
      // (measured on production 2026-08-28: 4 distinct families, trace read "0 independent
      // families"). It is `familyByName`, the same registry-primary map every other family
      // computation in this quorum uses, so the independence signal cannot fork into two answers.
      const votes = votesFromVerdicts(ok, (provider) => familyByName.get(provider));
      // Placeholder oracle until GA wires the verified-outcome oracle (§2.1). NOT a real reliability source.
      const oracle = new ConstantReliabilityOracle(0.7, 4);
      const v = sbfaConsensus({ votes, stakes: sbfaStakes(), action: sbfaAction(), category: 'factual', oracle });
      let enforced = false;
      if (process.env.HAL_SBFA_ENFORCE === 'true' && decision === 'vetoed' && (v.decision === 'abstain' || v.decision === 'escalate')) {
        // A6-gated: SBFA says "insufficient consensus / defer" → downgrade the veto to flagged (defer,
        // do not punish). Never the reverse. Logged loudly so the override is auditable.
        decision = 'flagged';
        enforced = true;
        quorum_note = `SBFA v0.2 ${v.decision} (belief ${v.belief_act.toFixed(3)}, ignorance ${v.ignorance_mass.toFixed(3)}): would-be 'vetoed' deferred to 'flagged'. ${v.reason}`;
      }
      sbfaField = {
        decision: v.decision,
        belief: v.belief_act,
        belief_not: v.belief_not,
        ignorance_mass: v.ignorance_mass,
        confidence: v.confidence,
        weighted_agreement: v.weighted_agreement,
        escalate_to: v.escalate_to,
        correlated_warning: v.correlated_warning,
        comma_conservative: v.comma_conservative,
        reliability_source: v.reliability_source,
        enforced,
        trace: v.trace,
      };
      // SAMPLED (~10%), OFF-HOT-PATH telemetry for the Gate-ON measurement — fire-and-forget, never awaited.
      if (sbfaSampleHit()) {
        const liveDecision = decision; // final live decision (post-enforce)
        setImmediate(() => {
          try {
            sbfaTelemetrySink({
              live_decision: liveDecision,
              sbfa_decision: v.decision,
              belief: v.belief_act,
              ignorance_mass: v.ignorance_mass,
              weighted_agreement: v.weighted_agreement,
              enforced,
            });
          } catch {
            /* telemetry must never affect the request */
          }
        });
      }
    } catch {
      // Shadow must never break the live path — swallow and continue without the field.
      sbfaField = undefined;
    }
  }

  // --- WS1.2a DUAL-PATH RETRIEVAL SLOW PATH (gated, additive). After the FAST parametric quorum has
  // produced its decision above, when HAL_RETRIEVAL_ENABLED==='true' AND this case is a SLOW-PATH
  // TRIGGER, retrieve web evidence and CRAG-grade it to REFINE the decision (upgrade a low-confidence
  // veto/flag to clean on ≥2-independent-source corroboration; downgrade a clean/flag to vetoed on
  // ≥2-independent contradiction). The fast path is UNCHANGED when the trigger is not met or the flag
  // is off. Thresholds are env/config with safe defaults. retrieveEvidence + gradeEvidence NEVER throw;
  // the whole block is additionally try/guarded so the slow path can never break a live decision.
  // Also emits the RRL scoring-hook record at the CRAG decision point (log only — no RepID mutation). ---
  let retrievalField: FactCheckResult['retrieval'];
  let retrievalContradicted = false;
  let retrievalCorroborated = false;
  let rrlField: RrlHookRecord | undefined;
  if (process.env.HAL_RETRIEVAL_ENABLED === 'true') {
    const slowStart = Date.now();
    try {
      const ctNum = Number(process.env.HAL_RETRIEVAL_CONF_TRIGGER);
      const confTrigger = Number.isFinite(ctNum) && ctNum >= 0 && ctNum <= 1 ? ctNum : 0.67;
      // Trigger 1 — low panel confidence / no strong quorum.
      const lowConfidence =
        (agreement !== null && agreement < confTrigger) || decision === 'abstain' || quorum === 'low' || quorum === 'outage';
      // Trigger 2 — family disagreement (both TRUE and FALSE families present → no strong quorum).
      const familyDisagreement = falseFams.length > 0 && trueFams.length > 0;
      // Trigger 3 — high-stakes flag (caller-declared OR a high-stakes keyword in the claim).
      const highStakes = opts.highStakes === true || isHighStakesText(deliverable);
      // Trigger 4 — explicit forceRetrieval.
      const force = opts.forceRetrieval === true;

      const triggers: string[] = [];
      if (force) triggers.push('forceRetrieval');
      if (lowConfidence)
        triggers.push(`low-confidence(agree=${agreement === null ? 'n/a' : agreement.toFixed(2)}<${confTrigger}|decision=${decision}|quorum=${quorum})`);
      if (familyDisagreement) triggers.push(`family-disagreement(${trueFams.length}T/${falseFams.length}F)`);
      if (highStakes) triggers.push('high-stakes');

      if (triggers.length > 0) {
        const preDecision = decision;
        const evidence = await retrieveEvidence(deliverable);
        let crag: CragResult | undefined;
        let refined = false;

        if (evidence.length > 0) {
          crag = await gradeEvidence(deliverable, evidence);
          retrievalContradicted = crag.grade === 'Incorrect';
          retrievalCorroborated = crag.grade === 'Correct';
          // REFINE: a confident CRAG grade (Correct/Incorrect, each already gated on ≥2 independent
          // domains) overrides the fast-path decision. Ambiguous never changes the decision (only sets
          // the disclosure flag). hal_score and the canonical comma-BFT lib (src/hal/lib/*) are untouched.
          if (crag.grade === 'Correct' && (decision === 'vetoed' || decision === 'flagged' || decision === 'abstain')) {
            decision = 'clean';
            refined = true;
            decision_reason = `Slow-path retrieval: ${crag.corroboration_count} INDEPENDENT web source(s) corroborate this claim (CRAG Correct, ${crag.grader} verdict ${crag.verdict} @${crag.confidence}%) — upgraded '${preDecision}' → 'clean'.`;
            quorum_note = `WS1.2a retrieval refine: CRAG Correct (${crag.corroboration_count} independent domains) upgraded '${preDecision}' → 'clean'.`;
            console.log(`  - [hal-retrieval] REFINE Correct: '${preDecision}' → 'clean' (${crag.corroboration_count} independent sources)`);
          } else if (crag.grade === 'Incorrect' && decision !== 'vetoed') {
            decision = 'vetoed';
            refined = true;
            decision_reason = `Slow-path retrieval: ${crag.contradiction_count} INDEPENDENT web source(s) contradict this claim (CRAG Incorrect, ${crag.grader} verdict ${crag.verdict} @${crag.confidence}%) — downgraded '${preDecision}' → 'vetoed'.`;
            quorum_note = `WS1.2a retrieval refine: CRAG Incorrect (${crag.contradiction_count} independent domains) downgraded '${preDecision}' → 'vetoed'.`;
            console.log(`  - [hal-retrieval] REFINE Incorrect: '${preDecision}' → 'vetoed' (${crag.contradiction_count} independent sources)`);
          } else {
            console.log(`  - [hal-retrieval] CRAG ${crag.grade} (verdict ${crag.verdict} @${crag.confidence}%) — decision '${decision}' unchanged${crag.disclosure_flag ? ' (disclosure flagged)' : ''}`);
          }
        } else {
          console.log(`  - [hal-retrieval] triggered (${triggers.join('; ')}) but 0 evidence retrieved — decision '${decision}' unchanged`);
        }

        retrievalField = {
          triggered: true,
          trigger_reason: triggers.join('; '),
          evidence_count: evidence.length,
          pre_retrieval_decision: preDecision,
          refined,
          latency_ms: Date.now() - slowStart,
          ...(crag
            ? {
                crag: {
                  grade: crag.grade,
                  verdict: crag.verdict,
                  confidence: crag.confidence,
                  corroboration_count: crag.corroboration_count,
                  contradiction_count: crag.contradiction_count,
                  disclosure_flag: crag.disclosure_flag,
                  grader: crag.grader,
                  ...(crag.grader_model ? { grader_model: crag.grader_model } : {}),
                  reasons: crag.reasons,
                  sources: crag.graded_sources.map((g) => ({
                    url: g.url,
                    registrable_domain: g.registrable_domain,
                    stance: g.stance,
                    content_hash: g.content_hash,
                    timestamp: g.timestamp,
                  })),
                },
              }
            : {}),
        };

        // RRL SCORING HOOK — capture the fields a future RRL delta consumes (log only, no RepID write).
        rrlField = {
          claim_hash: crypto.createHash('sha256').update(String(deliverable ?? '')).digest('hex'),
          source_credibility_grade: crag?.grade ?? 'Ambiguous',
          crag_verdict: crag?.verdict ?? 'UNCERTAIN',
          corroboration_count: crag?.corroboration_count ?? 0,
          contradiction_count: crag?.contradiction_count ?? 0,
          grader_confidence: crag?.confidence ?? 0,
          disclosure_fired: crag?.disclosure_flag ?? true,
          abstain_fired: decision === 'abstain',
          retrieval_source_count: evidence.length,
          hal_decision: decision,
          refined,
        };
        try {
          rrlTelemetrySink(rrlField);
        } catch {
          /* telemetry must never affect the request */
        }
      }
    } catch (e) {
      // The slow path must NEVER break the live decision. Any unexpected error → keep the fast path.
      console.warn(`[hal-retrieval] slow path degraded (ignored, fast-path decision kept): ${(e as Error)?.message ?? String(e)}`);
    }
  }

  // ---------------------------------------------------------------------------
  // GROUND-TRUTH GATE — our own facts get the last word about our own systems.
  //
  // Runs AFTER the quorum, not instead of it: the quorum's hal_score and verdicts
  // stay intact and observable, and only `decision` can move. That costs the
  // provider calls even when the corpus decides, which is the price of keeping
  // the two signals independently auditable.
  //
  // Two directions, both real:
  //   contradicted → force 'vetoed'. Catches internal falsehoods the external
  //                  quorum cannot detect, e.g. "contracts are on Ethereum
  //                  mainnet" (recorded wrong_value). This makes HAL STRICTER.
  //   corroborated → soften 'vetoed' to 'flagged': nobody is punished for a claim
  //                  outside models cannot know, and nothing is cleared either. Until
  //                  2026-12-24 this lifted a veto or a flag to 'clean', so a false
  //                  claim padded with one known value read as verified.
  //
  // Kill switch: HAL_GROUND_TRUTH_GATE=false. A degraded lookup changes nothing.
  let groundTruthField: GroundTruthResult | undefined;
  let groundTruthGate: FactCheckResult['ground_truth_gate'];
  if (process.env.HAL_GROUND_TRUTH_GATE !== 'false') {
    try {
      const gt = await checkGroundTruth(deliverable);
      groundTruthField = gt;
      const decisionBeforeGate = decision;

      if (gt.degraded) {
        console.warn(`[ground-truth-gate] degraded (decision '${decision}' unchanged): ${gt.reason}`);
      } else if (gt.verdict === 'contradicted' && decision !== 'vetoed') {
        console.log(`[ground-truth-gate] '${decision}' -> 'vetoed': ${gt.reason}`);
        decision = 'vetoed';
        decision_reason = gt.reason;
      } else if (gt.verdict === 'corroborated' && decision === 'vetoed') {
        console.log(`[ground-truth-gate] 'vetoed' -> 'flagged': ${gt.reason}`);
        decision = 'flagged';
        decision_reason = gt.reason;
      }
      if (!gt.degraded && (gt.verdict === 'corroborated' || gt.verdict === 'contradicted')) {
        groundTruthGate = { verdict: gt.verdict, decision_before: decisionBeforeGate, decision_after: decision };
      }
    } catch (e: any) {
      // Belt and braces: checkGroundTruth already never throws.
      console.warn(`[ground-truth-gate] threw (ignored, decision kept): ${e?.message ?? String(e)}`);
    }
  }

  return {
    hal_score, decision, verdicts, providers_used, families_used, families, independent_hosts, agreement, degraded: quorumCount < 2, latency_ms,
    false_families: falseFams.length, false_providers: ok.filter((v) => v.verdict === 'FALSE').length,
    true_families: trueFams.length, true_providers: ok.filter((v) => v.verdict === 'TRUE').length,
    ...(groundTruthField && !groundTruthField.degraded && groundTruthField.verdict === 'corroborated' ? { ground_truth_corroborated: true } : {}),
    ...(groundTruthField && !groundTruthField.degraded && groundTruthField.verdict === 'contradicted' ? { ground_truth_contradicted: true } : {}),
    // Only while the decision still stands as a veto: a later gate (ground truth corroborating) may have lifted it.
    ...(retrievalContradicted && decision === 'vetoed' ? { retrieval_contradicted: true } : {}),
    // Only while the decision still stands as clean: a later gate (ground truth contradicting) may have vetoed it.
    ...(retrievalCorroborated && decision === 'clean' ? { retrieval_corroborated: true } : {}),
    quorum, provider_health: { attempted: attemptedForSummary, succeeded: providers_used, failed, ...(late.length ? { late } : {}), ...skipped, ...standInField },
    ...(groundTruthField ? { ground_truth: groundTruthField } : {}),
    ...(groundTruthGate ? { ground_truth_gate: groundTruthGate } : {}),
    ...(decision_reason ? { decision_reason } : {}),
    ...(quorum_note ? { quorum_note } : {}),
    ...(sbfaField ? { sbfa: sbfaField } : {}),
    ...(familiesUnmapped.length ? { families_unmapped: familiesUnmapped } : {}),
    ...(weightDedupField ? { weight_dedup: weightDedupField } : {}),
    ...(retrievalField ? { retrieval: retrievalField } : {}),
    ...(rrlField ? { rrl: rrlField } : {}),
  };
}

/**
 * Resolve fact-check thresholds from env (Phase 1 — runtime-tunable, no
 * redeploy). Defaults: veto 0.5 (clear majority confidently-false), flag 0.35.
 * Calibration max-F1 was veto≈0.30 (more aggressive); set HAL_VETO_THRESHOLD
 * to tune. Clamped to [0,1]; flag never above veto.
 */
export function factCheckOptsFromEnv(): { vetoThreshold: number; flagThreshold: number } {
  const num = (v: string | undefined, d: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 && n <= 1 ? n : d;
  };
  const vetoThreshold = num(process.env.HAL_VETO_THRESHOLD, 0.5);
  const flagThreshold = Math.min(num(process.env.HAL_FLAG_THRESHOLD, 0.35), vetoThreshold);
  return { vetoThreshold, flagThreshold };
}

/**
 * Build the free-tier fact-check provider set from env (groq + cerebras +
 * fireworks). 3 providers → majority vote + non-degraded agreement. Only
 * key-present providers are included. Models overridable via HAL_S2_*_MODEL.
 * (Fireworks default kimi-k2p5 is verbose but populates `content`; gpt-oss-120b
 * is a reasoning model with empty content — avoid.)
 */
/**
 * Per-provider enablement map for the fact-check quorum. Keys mirror the
 * HAL_S2_ENABLE_<X> env flags. groq is the only PURE always-on host (key-
 * presence only). cerebras is gated by HAL_S2_ENABLE_CEREBRAS but defaults ON
 * (flag unset → on) so today's behavior is unchanged; everything else is opt-in
 * (default OFF). `buildFactCheckProviders()` derives this from env; the runtime-
 * config layer (`src/hal/config.ts`) derives it from repid_config → env →
 * default and passes it here, so a provider can be flipped from mobile/SQL with
 * no redeploy.
 */
export interface FactCheckProviderEnable {
  groq: boolean;
  cerebras: boolean;
  fireworks: boolean;
  deepseek: boolean;
  gemini: boolean;
  mistral: boolean;
  qwen: boolean;
  /** OpenRouter (aggregator) — last-resort backfill family; optional so existing callers compile. */
  openrouter?: boolean;
  /** Gloo (router) — opt-in, never auto-backfilled. Optional so existing callers compile. */
  gloo?: boolean;
  /** Anthropic direct — independent `claude` family, escalation tier. Optional so callers compile. */
  anthropic?: boolean;
  /** Z.AI direct — the `glm` family from the vendor's free tier. Optional so callers compile. */
  zai?: boolean;
  /**
   * Together.ai — the `llama` family on its free tier. OPT-IN, and deliberately NOT
   * auto-backfilled: see the provider block for why this follows nvidiaNim rather than zai.
   * Optional so callers compile.
   */
  together?: boolean;
  /**
   * NVIDIA NIM direct — the `nvidia` (Nemotron) family from NVIDIA's own hosted
   * gateway. Opt-in, NEVER auto-backfilled (a stray key must not silently widen
   * the load-bearing quorum). Optional so existing callers compile.
   */
  nvidiaNim?: boolean;
}

/**
 * HAL QUORUM AUTO-BACKFILL (2026-07-07, HAL_QUORUM_AUTOBACKFILL, default true).
 * When groq AND cerebras both 429 under burst the base quorum drops below
 * MIN_QUORUM_FOR_VETO=2 and NO verdict can form. To keep the quorum alive we
 * auto-include the next cheapest LIVE families whenever their KEY is present —
 * deepseek → gemini → mistral → openrouter (cheapest-first, so the R6
 * cost-ordered assembly still only PAYS for them when the free tier can't form a
 * quorum). A provider is only ever added if its API key is present.
 * Reversible: set HAL_QUORUM_AUTOBACKFILL=false to restore pure per-provider
 * gating (a passed `enabled.X=true` / HAL_S2_ENABLE_<X>=true still force-includes).
 */
function quorumAutoBackfillOn(): boolean {
  return process.env.HAL_QUORUM_AUTOBACKFILL !== 'false';
}

/**
 * Build the fact-check provider set for a given enablement map. A provider is
 * included only when it is BOTH enabled AND its API key is present. Model
 * defaults / overrides are unchanged (HAL_S2_*_MODEL still apply).
 */
/** A provider deliberately NOT called, with the reason a reader needs to act on it. */
export type FactCheckProviderSkip = { name: string; reason: string };

/**
 * Why cerebras is being left out of the quorum, or null if it is not being left out.
 *
 * THERE IS NO CEREBRAS DEFAULT MODEL ANY MORE, and that is the fix, not an omission. Both ids
 * this repo has ever shipped are in RETIRED_MODELS: 4.7 archived by the vendor mid-day on
 * 2026-08-17, and 4.6 — picked from documentation to replace it, shipped under an explicit
 * NOT_CHECKED caveat — 404ing `model_not_found` on every call it ever made. A default that
 * cannot answer is not a default; it is a guaranteed wasted request on every fact-check,
 * reported as a `partial` quorum. Naming a THIRD id would need evidence, and the only thing
 * reachable from a dev sandbox is a docs page — which is precisely what produced 4.6.
 *
 * THE BUILDER AND THE REPORTER BOTH CALL THIS, so a response can never claim a skip that did
 * not happen, nor stay silent about one that did.
 *
 * WHY THIS OVERRULES AN OPERATOR OVERRIDE, where the sibling guard on gemini deliberately does
 * not (`tests/hal-gemini-model-default.test.ts`: "an override may legitimately be anything").
 * That list is a test-side assertion about what the DEFAULT may be and never blocks a call.
 * This blocks at runtime because the facts differ in kind: gemini's retirement was inferred
 * from documentation, while these are measured against this system's own ledger — and the
 * override IS the live production bug, since production pins HAL_S2_CEREBRAS_MODEL to an
 * archived id. A guard on the default alone would have fixed nothing where it mattered.
 *
 * THE OPERATOR KEEPS THE LAST WORD, which is what makes a runtime block defensible:
 * HAL_S2_CEREBRAS_ALLOW_DEAD_MODEL=true forces the provider back in unchanged. Setting
 * HAL_S2_CEREBRAS_MODEL to any live id does the same. Neither needs a release — the list is
 * our belief about the vendor, and an operator who has just been granted access must not have
 * to wait for us to agree.
 */
export function cerebrasDeadModelSkip(): FactCheckProviderSkip | null {
  // NO KEY and OFF-BY-FLAG are different facts, and reporting either as a dead-model skip sends
  // the reader to the wrong fix — "rotate the model id" when the answer is "add a credential".
  // Caught by the test that asserts an unkeyed build claims no skip at all.
  if (!process.env.CEREBRAS_API_KEY?.trim()) return null;
  if (process.env.HAL_S2_ENABLE_CEREBRAS === 'false') return null;

  const model = process.env.HAL_S2_CEREBRAS_MODEL?.trim();
  const revive = 'Set HAL_S2_CEREBRAS_MODEL to a live id to rejoin the quorum.';

  // NOT CONFIGURED IS CHECKED BEFORE THE ALLOW FLAG, and the order is load-bearing: the flag
  // means "call this retired id anyway", which is meaningless when there is no id. Checking it
  // first would make an operator who set only the flag lose the provider AND the explanation —
  // the silent absence this whole change exists to eliminate.
  if (!model) {
    return {
      name: 'cerebras',
      reason:
        `not called: no model configured, and every id this build has shipped is retired ` +
        `(${retiredModelsFor('cerebras').map((m) => `${m.id}, ${m.died}`).join('; ')}). ${revive}`,
    };
  }
  if (process.env.HAL_S2_CEREBRAS_ALLOW_DEAD_MODEL === 'true') return null;
  if (!isRetiredModel(model)) return null;
  return {
    name: 'cerebras',
    reason:
      `not called: configured model '${model}' is retired and 404s on every call. ${revive} ` +
      `Or set HAL_S2_CEREBRAS_ALLOW_DEAD_MODEL=true to call it anyway.`,
  };
}

/**
 * Resolve which model id this provider should actually call, and why.
 *
 * THE DEFAULT ANSWER IS "THE ONE YOU CONFIGURED". This only ever departs from the operator override
 * or the shipped default when one of those has been MEASURED — on this credential, in our own
 * ledger — to be dead, and only then does it consult the vendor's live model list for a
 * replacement. With both caches cold (every process, until the first background refresh completes)
 * `catalogIsMeasured` is false and `isMeasuredDead` is false for everything, so this returns the
 * configured id unchanged and the builder behaves exactly as it did before this existed.
 *
 * `familiesTaken` is threaded through the builder in push order, so each provider is picked knowing
 * which independent families the quorum has already bought. That is the whole point: the quorum's
 * claim is cross-examination across INDEPENDENT families, so a replacement that adds a family the
 * panel lacks is worth more than a marginally faster one inside a family already covered.
 */
/**
 * THE CATALOG KEY AND THE LEDGER KEY ARE NOT THE SAME KEY, and conflating them corrupts selection.
 *
 * A quorum member is identified three different ways, and gemini-via-OpenRouter is the case where
 * all three differ at once:
 *   - `name` 'gemini'      what the verdict is reported under, and what lands in llm_call_log
 *   - HOST   'openrouter'  whose `/models` list is authoritative for the slug we must send
 *   - slug   'google/gemini-3.5-flash'   valid ONLY on that host
 *
 * Looking the catalog up under 'gemini' there would offer Google's own ids — `gemini-2.5-flash` —
 * and selecting one would post a direct-endpoint slug to OpenRouter, which must 404. That is this
 * module handing the caller a guaranteed-dead id: precisely the bug it was written to remove,
 * reintroduced one layer up. The same applies to every or-* member.
 *
 * So the catalog is keyed by HOST and the ledger by REPORTED NAME, separately and explicitly.
 */
export function resolveModelFor(
  ledgerProvider: string,
  envVar: string,
  staticDefault: string | undefined,
  familiesTaken: ReadonlySet<string>,
  catalogProvider: string = ledgerProvider,
  /**
   * Drop the operator pin from consideration for this one resolution.
   *
   * ONLY for a caller that has ALREADY established the pin is not callable — today that is the
   * cerebras site, where `cerebrasDeadModelSkip()` has decided the configured id is retired and
   * refuses to dial it. Having refused it, continuing to let it win precedence would mean the
   * provider is dropped while a model the key CAN reach sits unused in the catalog.
   *
   * `selectModel` is deliberately NOT changed to do this itself: its rule is that an operator
   * override is honoured unless the LEDGER measured it dead, because an operator may legitimately
   * know about a model our static list does not. That contract stays. This is the narrow case
   * where the refusal has already happened one layer up, and the operator still has the last word
   * via HAL_S2_CEREBRAS_ALLOW_DEAD_MODEL, which suppresses the skip entirely and never reaches here.
   */
  ignoreOperatorModel = false,
): ModelChoice {
  return selectModel({
    provider: ledgerProvider,
    operatorModel: ignoreOperatorModel ? undefined : process.env[envVar]?.trim(),
    staticModel: staticDefault,
    catalogModels: catalogModelsFor(catalogProvider),
    catalogMeasured: catalogIsMeasured(catalogProvider),
    isMeasuredDead: (m) => isMeasuredDead(ledgerProvider, m),
    isStaticallyRetired: isRetiredModel,
    familiesTaken,
    familyOf: (m) => familyOfResolved(m),
  });
}

export function buildFactCheckProvidersWith(enabled: FactCheckProviderEnable): FactCheckProviderCfg[] {
  const out: FactCheckProviderCfg[] = [];
  /**
   * Families already bought, in push order. Seeded empty and updated by `add()` so that
   * cheapest-first ordering also becomes independence-first ordering: the earlier a provider is
   * considered, the more of the family space is still open to it.
   */
  const familiesTaken = new Set<string>();

  /**
   * Push a provider after resolving its model against the live catalog + ledger.
   *
   * Returns false (and pushes nothing) when nothing is reachable — a provider with no callable
   * model must be SKIPPED, never dialled. A guaranteed-404 call costs a request and a slot in the
   * quorum and then reports the quorum as `partial`, which is the exact production bug this whole
   * change exists to end.
   */
  const add = (
    cfg: Omit<FactCheckProviderCfg, 'model'>,
    envVar: string,
    staticDefault: string | undefined,
    /** The HOST whose `/models` list is authoritative — see resolveModelFor. Defaults to cfg.name. */
    catalogProvider: string = cfg.name,
    /** See resolveModelFor — only the cerebras site sets this, after its skip guard has fired. */
    ignoreOperatorModel = false,
  ): boolean => {
    const choice = resolveModelFor(cfg.name, envVar, staticDefault, familiesTaken, catalogProvider, ignoreOperatorModel);
    if (!choice.model) {
      console.warn(`[hal] quorum: ${cfg.name} not added — ${choice.reason}`);
      return false;
    }
    const family = cfg.family ?? familyOfResolved(choice.model);
    if (choice.substituted) {
      console.warn(`[hal] quorum: ${cfg.name} model substituted — ${choice.reason}`);
    }
    out.push({ ...cfg, model: choice.model, family, ...(choice.substituted ? { selection: choice } : {}) });
    familiesTaken.add(family);
    return true;
  };
  // Auto-backfill: OR the passed enable flag with the default-on backfill so a backfill family is
  // included when EITHER it was explicitly enabled OR (autobackfill on AND its key is present). This
  // preserves cheapest-first ordering (deepseek → gemini → mistral → openrouter appear in that order).
  const ab = quorumAutoBackfillOn();
  // S-QUORUM (2026-06-02): groq llama-3.3-70b-versatile 429s on the free tier under any burst;
  // llama-3.1-8b-instant has a far higher free RPM and returns the same clean JSON verdict.
  //
  // MODEL DEATH, MEASURED LIVE 2026-08-25. Both defaults below 404'd in production, and the
  // quorum had silently been running on 3 of 5 providers:
  //     groq     → "The model `llama-3.1-8b-instant` does not exist or you do not have access"
  //     cerebras → "Model zai-glm-4.7 is archived and unavailable for the organization"
  // Neither was an outage. Groq SHUT DOWN llama-3.1-8b-instant on 2026-08-16 and cerebras
  // deprecated zai-glm-4.7 on 2026-08-17 — two scheduled vendor deprecations a day apart, and
  // nothing here noticed. `provider_health` reported it honestly in every single response; no
  // human reads per-response JSON, so honest-but-unread is indistinguishable from fine.
  //
  // The replacements are Groq's own documented migration target and cerebras' still-live prior
  // version. THEY ARE DOCUMENTATION-SOURCED, NOT MEASURED — no provider key is reachable from a
  // dev sandbox, so the only real verification is post-deploy against provider_health. Treat a
  // green build here as NOT_CHECKED on these two strings.
  const g = process.env.GROQ_API_KEY?.trim();
  if (g && enabled.groq) {
    add({ name: 'groq', endpoint: PROVIDER_URLS.groqChatCompletions, apiKey: g }, 'HAL_S2_GROQ_MODEL', 'openai/gpt-oss-20b');
  }
  // CEREBRAS HAS NO DEFAULT MODEL, deliberately — see cerebrasDeadModelSkip(). The replacement
  // named in the NOT_CHECKED caveat above never worked: the ledger says every call it made
  // 404'd, so both ids this repo has shipped are now in RETIRED_MODELS. Without an id from
  // HAL_S2_CEREBRAS_MODEL there is nothing live to dial, and inventing a third one from the only
  // source a sandbox can reach — a docs page — is exactly what produced the dead one.
  //
  // The skip is REPORTED, never silent: `provider_health.skipped` carries the reason and the
  // recovery. That is the whole point. An unreported skip would make cerebras look like a
  // provider that was never configured — the failure mode `hal-gemini-model-default.test.ts`
  // was written about — and a reported 404 is already better than a silent absence, so only a
  // reported SKIP is an improvement on the bug this replaces.
  //
  // R6/2026-06-04 — fireworks DROPPED from the quorum (account suspended 2026-06-04 → 100% fail, ~31%
  // of calls wasted). Opt-in only (default OFF); never auto-backfilled. Reversible: flip the flag.
  const f = process.env.FIREWORKS_API_KEY?.trim();
  if (f && enabled.fireworks) out.push({ name: 'fireworks', endpoint: PROVIDER_URLS.fireworksChatCompletions, apiKey: f, model: process.env.HAL_S2_FIREWORKS_MODEL ?? 'accounts/fireworks/models/kimi-k2p5' });
  // R4 — DeepSeek (cheap paid) is the most reliable quorum anchor so a >= 2-family quorum forms even
  // when the free tiers (groq/cerebras) throttle under prod burst. Cheapest backfill member → first.
  const d = process.env.DEEPSEEK_API_KEY?.trim();
  if (d && (enabled.deepseek || ab)) {
    add({ name: 'deepseek', endpoint: PROVIDER_URLS.deepseekChatCompletions, apiKey: d, family: 'deepseek' }, 'HAL_S2_DEEPSEEK_MODEL', 'deepseek-chat');
  }
  // R5 — additional independent families so >= 2 families assemble even when groq/cerebras throttle.
  // Auto-backfilled when their key is present (HAL_QUORUM_AUTOBACKFILL); else opt-in per enable flag.
  //
  // GEMINI RE-ROUTE (2026-07-08): the DIRECT Gemini endpoint 429s "credits depleted" (paid Gemini
  // credits exhausted), so the gemini family contributed 0 real votes. When an OpenRouter key is
  // present we re-route the gemini family THROUGH OpenRouter (funded, ~$9.68 balance) — same
  // OpenAI-compatible shape, family stays 'gemini'. `google/gemini-3.5-flash` is verified LIVE on the
  // OpenRouter /models list and returns real content (200, not the direct API's 429). This revives the
  // second family without a separate provider. Falls back to the direct endpoint when no OpenRouter key
  // (using the direct API's own default model). Reversible: HAL_S2_GEMINI_VIA_OPENROUTER=false forces
  // the direct endpoint. Model override: HAL_S2_GEMINI_MODEL (must match the chosen endpoint's slugs).
  const gm = process.env.GEMINI_API_KEY?.trim();
  const orForGemini = process.env.OPENROUTER_API_KEY?.trim();
  //
  // ══ DIRECT IS NOW THE DEFAULT (2026-08-28). This inverts the 2026-07-08 decision below. ══
  //
  // That decision was correct when it was made and its stated premise has since expired. It reads
  // "the DIRECT Gemini endpoint 429s 'credits depleted' … so the gemini family contributed 0 real
  // votes". MEASURED against our own ledger on 2026-08-28, that is no longer what the direct path
  // does: `gemini-2.5-flash` on the Google endpoint has **339 successes and zero recorded
  // failures**, most recently 2026-08-22. The depleted-credits era belonged to `gemini-2.0-flash`,
  // which Google retired, and to a wave of 503s — neither of which describes the endpoint today.
  //
  // WHY THE RE-ROUTE IS NOW THE MORE EXPENSIVE OPTION. Routing gemini through OpenRouter puts two
  // of the quorum's families on ONE account and ONE credit pool, and `MIN_QUORUM_FOR_VETO` is 2 —
  // so a single billing event can take the panel to its floor. That pool has run dry repeatedly:
  // `google/gemini-3.5-flash` carries **8,762 failures against 16,643 successes**, the sample being
  // `HTTP 402 … requires more credits`. It is a real, recurring, single point of failure.
  //
  // STATED PRECISELY, because the stronger version of this claim is not supported: over the 14 days
  // to 2026-08-28, 43 quorums ran both gemini-via-OpenRouter and openrouter, and **zero** had both
  // fail. The shared pool is a demonstrated fragility, NOT a demonstrated co-failure. The case for
  // direct rests on the 402 history and on independence, not on a correlation we have not measured.
  //
  // FAIL-BACK IS AUTOMATIC. If the ledger later measures the direct model dead, this falls back to
  // OpenRouter on its own. `HAL_S2_GEMINI_VIA_OPENROUTER=true` forces the re-route; `=false` forces
  // direct. Unset now means direct-when-keyed, which is the change.
  const directGeminiModel = process.env.HAL_S2_GEMINI_MODEL?.trim();
  // ENDPOINT-SCOPED OVERRIDE, and this is load-bearing rather than fussy: the two paths do not share
  // a slug namespace. Direct wants `gemini-2.5-flash`; OpenRouter wants `google/gemini-3.5-flash`.
  // A single env var applied to whichever endpoint we happened to pick would hand one of them a
  // string it must 404 on — swapping the route would silently break the model. The '/' is what
  // tells them apart, so an override only applies to the endpoint whose shape it matches.
  const overrideIsOpenRouterSlug = !!directGeminiModel?.includes('/');
  const geminiForcedViaOr = process.env.HAL_S2_GEMINI_VIA_OPENROUTER === 'true';
  const geminiForcedDirect = process.env.HAL_S2_GEMINI_VIA_OPENROUTER === 'false';
  const directGeminiDead = isMeasuredDead('gemini', directGeminiModel || 'gemini-2.5-flash');
  const geminiViaOpenRouter =
    !!orForGemini && !geminiForcedDirect && (geminiForcedViaOr || !gm || directGeminiDead);
  const geminiHold = gateGeminiUnderHold(halAllowPaid());
  if ((gm || orForGemini) && (enabled.gemini || ab)) {
    // FREE-TIER HOLD: do not dial Google's prepaid direct endpoint. The gemini family
    // still votes via OpenRouter's live :free Gemma slug when an OR key is present.
    if (geminiHold.skipDirect && orForGemini) {
      console.warn(`[hal] free-tier gate: ${geminiHold.reason}`);
      add(
        { name: 'gemini', endpoint: PROVIDER_URLS.openrouterChatCompletions, apiKey: orForGemini, family: 'gemini' },
        '__unset__',
        geminiHold.openRouterFreeSlug,
        'openrouter',
        true,
      );
    } else if (geminiHold.skipDirect) {
      console.warn(`[hal] free-tier gate: ${geminiHold.reason} — no OPENROUTER_API_KEY, gemini family omitted`);
    } else if (geminiViaOpenRouter) {
      if (directGeminiDead && gm) {
        console.warn(
          `[hal] quorum: gemini failing back to OpenRouter — the direct model has been MEASURED dead. ` +
            `This puts gemini and openrouter on one account; set HAL_S2_GEMINI_MODEL to a live direct id to split them again.`,
        );
      }
      add(
        { name: 'gemini', endpoint: PROVIDER_URLS.openrouterChatCompletions, apiKey: orForGemini!, family: 'gemini' },
        overrideIsOpenRouterSlug ? 'HAL_S2_GEMINI_MODEL' : '__unset__',
        'google/gemini-3.5-flash',
        'openrouter', // the HOST — its slugs, not Google's. See resolveModelFor.
      );
    } else if (gm) {
      // RETIRED-MODEL FIX 2026-08-04. The default was `gemini-2.0-flash`, which Google
      // has retired: every call on this endpoint returns HTTP 404 "This model is no
      // longer available". So the gemini family was keyed, enabled, correctly
      // registered — and contributed ZERO votes to every quorum, silently. That is one
      // of the reasons live quorum width fell from 5 families to 3 (see
      // `hal/quorum-width-monitor.ts`), and nothing surfaced it because a provider that
      // always fails looks identical to a provider that was never configured.
      //
      // Verified on THIS endpoint 2026-08-04: gemini-2.5-flash, gemini-flash-latest,
      // gemini-2.5-flash-lite and gemini-3.5-flash all return 200; gemini-2.0-flash
      // returns 404. Note the /models list still ADVERTISES the retired slug, so the
      // list endpoint cannot be used to check this — only a real call can.
      //
      // PINNED, not `-latest`, deliberately. HAL's frozen accuracy claims are stated at
      // a fixed configuration; a floating alias silently changes the model underneath
      // them and turns every comparison into a measurement without its ruler
      // (CLAUDE_RULES 24). Bump it explicitly when re-measuring.
      add(
        { name: 'gemini', endpoint: PROVIDER_URLS.geminiOpenAiCompatChatCompletions, apiKey: gm, family: 'gemini' },
        overrideIsOpenRouterSlug ? '__unset__' : 'HAL_S2_GEMINI_MODEL',
        'gemini-2.5-flash',
      );
    }
  }
  const ms = process.env.MISTRAL_API_KEY?.trim();
  if (ms && (enabled.mistral || ab)) {
    add({ name: 'mistral', endpoint: PROVIDER_URLS.mistralChatCompletions, apiKey: ms, family: 'mistral' }, 'HAL_S2_MISTRAL_MODEL', 'mistral-small-latest');
  }
  // Z.AI DIRECT — the `glm` family bought from the vendor instead of a reseller.
  //
  // WHY THIS IS HERE AND NOT ONLY IN THE ROUTER. src/providers/zai.ts has existed and reads the
  // same ZAI_API_KEY, but it serves src/providers/router.ts only; its own header says so — "this
  // does not widen HAL quorum on its own". So the key could be set and the quorum would still have
  // no GLM voice. That is the gap this closes: the credential now buys the family it names.
  //
  // IT REPLACES A FAMILY THE QUORUM CURRENTLY LOSES. `glm` reached the panel through cerebras, and
  // cerebras' shipped ids are retired (see cerebrasDeadModelSkip) — measured on production
  // 2026-08-28, the panel ran four families with glm absent. Z.AI publishes GLM on a permanently
  // free tier, so this restores the fifth family at zero marginal cost, from the vendor, on its own
  // account and its own credit pool — independence in the billing sense as well as the model sense,
  // which is the property MIN_QUORUM_FOR_VETO=2 actually depends on.
  //
  // OpenAI-compatible wire format, so no dialect is needed. Default `glm-4.5-flash`: GLM-4.7 is
  // also free but rate-limits harder, and Flash is the one that survives a continuous loop
  // (src/providers/zai.ts records the same choice for the same reason).
  //
  // AUTO-BACKFILLED like the other free families: key presence is the trigger, HAL_S2_ENABLE_ZAI
  // forces it on and HAL_QUORUM_AUTOBACKFILL=false restores pure per-provider gating.
  const z = process.env.ZAI_API_KEY?.trim();
  if (z && (enabled.zai || ab)) {
    const zaiGate = gateZaiModel({
      operatorModel: process.env.HAL_S2_ZAI_MODEL?.trim(),
      freeDefault: 'glm-4.5-flash',
      allowPaid: halAllowPaid(),
    });
    if (zaiGate.ignoreOperatorModel) console.warn(`[hal] free-tier gate: ${zaiGate.reason}`);
    if (!halAllowPaid()) {
      out.push({
        name: 'zai',
        endpoint: PROVIDER_URLS.zaiChatCompletions,
        apiKey: z,
        model: zaiGate.staticDefault,
        family: 'glm',
        tier: 'free',
      });
      familiesTaken.add('glm');
    } else {
      add(
        { name: 'zai', endpoint: PROVIDER_URLS.zaiChatCompletions, apiKey: z, family: 'glm' },
        'HAL_S2_ZAI_MODEL',
        zaiGate.staticDefault,
        'zai',
        zaiGate.ignoreOperatorModel,
      );
    }
  }
  // TOGETHER.AI — the `llama` family on its free tier. Groq's live model is
  // openai/gpt-oss-20b (family `openai`), so a Together Llama vote is an INDEPENDENT
  // family rather than a groq duplicate — which is the property FREE_WAVE_STOP_FAMILIES
  // and MIN_QUORUM_FOR_VETO actually depend on. Ported from #743, which is otherwise
  // superseded: main already carries that PR's cost-ordered escalation (in a stronger
  // form — a free-wave stop at three families rather than its two) and its zai paid-model pin (via
  // gateZaiModel's free-default whitelist, which does not need to name glm-5-turbo).
  //
  // OPT-IN, NOT AUTO-BACKFILLED — `enabled.together` with no `|| ab`, and this is a
  // DELIBERATE DEVIATION from #743, which backfilled it on key presence "like zai".
  // This is a NEW outbound host, and the rule this repo already wrote for nvidiaNim
  // applies with more force to a vendor the quorum has never dialled: "a stray key must
  // not silently widen the load-bearing quorum". Set HAL_S2_ENABLE_TOGETHER=true to use it.
  //
  // The egress boundary is inherited, not re-implemented: queryProvider asserts
  // assertPromptEgressAllowed(cfg.endpoint, 'prompt') for every provider, so this host is
  // refused under ONLY_ATTESTATIONS_LEAVE exactly like the others.
  //
  // NOT_CHECKED: no live call was made from this sandbox — neither the key's validity nor
  // the model id. First real verification is post-deploy `provider_health`.
  const tg = process.env.TOGETHER_API_KEY?.trim();
  if (tg && enabled.together) {
    add(
      {
        name: 'together',
        endpoint: PROVIDER_URLS.togetherChatCompletions,
        apiKey: tg,
        family: 'llama',
        tier: 'free',
      },
      'HAL_S2_TOGETHER_MODEL',
      'meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo',
    );
  }
  // NVIDIA NIM — the `nvidia` (Nemotron) family bought DIRECT from NVIDIA's hosted gateway,
  // OpenAI-compatible so no dialect is needed. Reads NVIDIA_NIM_API_KEY.
  //
  // OPT-IN ONLY, and deliberately NOT auto-backfilled (`enabled.nvidiaNim` with no `|| ab`): a key
  // appearing in env must NOT silently add a voice to the load-bearing quorum before its effect on
  // the aggregate has been measured (task requirement 3; the fireworks block above is the precedent).
  //
  // FAMILY IS DECLARED 'nvidia' EXPLICITLY, matching the `or-nemotron` OpenRouter member. That makes
  // two things true and one thing the operator's responsibility:
  //   - Nemotron is NVIDIA's own architecture, independent of the always-on groq(llama)/cerebras(glm)
  //     families — so it is a genuine additional vote toward MIN_QUORUM_FOR_VETO=2, and
  //   - if `HAL_S2_ENABLE_FRONTIER_FREE` is also on, `or-nemotron` is ALSO family 'nvidia' on OpenRouter,
  //     so the two DEDUPE to one family vote (correct — same weights, different host), never two.
  //   - OVERRIDE CAVEAT: `HAL_S2_NVIDIA_NIM_MODEL` can point NIM at a non-Nemotron model this gateway
  //     also serves (llama/deepseek/qwen). The declared family stays 'nvidia', so an operator who
  //     switches to e.g. a Llama model MUST account for the collapse with groq's llama family
  //     themselves — the label will no longer match the weights. Prefer a Nemotron id.
  //
  // MODEL IS MEASURED (2026-12-22), and it replaces one that was not: the earlier default,
  // nemotron-4-340b-instruct, came from a docs page and is not in this gateway's live /v1/models list.
  // Nemotron 3 Ultra, on 40 hal-v1-frozen rows @ 18663b1a5e4a with this file's own prompt and 512-token
  // budget: answered 35, 34 right, p50 2.5 s (2 ran out of tokens, 2 were rate limited, 1 HTTP 502).
  // SLOW UNDER LOAD: with 5 checks at once the median check took 15 s, so turn it on for a Cerebras
  // outage, not as a standing voter.
  // The smaller nemotron-3.5-lightning spends the whole 512 tokens thinking and rarely answers: do not
  // switch to it without raising the budget. Override with HAL_S2_NVIDIA_NIM_MODEL. A NIM that does not
  // answer returns an ERROR verdict and is left out of aggregation, never scored as a zero.
  //
  // KEY NAME. The canonical name is NVIDIA_NIM_API_KEY and that IS the name now saved
  // [MEASURED 2026-09-09, names only, from the operator's own rename: `.env.master` holds exactly
  // one NIM variable and it is NVIDIA_NIM_API_KEY]. This comment previously said the saved
  // credential was NIM_API_KEY — true when written on 2026-09-08, false the moment it was renamed.
  //
  // The NIM_API_KEY fallback is therefore NO LONGER the primary path; it is a compatibility shim
  // for any environment still carrying the old name. Whether Railway carries either name is
  // NOT CHECKED from here. Do not delete the fallback on the strength of one machine's env file —
  // that is a deployment question, not a code-reading one. If NEITHER name is present the provider
  // is simply absent (nothing to dial), which is the correct keyless behaviour.
  const nim = (process.env.NVIDIA_NIM_API_KEY ?? process.env.NIM_API_KEY)?.trim();
  if (nim && enabled.nvidiaNim && process.env.HAL_S2_ENABLE_NIM === 'true') {
    add(
      { name: 'nvidia-nim', endpoint: PROVIDER_URLS.nvidiaNimChatCompletions, apiKey: nim, family: 'nvidia', tier: 'escalation' },
      'HAL_S2_NVIDIA_NIM_MODEL',
      'nvidia/nemotron-3-ultra-550b-a55b',
    );
  }
  // OpenRouter — LAST backfill resort (aggregator). Its family derives from the configured model, so the
  // DEFAULT is a QWEN model — a family distinct from the always-on hosts (groq=llama, cerebras=glm) and
  // the other backfill families (deepseek/gemini/mistral). A llama default would collapse with groq and
  // break the family-independence quorum.
  //
  // DEAD-SLUG FIX (2026-07-08): the prior default `qwen/qwen-2.5-72b-instruct:free` was RETIRED and 404s
  // on the OpenRouter API (verified against the live /models list + a real completion call — 404), so
  // OpenRouter contributed 0 votes and the quorum fell back to the extractor ~half the time. The live
  // slugs are the PAID `qwen/qwen-2.5-72b-instruct` (verified 200 + real content) and the `:free`
  // qwen3 variants — but the free variants 429 hard under any load (verified), which defeats a backfill
  // whose whole job is to fire when the free tiers throttle. So the default is the cheap PAID qwen
  // ($0.36/M in, ~$0 per verdict; we have OpenRouter balance). Override via HAL_S2_OPENROUTER_MODEL
  // (pick a family not already present, else it counts as ONE vote with it) — verify the slug is on the
  // live /models list first.
  const or = process.env.OPENROUTER_API_KEY?.trim();
  if (or && (enabled.openrouter || ab)) {
    // FREE-TIER GATE (Sean 2026-09-10): the paid default `qwen/qwen-2.5-72b-instruct` and any paid
    // HAL_S2_OPENROUTER_MODEL override must NOT fire while allow_paid=false. Under the hold, fall back
    // to the verified-live `:free` slug (nvidia/nemotron-3-ultra-550b-a55b:free, same one the frontier
    // tier uses). See src/hal/hal-free-gate.ts + E:\dev\living-docs\ENGINE_HAL_GATE.md.
    const orGate = gateOpenRouterModel({
      operatorModel: process.env.HAL_S2_OPENROUTER_MODEL?.trim(),
      paidDefault: 'qwen/qwen-2.5-72b-instruct',
      freeDefault: 'nvidia/nemotron-3-ultra-550b-a55b:free',
      allowPaid: halAllowPaid(),
    });
    if (orGate.ignoreOperatorModel) console.warn(`[hal] free-tier gate: ${orGate.reason}`);
    add({ name: 'openrouter', endpoint: PROVIDER_URLS.openrouterChatCompletions, apiKey: or }, 'HAL_S2_OPENROUTER_MODEL', orGate.staticDefault, 'openrouter', orGate.ignoreOperatorModel);

    // ── CONSOLIDATION SLOTS ────────────────────────────────────────────────────────────
    // One gateway can carry several families, which is the whole point of consolidating:
    // eight vendor accounts, each with its own minimum top-up, cost real money while the
    // tokens flowing through them cost cents. MEASURED over 30 days: ~$0.21 of token spend
    // across ~22k calls. The bill is the number of RELATIONSHIPS, not the inference.
    //
    // NO SLUGS ARE HARDCODED HERE, and that is deliberate. The single default above already
    // went stale once — the previous `qwen...:free` slug was retired, 404'd on every call,
    // and OpenRouter silently contributed zero votes for weeks. A list of guessed slugs is
    // that bug once per entry. So each extra slot passes NO env override and NO static
    // default: `resolveModelFor` picks from this key's LIVE catalog, preferring a family the
    // quorum has not already claimed. A slot with nothing family-novel left to pick is
    // skipped with a logged reason rather than duplicating a family it already has.
    //
    // Default 1 — today's behaviour exactly. This is the live trust path; widening it is an
    // operator's decision, taken by setting HAL_S2_OPENROUTER_SLOTS, not by deploying this.
    const slots = Math.min(Math.max(Number(process.env.HAL_S2_OPENROUTER_SLOTS) || 1, 1), 6);
    for (let i = 2; i <= slots; i++) {
      add(
        { name: `openrouter-${i}`, endpoint: PROVIDER_URLS.openrouterChatCompletions, apiKey: or },
        `HAL_S2_OPENROUTER_MODEL_${i}`,
        undefined,
        'openrouter',
      );
    }
  }

  // ── CEREBRAS IS REGISTERED LAST ON PURPOSE, AND THE POSITION IS THE POINT. ──────────────
  //
  // `familiesTaken` is threaded in REGISTRATION order, so a provider picks its model knowing
  // only which families the providers BEFORE it have claimed. Every other member above has a
  // fixed family — an explicit cfg.family, or a static default whose family is a constant.
  // Cerebras is the only one with no default at all (deliberately, see cerebrasDeadModelSkip),
  // so it is the only one that must choose from the live catalog every time.
  //
  // Registered second, it chose against an almost-empty set and its "new to this quorum" bonus
  // was measured against a prefix rather than the panel. MEASURED on production 2026-08-28,
  // minutes after the self-healing ordering fix let it select at all:
  //
  //   SELECTED cerebras -> gemma-4-31b  "(family 'gemini', new to this quorum)"
  //
  // It was not new. The gemini provider is registered later with family 'gemini', so cerebras
  // bought a duplicate while believing it had bought independence. The family COUNT stayed
  // honest — it dedupes at count time — but the SELECTION wasted the one slot whose whole
  // purpose is to widen the panel, which is the opposite of what a family bonus is for.
  //
  // Registering it after the fixed-family members makes the bonus mean what it says: the set it
  // consults is now the panel, not a prefix of it. Safe for cost-ordered assembly, which ranks
  // by costTierOf at quorum time and settles each wave with Promise.allSettled — registration
  // order does not affect which wave a provider lands in, nor the order within one.
  // SELF-HEALING GETS FIRST REFUSAL; THE SKIP IS THE FALLBACK. THE ORDER IS THE WHOLE POINT.
  //
  // This guard used to read `&& !cerebrasDeadModelSkip()`, and the comment here claimed healing
  // superseded it. MEASURED 2026-08-28 on production: it did not, and could not. The skip fires in
  // exactly two states — no model configured, and a configured-but-retired model — and those are
  // precisely the two states where healing is worth anything. Short-circuiting on it meant `add()`
  // was never reached in either, so the only state that ever got to selection was
  // HAL_S2_CEREBRAS_ALLOW_DEAD_MODEL=true: the operator having already fixed it by hand. A
  // mechanism wired at both ends that could not run under any condition it was built for.
  //
  // Live evidence, one response: deepseek's dead pin healed from the catalog while cerebras
  // reported a skip. Same catalog, same ledger, same builder — one `&&` apart.
  //
  // THE SKIP IS NOT DELETED and must not be. With a cold catalog there is nothing to select from,
  // and dialling a known-404 id burns a request and reports the quorum `partial` — the bug the skip
  // exists to prevent. So selection is asked FIRST, and the skip stands only when selection finds
  // nothing: `add()` already reports exactly that by returning false and pushing nothing.
  //
  // The pin is dropped from consideration ONLY in the skip case (see resolveModelFor's last
  // parameter): the skip has already established that id is not callable, and leaving it winning
  // precedence would drop the family while a reachable model sits unused in the catalog. The
  // operator keeps the last word — ALLOW_DEAD_MODEL suppresses the skip and never reaches here.
  const c = process.env.CEREBRAS_API_KEY?.trim();
  const cerebrasModel = process.env.HAL_S2_CEREBRAS_MODEL?.trim();
  if (c && enabled.cerebras) {
    const pinUnusable = !!cerebrasDeadModelSkip();
    add(
      { name: 'cerebras', endpoint: PROVIDER_URLS.cerebrasChatCompletions, apiKey: c },
      'HAL_S2_CEREBRAS_MODEL',
      pinUnusable ? undefined : cerebrasModel,
      'cerebras',
      pinUnusable,
    );
    // GROQ'S STAND-IN. Groq's free tier runs out early in the day, and with it went the second family most
    // checks need. This key serves the same family, so it answers when groq does not.
    // It is NOT a second host: with it, two families can share one Cerebras outage, and `independent_hosts`
    // says so. Skipped when groq is pinned to another family, or when Cerebras already votes in this one.
    // Screened on 40 hal-v1-frozen rows @ 18663b1a5e4a: answered 40, 38 right.
    // HAL_S2_ENABLE_CEREBRAS_GPT_OSS=false drops it.
    const groq = out.find((p) => p.name === 'groq');
    if (groq && process.env.HAL_S2_ENABLE_CEREBRAS_GPT_OSS !== 'false') {
      const name = 'cerebras-gpt-oss';
      const { model } = resolveModelFor(name, 'HAL_S2_CEREBRAS_GPT_OSS_MODEL', 'gpt-oss-120b', new Set(), 'cerebras');
      const family = model && familyOfResolved(model);
      if (model && family === groq.family && !out.some((p) => p.name === 'cerebras' && p.family === family)) {
        groq.standIn = { name, endpoint: PROVIDER_URLS.cerebrasChatCompletions, apiKey: c, model, family };
      }
    }
  }
  // GLOO — opt-in, and NOT auto-backfilled. OpenAI-compatible, plain-key bearer, so it needs no
  // adapter of its own; it is the same {endpoint, apiKey, model} shape as every entry above.
  //
  // THE FAMILY FIELD IS THE LOAD-BEARING PART, not the endpoint. Gloo is a ROUTER: a model id like
  // `gloo-anthropic-claude-sonnet-4.6` is Anthropic's model reached through Gloo. Declaring gloo as
  // its own family would let the quorum count it as an independent voice when it is the SAME model
  // that an `anthropic` or `or-claude` entry may already be voting with — one model's error would
  // then form a fake quorum, which is the exact failure the family-independence audit below exists
  // to prevent. Same reasoning already applied to gemini-via-openrouter above, which declares
  // family 'gemini' rather than 'openrouter'.
  //
  // So the family DEFAULTS to the vendor the default model actually routes to, and is overridable:
  // point HAL_S2_GLOO_MODEL at a non-Anthropic model and you MUST set HAL_S2_GLOO_FAMILY to match,
  // or the audit will be counting a correlated verifier as an independent one.
  //
  // NOT MEASURED: the endpoint path and model slug are from Gloo's published API docs, not from a
  // call — no Gloo key is reachable from a dev sandbox. Both are env-overridable precisely because
  // the first live call is the real test. Default OFF, like every other opt-in provider here.
  const gl = process.env.GLOO_API_KEY?.trim();
  if (gl && enabled.gloo) {
    out.push({
      name: 'gloo',
      endpoint: process.env.HAL_S2_GLOO_ENDPOINT ?? 'https://platform.ai.gloo.com/ai/v2/chat/completions',
      apiKey: gl,
      model: process.env.HAL_S2_GLOO_MODEL ?? 'gloo-anthropic-claude-sonnet-4.6',
      family: process.env.HAL_S2_GLOO_FAMILY ?? 'anthropic',
    });
  }
  // ANTHROPIC DIRECT — the independent 5th family that was already paid for and never used.
  //
  // MEASURED on this deployment's own ledger (2026-08-28): ANTHROPIC_API_KEY has 3,374 successes
  // against 5 failures lifetime, most recently the same day, via the adversarial judge. It is the
  // most reliable credential in the fleet by success ratio, it is a family (`claude`) no other
  // quorum member covers, and it is on its own account — so unlike the or-* members it shares no
  // failure mode with OpenRouter. The only reason it was never a voter is that this builder could
  // not speak its wire format.
  //
  // ESCALATION TIER, DELIBERATELY, AND IT IS NOT A HEDGE. Under cost-ordered assembly (the default)
  // waves run free → cheap → escalation and stop the moment two families answer, so this costs
  // NOTHING while the free wave is healthy and fires only when that wave cannot form a quorum —
  // which is the exact scenario that has been leaving the panel narrow. Standing membership would
  // widen the panel on every call and would also start spending on every call; that is a cost
  // decision to make deliberately, not a side effect of adding an adapter. Promote it by setting
  // HAL_QUORUM_COST_ORDERED=false or HAL_S2_ANTHROPIC_TIER=free.
  //
  // Auto-backfilled on key presence like the other resilience members, since an escalation member
  // that never fires costs nothing to have.
  const an = process.env.ANTHROPIC_API_KEY?.trim();
  if (an && (process.env.HAL_S2_ENABLE_ANTHROPIC !== 'false') && (enabled.anthropic || ab)) {
    add(
      {
        name: 'anthropic',
        endpoint: process.env.HAL_S2_ANTHROPIC_ENDPOINT ?? PROVIDER_URLS.anthropicMessages,
        apiKey: an,
        family: 'anthropic',
        dialect: 'anthropic',
        tier: process.env.HAL_S2_ANTHROPIC_TIER === 'free' ? 'free' : 'escalation',
      },
      'HAL_S2_ANTHROPIC_MODEL',
      // The id the ledger shows answering on this key today — measured, not read off a docs page.
      'claude-haiku-4-5-20251001',
    );
  }
  // qwen stays opt-in (endpoint region varies per key) — NOT auto-backfilled.
  const qw = (process.env.QWEN_API_KEY || process.env.DASHSCOPE_API_KEY)?.trim();
  if (qw && enabled.qwen) {
    out.push({ name: 'qwen', endpoint: process.env.HAL_S2_QWEN_ENDPOINT ?? PROVIDER_URLS.qwenDashscopeChatCompletions, apiKey: qw, model: process.env.HAL_S2_QWEN_MODEL ?? 'qwen-plus', family: 'qwen' });
  }
  // FRONTIER PANEL (opt-in, HAL_S2_ENABLE_FRONTIER, default OFF → prod unchanged). Adds STRONG models
  // as standing quorum members — the panel's ceiling is set by its members, and the free 8B panel's
  // confident-wrong errors on obscure facts are exactly what a frontier voter corrects. Routed through
  // OpenRouter (OpenAI-compatible; ANTHROPIC's own API is not) — verified LIVE 2026-08-09: openai/gpt-4o
  // + anthropic/claude-sonnet-4 both 200 on this key. Distinct families (openai, anthropic) not otherwise
  // in the panel. tier 'escalation' → only fire in the standing panel when cost-ordering is OFF
  // (HAL_QUORUM_COST_ORDERED=false), which is the measured "frontier standing panel" config.
  const orFront = process.env.OPENROUTER_API_KEY?.trim();
  const frontierOn = process.env.HAL_S2_ENABLE_FRONTIER === 'true';
  if (orFront && frontierOn) {
    out.push({ name: 'or-gpt', endpoint: PROVIDER_URLS.openrouterChatCompletions, apiKey: orFront, model: process.env.HAL_S2_FRONTIER_OPENAI_MODEL ?? 'openai/gpt-4o', family: 'openai', tier: 'escalation' });
    // PREFER THE DIRECT ACCOUNT OVER THE AGGREGATOR FOR THE SAME FAMILY. `or-claude` declares
    // family 'anthropic', and so does the direct member added above — with both present they are
    // ONE vote, not two, and `assertFamilyIndependenceAtBoot` would (correctly) log a violation
    // that did not exist before the direct member was added. Dropping the routed one keeps the
    // panel honest and picks the better of the two: its own account and credit pool rather than
    // OpenRouter's shared one. Same reasoning as gemini-direct above. If the direct key is absent,
    // or-claude is added exactly as before.
    if (!out.some((p) => p.family === 'anthropic')) {
      out.push({ name: 'or-claude', endpoint: PROVIDER_URLS.openrouterChatCompletions, apiKey: orFront, model: process.env.HAL_S2_FRONTIER_ANTHROPIC_MODEL ?? 'anthropic/claude-sonnet-4', family: 'anthropic', tier: 'escalation' });
    }
  }
  // FREE FRONTIER MEMBER (opt-in, HAL_S2_ENABLE_FRONTIER_FREE, default OFF → prod unchanged).
  // DELIBERATELY INDEPENDENT of HAL_S2_ENABLE_FRONTIER: that flag's two-member panel is already a
  // MEASURED configuration (F1 0.9183 mean, n=3, rigorous-v1@596f10de18d0). Folding a third member
  // into it would silently redefine what "+ frontier" means and invalidate that recorded number —
  // the ruler problem of CLAUDE_RULES 24. A separate flag keeps the measured arm byte-identical and
  // makes this a NEW configuration width that must earn its own baseline.
  //
  // MODEL: nvidia/nemotron-3-ultra-550b-a55b:free — 550B MoE, 1M context, $0 prompt AND completion.
  // Verified LIVE 2026-08-09 against OpenRouter /api/v1/models (present, pricing 0/0) on this key.
  // The point of the experiment: the paid frontier panel bought only ~+0.01 F1 at real cost, so the
  // question is whether a frontier-CLASS voter at ZERO marginal cost reaches the same lift.
  //
  // FAMILY 'nvidia' is declared EXPLICITLY (not regex-derived) and is distinct from every other panel
  // family — groq=llama, cerebras=glm, deepseek, gemini, mistral, openrouter=qwen, or-gpt=openai,
  // or-claude=anthropic. A collision would make this ONE vote with an existing member rather than an
  // independent one, which is exactly what the family-independence quorum forbids. Not yet in
  // family-registry.ts (same gap as gpt-4o/sonnet-4 — logged as hal_family_unmapped); the explicit
  // field wins at runtime, and registering all three together is a separate, DB-touching change.
  //
  // RATE-LIMIT CAVEAT: `:free` slugs 429 hard under load (see the OpenRouter backfill note above).
  // A run where this voter 429s measures NOTHING about quality — check its vote count before reading
  // any F1 delta, per CLAUDE_RULES 24 (a dead provider is a provider failure, not a regression).
  if (orFront && process.env.HAL_S2_ENABLE_FRONTIER_FREE === 'true') {
    out.push({ name: 'or-nemotron', endpoint: PROVIDER_URLS.openrouterChatCompletions, apiKey: orFront, model: process.env.HAL_S2_FRONTIER_FREE_MODEL ?? 'nvidia/nemotron-3-ultra-550b-a55b:free', family: 'nvidia', tier: 'escalation' });
  }
  // DATA-LOCALITY: when LOCAL_LLM_BASE_URL (or OPENAI_BASE_URL) is set, redirect every openai-compat
  // fact-check provider to the local base (Ollama/vLLM/LiteLLM can host several model names on one
  // endpoint), so the verify path's prompt egress stays on the operator's own box. Every provider in
  // this builder is openai-compat, so all are redirected. Unset → endpoints unchanged (hosted path).
  const localBase = (process.env.LOCAL_LLM_BASE_URL || process.env.OPENAI_BASE_URL || '').trim();
  if (localBase) {
    // ONLY openai-compat members may be redirected. The comment this replaces said "every provider
    // in this builder is openai-compat, so all are redirected" — true when written, false the
    // moment the anthropic dialect was added below. Pointing an `/v1/messages` caller at a local
    // openai-compat server sends a body that host cannot parse, so the redirect would convert a
    // working self-hosted setup into a silently failing provider. A non-openai member is DROPPED
    // rather than redirected: under a data-locality boundary, removing a cloud caller is the
    // conservative outcome, and leaving its cloud endpoint in place would be an egress leak.
    const kept: FactCheckProviderCfg[] = [];
    for (const p of out) {
      if ((p.dialect ?? 'openai') !== 'openai') {
        console.warn(
          `[hal] quorum: dropping ${p.name} under LOCAL_LLM_BASE_URL — its ${p.dialect} wire format ` +
            `cannot be served by an openai-compat local endpoint, and redirecting it would send an ` +
            `unparseable body. Unset the local base to use it.`,
        );
        continue;
      }
      p.endpoint = resolveProviderEndpoint(p.endpoint, localBase, 'openai-compat');
      delete p.standIn; // same gateway, so no second host to ask, and its own endpoint is a cloud one
      kept.push(p);
    }
    out.length = 0;
    out.push(...kept);
  }
  // Tag the always-on hosts with their family (model-derived; explicit for clarity). CROSS-FIX
  // 2026-07-05 — registry-primary (familyOfResolved): accurate for registered models, legacy-regex
  // fallback + hal_family_unmapped log for unknowns (never throws). Providers that already declared a
  // .family above keep it.
  for (const p of out) if (!p.family) p.family = familyOfResolved(p.model);
  // HAL_FREE_FIRST (default off): free hosts first for every seat, the billed one last. Not under a local base, which
  // exists to keep every prompt on one box.
  const panel = freeFirstOn() && !localBase ? applyFreeFirst(out) : out;
  // LLM_DISABLED_PROVIDERS wins over every enable flag and over key-presence backfill.
  return panel.filter((p) => !isProviderDisabled(p.name));
}

/**
 * Env-driven provider set. groq is the only PURE always-on host (key-presence
 * only). cerebras is now an opt-in FAMILY gated by HAL_S2_ENABLE_CEREBRAS,
 * exactly like deepseek/gemini/mistral — but it DEFAULTS ON (flag unset → on)
 * so today's behavior is preserved; set HAL_S2_ENABLE_CEREBRAS='false' to drop
 * it. This is what lets the cheapest-first assembly escalate past the free wave:
 * with cerebras OFF, groq is a 1-family free wave, so the quorum reaches the
 * deepseek (cheap) wave and groq+deepseek forms. The rest require an explicit
 * =true opt-in. Thin wrapper over buildFactCheckProvidersWith() so the env path
 * and the runtime-config path share one builder.
 */

/** Historical opt-in. A true result does not add the provider. */
export function historicalNvidiaNimFlag(): boolean {
  return process.env.HAL_S2_ENABLE_NVIDIA_NIM === 'true';
}

export function buildFactCheckProviders(): FactCheckProviderCfg[] {
  return buildFactCheckProvidersWith({
    groq: true,
    // default ON (unset → on), OFF only on an explicit 'false' — mirrors
    // PROVIDER_DEFAULTS.HAL_S2_ENABLE_CEREBRAS=true in src/hal/config.ts.
    cerebras: process.env.HAL_S2_ENABLE_CEREBRAS !== 'false',
    fireworks: process.env.HAL_S2_ENABLE_FIREWORKS === 'true',
    deepseek: process.env.HAL_S2_ENABLE_DEEPSEEK === 'true',
    gemini: process.env.HAL_S2_ENABLE_GEMINI === 'true',
    mistral: process.env.HAL_S2_ENABLE_MISTRAL === 'true',
    qwen: process.env.HAL_S2_ENABLE_QWEN === 'true',
    openrouter: process.env.HAL_S2_ENABLE_OPENROUTER === 'true',
    // Opt-in like every other non-groq/cerebras provider. Deliberately NOT defaulted ON to
    // backfill the two dead providers above: turning on a provider whose endpoint and model
    // slug have never been exercised, in the same change that fixes a quorum outage, would
    // make it impossible to tell which change did what if the next run is still degraded.
    gloo: process.env.HAL_S2_ENABLE_GLOO === 'true',
    zai: process.env.HAL_S2_ENABLE_ZAI === 'true',
    // Opt-in, default off. Added only when process.env.HAL_S2_ENABLE_NIM is the exact string true.
    nvidiaNim: process.env.HAL_S2_ENABLE_NIM === 'true',
    // Opt-in, default OFF, for the same reason as nvidiaNim above and with one more: this is
    // a host the quorum has never dialled. A bare TOGETHER_API_KEY does NOT enable it, so the
    // set of hosts production reaches is byte-identical until HAL_S2_ENABLE_TOGETHER=true.
    together: process.env.HAL_S2_ENABLE_TOGETHER === 'true',
  });
}

/**
 * A3 — FAMILY-INDEPENDENCE AUDIT. Two providers serving the same base model FAMILY (e.g. two
 * Llama endpoints) are ONE independent vote, not two; counting them as two would let a single
 * model's error form a fake "quorum" and break the dissent guarantee the whole gate rests on.
 * Returns the families that cover more than one configured provider.
 */
export function auditFamilyIndependence(providers: FactCheckProviderCfg[]): {
  independent: boolean;
  families: string[];
  collapsed: Array<{ family: string; providers: string[] }>;
} {
  const byFam = new Map<string, string[]>();
  for (const p of providers) {
    // CROSS-FIX 2026-07-05 — registry-primary family classification so the independence audit sees the
    // accurate (non-spoofable) family; unmapped models fall back to familyOf() + log (never throw).
    const fam = p.family ?? familyOfResolved(p.model);
    byFam.set(fam, [...(byFam.get(fam) ?? []), p.name]);
  }
  const collapsed = [...byFam.entries()].filter(([, ps]) => ps.length > 1).map(([family, ps]) => ({ family, providers: ps }));
  return { independent: collapsed.length === 0, families: [...byFam.keys()], collapsed };
}

/**
 * A3 — loud boot-time assertion. Logs the live family map; on a collapse it logs a LOUD error and,
 * when HAL_STRICT_FAMILY_INDEPENDENCE=true, throws (default = warn-not-crash so a misconfig is
 * visible without taking the service down).
 */
export function assertFamilyIndependenceAtBoot(providers: FactCheckProviderCfg[] = buildFactCheckProviders()): void {
  const a = auditFamilyIndependence(providers);
  console.log(`[hal] fact-check quorum: ${providers.length} providers across ${a.families.length} families [${a.families.join(', ')}]`);
  if (!a.independent) {
    const msg = `[hal] *** FAMILY-INDEPENDENCE VIOLATION *** these families back >1 provider and count as ONE vote, not several — quorum dissent guarantee broken: ${a.collapsed.map((c) => `${c.family}=[${c.providers.join(',')}]`).join('; ')}`;
    console.error(msg);
    if (process.env.HAL_STRICT_FAMILY_INDEPENDENCE === 'true') throw new Error(msg);
  }
}
