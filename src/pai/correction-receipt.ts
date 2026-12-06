/**
 * PAI correction receipt: the engine re-runs the deterministic date check (correction-check.ts) on a
 * draft, its revision and the pasted context, and says what it found in a receipt that holds NO TEXT.
 *
 * Why the engine re-runs it. A browser's own verdict is self-report. This is the same check, run by
 * a party the person does not control, sealed with the engine's receipt key.
 *
 * What a receipt carries: sha256 of each of the three texts, three counts, an outcome, the agent id
 * and the time. Never the draft, the revision, the context, or any date found in them. Nothing here
 * logs or stores them either; tests/pai-correction-receipt.test.ts holds that.
 *
 * Two switches, both off unless set to exactly `true`:
 *   PAI_CORRECTION_RECEIPTS   the route answers at all (routes/pai-corrections.ts).
 *   PAI_CORRECTION_SCORING    a verified correction may write one score event. Needs the first too.
 *
 * Signing reuses the kernel's Ed25519 key (kernel/receipt-signing.ts) under its own domain, the same
 * way hal/signed-verdict-receipt.ts does, so a signature here can never be replayed as a kernel or
 * HAL receipt. No key configured: the receipt comes back with signature null, never a made-up one.
 */
import { createHash } from 'node:crypto';
import { canonicalJson } from '../services/auditChainWriter';
import { kernelReceiptSigningKey, signerFromPublicKey, trustedKernelReceiptSigners, verifyEd25519 } from '../kernel/receipt-signing';
import type { ReceiptSigner } from '../kernel/types';
import type { ScoreEventInsert, WriteResult } from '../scoring/score-event-writer';
import { CHECK_SCOPE, MAX_CONTEXT, MAX_DRAFT, checkDraft, lessonApplied, type DateHit } from './correction-check';

export const PAI_CORRECTION_SCHEMA = 'repid.pai-correction-receipt/1';
export const PAI_CORRECTION_SIGNATURE_DOMAIN = 'hyperdag.pai-correction-receipt.signature.v1\n';
/** The engine's deterministic checker, as a verifier identity. Bump the number when the check changes. */
export const PAI_CORRECTION_VERIFIER_ID = 'engine:pai-correction-check/1';
export const PAI_CORRECTION_LESSONS = ['flag-unconfirmed-dates'] as const;
export type PaiCorrectionLesson = (typeof PAI_CORRECTION_LESSONS)[number];
export type PaiCorrectionOutcome = 'verified' | 'not-verified' | 'not-checked';

export const PAI_CORRECTION_EVENT_TYPE = 'PAI_CORRECTION_VERIFIED';
/** PLACEHOLDER. The operator must ratify this number before PAI_CORRECTION_SCORING is ever set. */
export const PAI_CORRECTION_DELTA = 3;
/**
 * Credited corrections per agent per UTC day. Deterministic checks are easy to repeat with made-up
 * drafts, so without a cap an agent could earn by inventing a date and then flagging it, all day.
 */
export const PAI_CORRECTION_DAILY_CAP = 1;
// Crediting a verifier role needs its own rule; this module credits the contributor only.

export const SHADOW_REASON = 'shadow: scoring for corrections is not switched on';

export interface PaiCorrectionReceipt {
  schema: typeof PAI_CORRECTION_SCHEMA;
  id: string;
  agent_id: string;
  verifier: { id: string; kind: 'deterministic' };
  category: 'draft-correction';
  lesson: PaiCorrectionLesson;
  outcome: PaiCorrectionOutcome;
  checked_at: string;
  original_sha256: string;
  revised_sha256: string;
  context_sha256: string;
  evidence: { dates_caught: number; dates_fixed: number; dates_still_unconfirmed: number };
  scope: string;
  /** The key that signed it, or null when the receipt is unsigned. Covered by the signature. */
  signer: ReceiptSigner | null;
}

export interface PaiCorrectionInput { original: string; revised: string; context: string; lesson: PaiCorrectionLesson }

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const on = (v: string | undefined) => v === 'true';
// Read per call, by literal name, so the env registry (scripts/generate-env-registry.mjs) lists them.
export const receiptsEnabled = (): boolean => on(process.env['PAI_CORRECTION_RECEIPTS']);
export const scoringEnabled = (): boolean => receiptsEnabled() && on(process.env['PAI_CORRECTION_SCORING']);

