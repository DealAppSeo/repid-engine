import { Router, Request, Response } from 'express';
import { updateRepId } from '../engine/repid-update';
import { confirmedOutcomeScoringEnabled } from '../scoring/confirmed-outcome';

const router = Router();
const VALID_TYPES = [
  'CHALLENGE_WIN','CHALLENGE_LOSS','CHALLENGE_DRAW',
  'EPISTEMIC_VIOLATION','CONSTITUTIONAL_VIOLATION',
  'PREDICTION_RESOLVE','STAKE','GENESIS','REFERRAL',
  'PEACEMAKER','SELF_MONITOR',
  'CODE_CONTRIBUTION', 'WORKFLOW_CONTRIBUTION', 'TOOL_PIONEER',
  'AGENT_TEACHING', 'AUDIT_CONTRIBUTION',
];

/**
 * What an agent's OWN key may report about itself: only events whose official delta is 0. Everything else
 * on this route is worth points on the caller's word (a challenge outcome, a contribution with a
 * free-text reference), so it comes from an operator key, the rule POST /challenge already has.
 * An allowlist, so a new event type starts closed.
 */
const SELF_REPORTABLE = new Set(['PREDICTION_RESOLVE', 'STAKE', 'GENESIS']);

// Exported for direct unit testing of the actor-binding guard below.
export async function scoreHandler(req: Request, res: Response) {
  const { agentId, eventType } = req.body;
  if (!agentId || !eventType)
    return res.status(400).json({ error: 'agentId and eventType required' });
  if (!VALID_TYPES.includes(eventType))
    return res.status(400).json({ error: `eventType must be one of: ${VALID_TYPES.join(', ')}` });

  // SECURITY FIX 2026-10-13 (CWE-862 / CWE-345, Strix #1341) — the scoring ACTOR is the
  // AUTHENTICATED PRINCIPAL, never a body field. authMiddleware sets req.agent_id for a
  // per-agent (bound) key, and `agentId` is now in its IDENTITY_FIELDS allow-list, so a bound
  // key naming a different agent is already refused there. This is the second, INDEPENDENT
  // barrier: if a bound key ever reaches here with a body `agentId` that is not its own
  // principal, refuse — a caller string must never choose whose score (confirmed-outcome or
  // any other) moves. Non-bound keys (env REPID_API_KEYS set no req.agent_id) are unaffected:
  // scoring on behalf of arbitrary agents is their existing, intended behaviour, exactly as
  // f2-authz only binds dbAgentId-backed keys. So non-confirmed scoring is byte-for-byte
  // unchanged for every legitimate caller.
  const principal = (req as any).agent_id;
  if (
    typeof principal === 'string' && principal.trim() &&
    typeof agentId === 'string' && agentId.trim() !== principal.trim()
  ) {
    return res.status(403).json({
      error: 'Forbidden: agentId does not match the authenticated principal',
      field: 'body.agentId',
    });
  }

  // A confirmed outcome is settled on a server-side receipt, not on the event type, so it is not held here.
  const settledOnReceipt = confirmedOutcomeScoringEnabled() && req.body.confirmedOutcome;
  if (typeof principal === 'string' && principal.trim() && !SELF_REPORTABLE.has(eventType) && !settledOnReceipt) {
    return res.status(403).json({
      error: 'Forbidden: this event is reported with an operator key until it is settled on evidence',
      reason: 'operator_only',
    });
  }

  // P0 CONTAIN: who resolved a PREDICTION_RESOLVE outcome comes from the KEY, never the body (the
  // spread puts this last, so a body `predictionResolvedBy` is overwritten). A bound key can only
  // score its own agent (guard above), so it is the actor resolving its own prediction. Only feeds
  // the shadow score; the official delta for PREDICTION_RESOLVE is 0 either way.
  const predictionResolvedBy = typeof principal === 'string' && principal.trim() ? 'actor' : 'operator_key';

  try {
    return res.json(await updateRepId({ ...req.body, predictionResolvedBy }));
  } catch (err: any) {
    return res.status(err.message?.includes('not found') ? 404 : 500)
      .json({ error: err.message });
  }
}

router.post('/score', scoreHandler);

// Sprint 9: Sprint 3 /challenge stub removed. The live /challenge handler
// is src/routes/challenge.ts (mounted before scoreRouter in index.ts).

// POST /mcp-call — constitutional MCP tool wrapper
router.post('/mcp-call', async (req: Request, res: Response) => {
  const { agentId, toolName, params } = req.body ?? {};
  if (!agentId || !toolName)
    return res.status(400).json({ error: 'agentId and toolName required' });
  try {
    const { callMCPWithGuardrails } = await import('../engine/mcp.js');
    return res.json(
      await callMCPWithGuardrails({ agentId, toolName, params: params ?? {} })
    );
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

export default router;
