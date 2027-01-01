import { Router, Request, Response } from 'express';
import { db } from '../db';
import { pgQuery } from '../db/direct-pg';
import { emitPeerVerifyScoreEvents } from '../services/peer-verify-score';
import {
  peerVerifyPanelEnabled,
  resolvePanel,
  closeNoMajorityPanel,
  applyPanelScoreEvents,
  newPanelCloseToken,
  closePanelWithToken,
  panelScoreEventsWritten,
  reopenOwnPanelClose,
  PANEL_PROVIDER_HINTS,
} from '../services/peer-verify-consensus';
import crypto from 'crypto';
import { agentVoteKeys, voteText } from '../config/agent-vote-keys';
import { restrictedAgents, restrictedVoteText, verifyRestrictedVote } from '../config/restricted-agents';
import rateLimit from 'express-rate-limit';

// /respond rate limit, keyed on the AUTHENTICATED principal (authMiddleware sets
// req.agent_id for a DB agent key, req.apiKey for every valid key) — never on IP:
// the 12 T12 agents can share Railway egress IPs, and an IP is caller-writable
// behind a proxy. 120/min per principal is far above 12 agents × a few ballots.
export const RESPOND_LIMIT_PER_MIN = 120;
export function respondPrincipalKey(req: Request): string {
  const agentId = (req as any).agent_id;
  if (agentId) return `agent:${agentId}`;
  // An env-allowlist key (REPID_API_KEYS) has no agent id. Its bucket is WHICH allowlist entry matched
  // (authMiddleware's envIndex), never the key: the bucket id is the MemoryStore key, it sits on the
  // enumerable req.rateLimit.key for the whole request, and the library interpolates it into its
  // double-count error (XC1 review of #1368). An index is not a secret and needs no hash, so there is
  // nothing for CodeQL's password-hash rule to flag (the reason the bare-sha256 bucket was dropped).
  const envIndex = (req as any).apiKey?.envIndex;
  if (Number.isInteger(envIndex)) return `envkey:#${envIndex}`;
  // A DB-issued key always carries an agent id (above). Anything else is not reachable behind
  // authMiddleware; it gets one shared bucket rather than a bucket named after a credential.
  return 'unauthenticated';
}
const respondLimiter = rateLimit({
  windowMs: 60_000,
  limit: RESPOND_LIMIT_PER_MIN,
  keyGenerator: respondPrincipalKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too_many_requests' },
});

// CC2 2026-05-27: HMAC-gated POST /respond for Gemini's peer_verify task handler.
//
// History: a substantively-complete /respond existed in this file but it was
// (1) racy — fetch-then-update across two round trips, (2) returned 400 on
// already-processed (sprint asks for 409), (3) shipped with a hardcoded literal
// fallback secret in getAgentPrivateKey (insecure when env unset), and (4) had
// a try/catch around crypto.timingSafeEqual that fell back to plain `==`
// (defeats timing-safety). This rewrite fixes all four while preserving the
// existing dataToSign shape (the contract Gemini's caller is built against —
// see tests/peer-verification.test.ts line 226–234) and the per-agent secret
// scheme (so an in-flight Gemini caller is not broken).
//
// HMAC SECRET: PEER_VERIFY_HMAC_SECRET ONLY (CC1 2026-10-14). This used to fall back
//   to <AGENT>_PRIVATE_KEY (the agent's WALLET signing key) and then
//   TRUSTRAILS_HMAC_SECRET. A signing key must never double as an HMAC secret, so
//   both fallbacks are gone: a ballot signed with anything else is rejected (401),
//   and with the secret unset every ballot is refused (503) — fail closed, logged
//   loudly once per process. The engine held neither fallback name in prod and all
//   12 T12 agents sign with PEER_VERIFY_HMAC_SECRET [V Railway names 2026-10-14],
//   so no live ballot depended on them.
//
// dataToSign (UNCHANGED for Gemini back-compat):
//   `${queue_id}:${verifier_response_id}:${verdict}`
//   This text does not name the verifier, so any holder of the secret can vote as any
//   agent. An agent listed in AGENT_VOTE_KEYS signs text that does, with its own key,
//   and is refused here.