/** The body, checked. A string is the 400 reason. Lengths are in UTF-16 units, as the browser counts them. */
export function parseCorrectionBody(body: unknown): PaiCorrectionInput | string {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return 'body must be a JSON object';
  const b = body as Record<string, unknown>;
  for (const k of ['original', 'revised', 'context', 'lesson'] as const) if (typeof b[k] !== 'string') return `${k} must be a string`;
  const { original, revised, context, lesson } = b as Record<string, string>;
  if (!(PAI_CORRECTION_LESSONS as readonly string[]).includes(lesson!)) return 'unknown lesson';
  if (original!.length > MAX_DRAFT) return `original is longer than ${MAX_DRAFT} characters`;
  // The check reads at most MAX_DRAFT of a draft; a longer revision would be hashed whole and checked in part.
  if (revised!.length > MAX_DRAFT) return `revised is longer than ${MAX_DRAFT} characters`;
  if (context!.length > MAX_CONTEXT) return `context is longer than ${MAX_CONTEXT} characters`;
  return { original: original!, revised: revised!, context: context!, lesson: lesson as PaiCorrectionLesson };
}

/**
 * Same original, context, revision and outcome: the same id, so a retry is recognisable.
 *
 * The id fingerprints the CONTENT only. The agent is the `agent_id` field beside it, which the
 * signature covers, and the once-a-day credit key below is scoped by agent in clear. So an id is
 * unique per agent, not across agents: two agents who submit identical text get the same id on two
 * different receipts. The agent id was once hashed into this; it added nothing a reader could not
 * recompute, and it made the code scanner read a public id as a password (alert 184).
 */
export function receiptId(r: Pick<PaiCorrectionReceipt, 'original_sha256' | 'context_sha256' | 'revised_sha256' | 'outcome'>): string {
  return 'paicr1_' + sha256(canonicalJson({ original_sha256: r.original_sha256, context_sha256: r.context_sha256, revised_sha256: r.revised_sha256, outcome: r.outcome }));
}

const dateKey = (h: DateHit) => `${h.key}|${h.year ?? ''}`;

/** Run the check and build the unsigned receipt. PURE apart from `now`. The hashes are of the strings exactly as sent. */
export function buildCorrectionReceipt(agentId: string, input: PaiCorrectionInput, now: Date = new Date()): PaiCorrectionReceipt {
  const before = checkDraft(input.original, input.context);
  const applied = lessonApplied({ kind: 'dates' }, before, input.revised, input.context);
  const after = checkDraft(input.revised, input.context);
  const caught = before.verdict === 'veto' ? before.unconfirmed : [];
  const still = new Set(after.unconfirmed.map(dateKey));
  const outcome: PaiCorrectionOutcome = applied.verdict === 'pass' ? 'verified' : applied.verdict === 'veto' ? 'not-verified' : 'not-checked';
  const r: PaiCorrectionReceipt = {
    schema: PAI_CORRECTION_SCHEMA,
    id: '',
    agent_id: agentId,
    verifier: { id: PAI_CORRECTION_VERIFIER_ID, kind: 'deterministic' },
    category: 'draft-correction',
    lesson: input.lesson,
    outcome,
    checked_at: now.toISOString(),
    original_sha256: sha256(input.original),
    revised_sha256: sha256(input.revised),
    context_sha256: sha256(input.context),
    evidence: {
      dates_caught: caught.length,
      dates_fixed: caught.filter((h) => !still.has(dateKey(h))).length,
      dates_still_unconfirmed: after.unconfirmed.length,
    },
    scope: CHECK_SCOPE,
    signer: null,
  };
  r.id = receiptId(r);
  return r;
}

export const signingMessage = (r: PaiCorrectionReceipt): string => PAI_CORRECTION_SIGNATURE_DOMAIN + canonicalJson(r);

/**
 * Sign with the configured kernel key. No key: signature null, signed false. A key that is set but
 * unusable throws kernelReceiptSigningKey's fixed message, as the kernel does.
 */
export function signCorrectionReceipt(r: PaiCorrectionReceipt): { receipt: PaiCorrectionReceipt; signature: string | null; signed: boolean } {
  const key = kernelReceiptSigningKey();
  if (key === null) return { receipt: { ...r, signer: null }, signature: null, signed: false };
  const receipt = { ...r, signer: key.signer };
  const message = signingMessage(receipt);
  if (key.leaks(message)) throw new Error('[pai] refusing to sign a receipt that contains the signing key');
  return { receipt, signature: key.sign(message), signed: true };
}

export type CorrectionReceiptCheck = { valid: true; signer: string } | { valid: false; reason: string };

/**
 * Check a receipt and its signature against the pinned public keys (KERNEL_RECEIPT_TRUSTED_SIGNERS).
 * Reads no table. Reasons: malformed, id_mismatch, unsigned, untrusted_signer, bad_signature.
 */
export function checkCorrectionReceipt(receipt: unknown, signature: unknown, trusted: ReceiptSigner[] = trustedKernelReceiptSigners()): CorrectionReceiptCheck {
  if (receipt === null || typeof receipt !== 'object' || Array.isArray(receipt)) return { valid: false, reason: 'malformed' };
  const r = receipt as PaiCorrectionReceipt;
  const strings = [r.id, r.agent_id, r.outcome, r.original_sha256, r.context_sha256, r.revised_sha256];
  if (r.schema !== PAI_CORRECTION_SCHEMA || strings.some((s) => typeof s !== 'string')) return { valid: false, reason: 'malformed' };
  if (r.id !== receiptId(r)) return { valid: false, reason: 'id_mismatch' };
  if (r.signer === null || r.signer === undefined || typeof signature !== 'string') return { valid: false, reason: 'unsigned' };
  const claimed = typeof r.signer === 'object' ? signerFromPublicKey(String(r.signer.public_key)) : null;
  if (claimed === null) return { valid: false, reason: 'malformed' };
  // Pin by fingerprint (sha256 of the public key), as hal/signed-verdict-receipt.ts does.
  if (!trusted.some((t) => t.fingerprint === claimed.fingerprint)) return { valid: false, reason: 'untrusted_signer' };
  let message: string;
  try {
    message = signingMessage(r);
  } catch {
    return { valid: false, reason: 'malformed' };
  }
  if (!verifyEd25519(claimed.public_key, message, signature)) return { valid: false, reason: 'bad_signature' };
  return { valid: true, signer: claimed.fingerprint };
}

// --- scoring (PAI_CORRECTION_SCORING, default off) --------------------------------------------------

export interface CorrectionScore { applied: boolean; delta: number; reason: string }

export interface CorrectionScoreDeps {
  now?: Date;
  /** The single score-event writer (scoring/score-event-writer.ts insertScoreEvent). */
  write: (e: ScoreEventInsert) => Promise<WriteResult>;
  /** Corrections already credited to this agent since `sinceIso`, not counting the one with `exceptKey`. null: could not read. */
  creditedSince: (agentId: string, sinceIso: string, exceptKey: string) => Promise<number | null>;
}

/** One key per (agent, original, context): the same original issue is credited at most once, whatever the revision or retry. */
export function correctionIdempotencyKey(r: Pick<PaiCorrectionReceipt, 'agent_id' | 'original_sha256' | 'context_sha256'>): string {
  return `pai_correction:${r.agent_id}:${sha256(r.original_sha256 + r.context_sha256)}`;
}

const none = (reason: string): CorrectionScore => ({ applied: false, delta: 0, reason });

/**
 * Credit the contributor for a verified correction, or say why not. Never throws, and never puts
 * text from the request in a reason or a log line.
 */
export async function scoreCorrection(r: PaiCorrectionReceipt, deps: CorrectionScoreDeps): Promise<CorrectionScore> {
  if (!scoringEnabled()) return none(SHADOW_REASON);
  if (r.outcome !== 'verified') return none(`outcome is ${r.outcome}`);
  const verifier = (process.env['PAI_CORRECTION_VERIFIER_AGENT_ID'] ?? '').trim();
  if (verifier === '') return none('no verifier identity configured');
  if (verifier.toLowerCase() === r.agent_id.trim().toLowerCase()) return none('the verifier cannot be the contributor');
  const key = correctionIdempotencyKey(r);
  const day = (deps.now ?? new Date()).toISOString().slice(0, 10);
  try {
    // ponytail: read-then-write, so two different corrections sent at the same instant could both
    // pass the cap. A unique index on (agent, event type, UTC day) closes it if that ever matters.
    const credited = await deps.creditedSince(r.agent_id, `${day}T00:00:00.000Z`, key);
    if (credited === null) return none('daily cap could not be read');
    if (credited >= PAI_CORRECTION_DAILY_CAP) return none('daily cap reached');
    const out = await deps.write({
      applier: 'trigger',
      agent_id: r.agent_id,
      event_type: PAI_CORRECTION_EVENT_TYPE,
      delta: PAI_CORRECTION_DELTA,
      counterparty_agent_id: verifier,
      idempotency_key: key,
      metadata: { receipt_id: r.id, schema: r.schema, lesson: r.lesson, verifier_id: r.verifier.id, verifier_kind: r.verifier.kind, original_sha256: r.original_sha256, context_sha256: r.context_sha256, revised_sha256: r.revised_sha256 },
    });
    if (out.ok) return { applied: true, delta: PAI_CORRECTION_DELTA, reason: 'credited' };
    if (/duplicate key|unique/i.test(out.error ?? '')) return none('already credited');
    console.error('[pai-correction] score write refused');
    return none('score write failed');
  } catch {
    console.error('[pai-correction] score write threw');
    return none('score write failed');
  }
}