const router = Router();

let secretUnsetLogged = false;

// The one HMAC secret. Undefined when unset; the first such call per process logs loudly.
function peerVerifyHmacSecret(): string | undefined {
  const secret = process.env.PEER_VERIFY_HMAC_SECRET;
  if (!secret && !secretUnsetLogged) {
    secretUnsetLogged = true;
    console.error(
      '[peer-verify/respond] PEER_VERIFY_HMAC_SECRET is not set — every peer verdict is REFUSED ' +
        '(fail closed; no per-agent *_PRIVATE_KEY or other fallback).'
    );
  }
  return secret || undefined;
}

// Single-direction HMAC compare. Returns true only when:
//   * both buffers parse as hex of equal length,
//   * crypto.timingSafeEqual returns true.
// No fallback to plain === on parse failure (that would defeat timing-safety).
function constantTimeVerify(secret: string, dataToSign: string, signature: string): boolean {
  const expected = crypto.createHmac('sha256', secret).update(dataToSign).digest('hex');
  if (signature.length !== expected.length) return false;
  let a: Buffer, b: Buffer;
  try {
    a = Buffer.from(signature, 'hex');
    b = Buffer.from(expected, 'hex');
  } catch {
    return false;
  }
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

// Verifies against PEER_VERIFY_HMAC_SECRET only. `configured: false` means the secret
// is unset and the caller must refuse the ballot outright, not report a bad signature.
export function verifyPeerSignature(
  dataToSign: string,
  signature: string
): { valid: boolean; configured: boolean; matched_via?: 'global' } {
  const secret = peerVerifyHmacSecret();
  if (!secret) return { valid: false, configured: false };
  if (constantTimeVerify(secret, dataToSign, signature)) {
    return { valid: true, configured: true, matched_via: 'global' };
  }
  return { valid: false, configured: true };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_VERDICTS = ['verified', 'disputed', 'timeout'] as const;
type Verdict = (typeof ALLOWED_VERDICTS)[number];

interface RespondRow {
  id: number | string;
  source_agent_id: string;
  verifier_agent_id: string | null;
  verifier_response_id: string | null;
  verifier_signature: string | null;
  verification_status: string;
  completed_at: string | null;
  claim_text: string | null;
  certainty_at_claim: number;
  threshold_used: number;
}

router.post('/respond', respondLimiter, async (req: Request, res: Response) => {
  const { queue_id, verifier_agent_id, verifier_response_id, verdict, signature } = req.body ?? {};

  // ----- Body shape ----------------------------------------------------------
  if (!queue_id || !verifier_agent_id || !verifier_response_id || !verdict || !signature) {
    return res.status(400).json({
      error: 'queue_id, verifier_agent_id, verifier_response_id, verdict, signature are required',
    });
  }
  if (!ALLOWED_VERDICTS.includes(verdict as Verdict)) {
    return res.status(400).json({
      error: `invalid verdict; expected one of ${ALLOWED_VERDICTS.join(', ')}`,
    });
  }
  if (typeof signature !== 'string' || !/^[0-9a-f]+$/i.test(signature)) {
    return res.status(400).json({ error: 'signature must be lowercase hex' });
  }

  // S-CHAIN Phase 7 anti-self + anti-collusion (from S-REDTEAM).
  // Self-endorsement is enforced atomically below by the UPDATE's `source_agent_id <> verifierUuid`
  // guard (and the 0-row probe returns 400 'Self-verification is not permitted'), using the RESOLVED
  // verifier UUID — so no separate pre-resolution check is needed here (the prior one referenced an
  // undefined `queueEntry` and broke the build).
  // TODO full ring detection: query recent peer_verification_queue for mutual verifier<->agent pairs; if pattern, penalize RepID.

  try {
    // ----- Resolve verifier agent (name → uuid OR uuid → name) ---------------
    const lookupClause = UUID_RE.test(verifier_agent_id)
      ? `id.eq.${verifier_agent_id}`
      : `agent_name.eq.${verifier_agent_id}`;
    const { data: agent, error: agentErr } = await db
      .from('repid_agents')
      .select('id, agent_name')
      .or(lookupClause)
      .single();

    if (agentErr || !agent) {
      return res.status(404).json({ error: `Verifier agent ${verifier_agent_id} not found` });
    }
    const verifierName = (agent as any).agent_name as string;
    const verifierUuid = (agent as any).id as string;

    // ----- Signature (no DB hit) ---------------------------------------------
    // An API key that belongs to one agent can vote only as that agent. There is no voting for someone else, even
    // with a grant: a panel counts independent judgments, so one agent must never supply two of them.
    const voterId = verifierUuid.toLowerCase();
    const callers = [(req as any).restrictedAgent?.id, (req as any).agent_id].filter(Boolean);
    if (callers.some((c) => String(c).toLowerCase() !== voterId)) {
      return res.status(403).json({ error: 'This API key belongs to a different agent; an agent can vote only as itself' });
    }
    // An agent with its own key signs text that names it, so the secret the others share cannot vote for it.
    // A malformed list refuses every vote: we could not tell who is on it.
    let restricted;
    let ownKey: crypto.KeyObject | undefined;
    try {
      restricted = restrictedAgents().get(voterId);
      ownKey = agentVoteKeys().get(voterId);
    } catch (e: any) {
      console.error(`[peer-verify/respond] ${e.message}`);
      return res.status(503).json({ error: 'The list of agent keys is unreadable; peer verdicts are refused (fail closed)' });
    }
    const vote = { queueId: queue_id, verifierId: voterId, responseId: verifier_response_id, verdict };
    const check = restricted
      ? { configured: true, valid: verifyRestrictedVote(restricted, restrictedVoteText(vote), signature), matched_via: 'agent-key' as const }
      : ownKey
      ? { configured: true, valid: crypto.verify(null, Buffer.from(voteText(vote)), ownKey, Buffer.from(signature, 'hex')), matched_via: 'agent-key' as const }
      : verifyPeerSignature(`${queue_id}:${verifier_response_id}:${verdict}`, signature);
    if (!check.configured) {
      return res.status(503).json({
        error: 'PEER_VERIFY_HMAC_SECRET is not configured on the engine; peer verdicts are refused (fail closed)',
      });
    }
    if (!check.valid) {
      console.warn(
        `[peer-verify/respond] signature reject queue_id=${queue_id} verifier=${verifierName}`
      );
      return res.status(401).json({ error: 'Invalid verifier signature' });
    }
    if (restricted) {
      // Five failed queries in a row close the shared client in direct-pg to every caller for five minutes, so
      // a value Postgres would reject must not become a query. The agent chooses all three.
      const { provider } = req.body;
      const queueOk = (typeof queue_id === 'number' && Number.isSafeInteger(queue_id) && queue_id > 0)
        || (typeof queue_id === 'string' && /^[1-9]\d{0,14}$/.test(queue_id));
      if (!queueOk || typeof verifier_response_id !== 'string' || !UUID_RE.test(verifier_response_id)
        || (provider != null && (typeof provider !== 'string' || !/^[\w.:/-]{1,64}$/.test(provider)))) {
        return res.status(400).json({ error: 'queue_id, verifier_response_id or provider is malformed' });
      }
      // The reader gives each verifier a task naming the queue row. Without one, a taken-over agent could
      // settle any open review. A failed lookup throws, and nothing is recorded.
      const given = await pgQuery(
        `SELECT 1 AS ok FROM peer_verification_queue pq JOIN trinity_tasks t ON t.created_at >= pq.created_at
            AND t.task_type = 'peer_verify' AND t.agent_assigned = $2 AND t.metadata->>'peer_verification_queue_id' = pq.id::text
          WHERE pq.id = $1 LIMIT 1`,
        [queue_id, verifierName],
        { label: 'restricted-vote-assignment', retries: 1, timeoutMs: 2000 }
      );
      if (!given.length) return res.status(403).json({ error: 'A restricted agent can vote only on reviews assigned to it' });
    }

    // =========================================================================
    // BLIND 2-of-3 PANEL PATH (flag PEER_VERIFY_PANEL_ENABLED, default false)
    // -------------------------------------------------------------------------
    // Records this verifier's vote in peer_verification_votes (BLIND: the
    // response returns NO other verifier's verdict), then checks whether the
    // 2-of-3 majority is reached. Consensus → honest scoring via resolvePanel
    // (agree→+, diverge→PEER_VERIFY_WRONG_CALL, producer per verdict). No
    // consensus yet → 202 accepted, wait for more votes. The legacy
    // single-verifier UPDATE + scoring below is SKIPPED when the flag is on, so
    // the two paths never double-score. Flag off → this whole block is inert and
    // the legacy path runs unchanged.
    // =========================================================================
    if (peerVerifyPanelEnabled()) {
      // Fetch the queue row for source ids (need source_agent_id + source_response_id).
      const qrows = await pgQuery<{
        id: number | string;
        source_agent_id: string;
        source_response_id: string;
        claim_text: string | null;
        certainty_at_claim: number;
        verification_status: string;
      }>(
        `SELECT id, source_agent_id, source_response_id, claim_text,
                certainty_at_claim, verification_status
           FROM peer_verification_queue
          WHERE id = $1`,
        [queue_id],
        { label: 'panel-fetch-queue' }
      );
      if (qrows.length === 0) {
        return res.status(404).json({ error: 'Queue entry not found' });
      }
      const q = qrows[0]!;
      if (q.source_agent_id === verifierUuid) {
        return res.status(400).json({ error: 'Self-verification is not permitted' });
      }

      const provider =
        typeof req.body?.provider === 'string'
          ? req.body.provider
          : PANEL_PROVIDER_HINTS[verifierName] ?? null;

      // Insert the vote. UNIQUE(source_response_id, verifier_agent_id) makes a
      // repeat vote idempotent (ON CONFLICT DO NOTHING) — one ballot per verifier.
      const inserted = await pgQuery<{ id: number }>(
        `INSERT INTO peer_verification_votes
           (source_response_id, queue_id, verifier_agent_id, verifier_agent_name,
            provider, verdict, signature, verifier_response_id)
         VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7, $8::uuid)
         ON CONFLICT (source_response_id, verifier_agent_id) DO NOTHING
         RETURNING id`,
        [
          q.source_response_id,
          queue_id,
          verifierUuid,
          verifierName,
          provider,
          verdict,
          signature,
          verifier_response_id,
        ],
        { label: 'panel-insert-vote', idempotent: true } // ON CONFLICT DO NOTHING; vote_accepted is cosmetic
      );
      const voteAccepted = inserted.length > 0;

      // Resolve: compute consensus over ALL votes so far. Score only once, when
      // consensus is first reached AND the queue row is still open (atomic guard
      // below prevents a double-score across concurrent final votes).
      const contractId = String(q.source_response_id); // uuid — repid_score_events.contract_id
      const resolveResult = await resolvePanel({
        queueId: queue_id,
        sourceResponseId: q.source_response_id,
        producerAgentId: q.source_agent_id,
        contractId,
        claimText: q.claim_text,
        certaintyAtClaim: q.certainty_at_claim,
        dryRun: true, // compute first; only the winner of the atomic close scores
      });

      if (!resolveResult.consensus.reached) {
        // All ballots in and still no 2-of-3: no further vote can arrive, so "wait" would strand
        // the row in_review for good (4 of 7 real panels, 2026-10-14). Shadow-logs by default;
        // closes as 'timeout', never scored, under PANEL_CLOSE_NO_MAJORITY=enforce.
        const noMajority = await closeNoMajorityPanel(queue_id, resolveResult.consensus);
        return res.status(voteAccepted ? 202 : 200).json({
          success: true,
          mode: 'panel',
          vote_accepted: voteAccepted,
          consensus_reached: false,
          reason: resolveResult.consensus.reason,
          votes_in: resolveResult.consensus.votes.length,
          panel_size: 3,
          ...(noMajority ? { no_majority_close: noMajority } : {}),
        });
      }

      // Consensus reached. Close the queue row so exactly one request scores it. The assigned-ballot
      // lookup has ALREADY succeeded above; nothing below reads it again. The close carries a token
      // unique to this request: one attempt, and if it throws the row is re-read for that token, so a
      // close that committed while the client timed out is still recognised as ours (XC1, #1375).
      const closeToken = newPanelCloseToken();
      const outcome = await closePanelWithToken(queue_id, closeToken);

      if (outcome === 'unknown') {
        // The close threw and the row still read open: it may yet commit. Nothing was scored, and
        // scoring needs a won close, so a retry cannot double-score. If the close does land late,
        // the row is panel_resolved with 0 score events under this token: reconcile by token.
        console.error(
          `[peer-verify/respond] PANEL close outcome UNKNOWN for queue ${queue_id} under ${closeToken}: nothing scored; ` +
            'if the close lands late the row is panel_resolved with 0 events under that token',
        );
        return res.status(503).json({ error: 'panel close outcome unknown; nothing was scored', outcome: 'unknown', retryable: true });
      }

      if (outcome === 'lost') {
        // Another vote already finalized + scored this claim. Report the verdict,
        // do NOT re-score.
        return res.json({
          success: true,
          mode: 'panel',
          vote_accepted: voteAccepted,
          consensus_reached: true,
          consensus_verdict: resolveResult.consensus.verdict,
          already_finalized: true,
          tally: resolveResult.consensus.tally,
        });
      }

      // We won the finalization race. Apply the score events computed from that same read,
      // stamped with the close token so what was actually written can be counted from the DB.
      const scoreEvents = resolveResult.scoreEvents;
      try {
        await applyPanelScoreEvents(
          { contractId, sourceResponseId: q.source_response_id, claimText: q.claim_text, certaintyAtClaim: q.certainty_at_claim },
          resolveResult.consensus,
          scoreEvents,
          closeToken,
        );
      } catch (e: any) {
        // Decide from the DB, not from a counter: a score-event insert can commit before the
        // agent update that follows it throws.
        let written: number | null = null;
        try {
          written = await panelScoreEventsWritten(contractId, closeToken);
        } catch (readErr: any) {
          console.error(`[peer-verify/respond] PANEL could not count written score events for queue ${queue_id}: ${readErr?.message ?? readErr}`);
        }
        if (written === 0) {
          // Nothing was scored: reopen THIS request's close only, so a retry starts clean.
          let reopened: 'reopened' | 'not-ours' | 'unknown' = 'unknown';
          try {
            reopened = await reopenOwnPanelClose(queue_id, closeToken);
          } catch (reopenErr: any) {
            console.error(`[peer-verify/respond] PANEL reopen threw for queue ${queue_id}: ${reopenErr?.message ?? reopenErr}`);
          }
          if (reopened === 'reopened') {
            console.error(
              `[peer-verify/respond] PANEL scoring failed before any event was written — queue ${queue_id} ` +
                `REOPENED (in_review, unscored, retryable): ${e?.message ?? e}`
            );
            return res.status(503).json({ error: 'panel scoring failed; queue row reopened for retry', retryable: true });
          }
          if (reopened === 'unknown') {
            // The reopen may still commit after our re-read: never report it as not having happened.
            // 0 events were written, so a retry cannot double-score.
            console.error(
              `[peer-verify/respond] PANEL scoring failed before any event was written and the reopen outcome is UNKNOWN — ` +
                `queue ${queue_id} under ${closeToken}: ${e?.message ?? e}`
            );
            return res.status(503).json({ error: 'panel scoring failed; reopen outcome unknown', outcome: 'unknown', retryable: true });
          }
          console.error(
            `[peer-verify/respond] PANEL scoring failed and the reopen did not land (${reopened}) — queue ${queue_id} ` +
              `is panel_resolved with 0 score events under ${closeToken}; reconcile by hand. planned=${JSON.stringify(scoreEvents)}`
          );
          return res.status(500).json({ error: 'panel scoring failed; queue row needs reconciliation', retryable: false });
        }
        // Part (or an unknown amount) of the score was written. Reopening would double-score on
        // retry, so the row stays closed and this is reported loudly for reconciliation.
        console.error(
          `[peer-verify/respond] PANEL scoring PARTIAL — queue ${queue_id}: ${written ?? 'unknown'}/${scoreEvents.length} events in the DB ` +
            `under ${closeToken}, then: ${e?.message ?? e}. Row left panel_resolved; reconcile the missing events by hand. ` +
            `planned=${JSON.stringify(scoreEvents)}`
        );
        return res.status(500).json({ error: 'panel scoring partially failed', retryable: false });
      }

      // Per-verifier events stay in the server log and repid_score_events; the HTTP body carries
      // counts only, so the last voter cannot reconstruct anyone else's ballot (XC1 round 2).
      console.log(
        `[peer-verify/respond] PANEL consensus=${resolveResult.consensus.verdict} ` +
          `queue=${queue_id} tally=${JSON.stringify(resolveResult.consensus.tally)} ` +
          `events=${JSON.stringify(scoreEvents)}`
      );

      return res.json({
        success: true,
        mode: 'panel',
        vote_accepted: voteAccepted,
        consensus_reached: true,
        consensus_verdict: resolveResult.consensus.verdict,
        tally: resolveResult.consensus.tally,
        scored: true,
        score_events_count: scoreEvents.length,
      });
    }
    // ===================== END PANEL PATH ====================================

    // ----- Atomic UPDATE (idempotent, race-safe) -----------------------------
    // Single statement: claim-and-write, only if still in a takeable state and
    // verifier is not the original claimant. RETURNING is the source of truth
    // for "did we win the race." No fetch-then-update window.
    const RESPOND_COLUMNS = `id, source_agent_id, verifier_agent_id, verifier_response_id,
                  verifier_signature, verification_status, completed_at,
                  claim_text, certainty_at_claim, threshold_used`;
    let updated: RespondRow[];
    try {
    updated = await pgQuery<RespondRow>(
      `UPDATE peer_verification_queue
          SET verification_status = $1,
              verifier_agent_id   = $2,
              verifier_response_id = $3,
              verifier_signature  = $4,
              completed_at        = now()
        WHERE id = $5
          AND verification_status IN ('pending','in_review')
          AND source_agent_id <> $2
        RETURNING id, source_agent_id, verifier_agent_id, verifier_response_id,
                  verifier_signature, verification_status, completed_at,
                  claim_text, certainty_at_claim, threshold_used`,
      [verdict, verifierUuid, verifier_response_id, signature, queue_id],
      { label: 'peer-verify-respond' }
    );
    } catch (writeErr) {
      // One attempt: a timeout may still have committed. Our verifier_response_id on the row means it did.
      const mine = await pgQuery<RespondRow>(
        `SELECT ${RESPOND_COLUMNS} FROM peer_verification_queue WHERE id = $1 AND verifier_response_id = $2::uuid`,
        [queue_id, verifier_response_id],
        { label: 'peer-verify-respond-reread', retries: 1, timeoutMs: 2000 }
      );
      if (mine.length === 0) throw writeErr;
      updated = mine;
    }

    if (updated.length === 0) {
      // ----- Disambiguate why the atomic UPDATE matched 0 rows ---------------
      // (only on the error path; happy path is single-query)
      const probe = await pgQuery<{ verification_status: string; source_agent_id: string }>(
        `SELECT verification_status, source_agent_id
           FROM peer_verification_queue
          WHERE id = $1`,
        [queue_id],
        { label: 'peer-verify-probe' }
      );
      if (probe.length === 0) {
        return res.status(404).json({ error: 'Queue entry not found' });
      }
      const row = probe[0]!;
      if (row.source_agent_id === verifierUuid) {
        return res.status(400).json({ error: 'Self-verification is not permitted' });
      }
      // status not in ('pending','in_review') ⇒ already processed
      return res.status(409).json({
        error: 'Queue entry already processed',
        current_status: row.verification_status,
      });
    }

    const row = updated[0]!;

    // ----- Dogfooding: co-sign → RepID event wiring (Phase 3) ----------------
    // Verified co-sign (verifier resolved claim as 'verified', opened artifact) writes
    // +RepID to producer (source) AND verifier via repid_score_events.
    // False-PASS (e.g. 'disputed' tag-resolve-fail on what was rubber-stamped) slashes verifier.
    // Reuses peer_verification_queue (the resolution site) + repid_score_events.
    // Flag default OFF; ON only post CC honest-HAL merge (see below).
    // Grok calibration (documented):
    //  - 20–30% re-verification sampling for small set (4 + T12): bootstrap awards every
    //    verified co-sign (N small; later probabilistic). Deterministic on high-value claims
    //    (HAL quorum, EAS anchors, on-chain writes, canonical handoffs) — this path qualifies.
    //  - Conservative slash curve: first false-PASS = warning log + small decay (e.g. -2);
    //    repeated/high-impact = heavier (escalate to -10+, review). Cross-dimensional penalties:
    //    high collaboration score + low delivery/HAL-accuracy → manual review flag.
    //  - Tests (see tests/peer-verification.test.ts or dogfood-cosign.test.ts): verified+delta,
    //    false-PASS slash, flag-OFF no-op.
    // Activation: switch ON only post CC honest-HAL merge (feat/cc-2026-06-04-honest-hal +
    // HAL_DECISION_REQUIRES_QUORUM live in scorer). Do NOT score on pre-merge scorer.
    // Veritas / peer-verify score emission — AFTER real HMAC-verified verdict only.
    // pgQuery INSERT → apply_repid_score_event trigger moves current_repid.
    try {
      const scoreResult = await emitPeerVerifyScoreEvents({
        queueId: queue_id,
        producerAgentId: row.source_agent_id as string,
        verifierAgentId: (row.verifier_agent_id as string | null) ?? verifierUuid,
        verdict: verdict as 'verified' | 'disputed' | 'timeout',
        claimText: row.claim_text as string | null,
        certaintyAtClaim: row.certainty_at_claim as number | null,
      });
      if (scoreResult.emitted) {
        console.log(
          `[peer-verify] RepID events emitted queue=${queue_id} producer_after=${scoreResult.producerRepidAfter ?? 'n/a'} verifier_after=${scoreResult.verifierRepidAfter ?? 'n/a'}`
        );
      }
    } catch (e: any) {
      console.warn(`[peer-verify] score event insert failed: ${e?.message ?? e}`);
    }

    // ----- Complete matching trinity_tasks row (bonus, best-effort) ----------
    // Preserved from the pre-rewrite endpoint. Best-effort; failures here do
    // NOT undo the queue update (the verification stands either way).
    try {
      const { data: tasks } = await db
        .from('trinity_tasks')
        .select('id, metadata')
        .eq('assigned_to', verifierName)
        .in('status', ['pending', 'todo', 'in_progress']);

      const matchingTask = (tasks ?? []).find(
        (t: any) =>
          (t.metadata as any)?.peer_verification_queue_id?.toString() === String(queue_id)
      );

      if (matchingTask) {
        await db
          .from('trinity_tasks')
          .update({
            status: 'completed',
            result: `Peer verification completed with verdict: ${verdict}`,
            completed_at: new Date().toISOString(),
          })
          .eq('id', (matchingTask as any).id);
      }
    } catch (e: any) {
      console.warn(
        `[peer-verify/respond] task-completion best-effort failed queue_id=${queue_id}: ${e?.message ?? e}`
      );
    }

    return res.json({
      success: true,
      queue_id: row.id,
      verdict,
      agreement_score: verdict === 'verified' ? 1.0 : 0.0,
      completed_at: row.completed_at,
      matched_via: check.matched_via ?? null,
      row,
    });
  } catch (err: any) {
    console.error(`[peer-verify/respond] unhandled error: ${err?.message ?? err}`);
    return res.status(500).json({ error: err?.message ?? 'unknown error' });
  }
});

export default router;
