/**
 * POST /api/v1/pai/corrections        an agent's own key; body {original, revised, context, lesson}
 *   -> { receipt, signature, signed, score }
 * POST /api/v1/pai/receipts/verify    no key; body {receipt, signature} -> { valid, signer?, reason? }
 *
 * The engine re-runs the deterministic date check and answers with a receipt that holds no text.
 * Nothing is stored and the three texts are never logged. See src/pai/correction-receipt.ts.
 *
 * PAI_CORRECTION_RECEIPTS is off unless exactly `true`: /pai/corrections then answers 503
 * {error:'disabled'} before the key is even read. Verifying is pure arithmetic over public keys and
 * stays available, so a receipt issued while the switch was on can still be checked after it is off.
 *
 * Mounted before the global authMiddleware (like /receipt/verify) and runs it itself, so the
 * disabled answer costs no key lookup. Only a key bound to an agent is accepted: the receipt names
 * that agent, never one the body chose.
 */
import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { db } from '../db';
import { authMiddleware } from '../middleware/auth';
import { trustedClientIp } from '../middleware/client-ip';
import { insertScoreEvent } from '../scoring/score-event-writer';
import {
  PAI_CORRECTION_EVENT_TYPE,
  buildCorrectionReceipt,
  checkCorrectionReceipt,
  parseCorrectionBody,
  receiptsEnabled,
  scoreCorrection,
  signCorrectionReceipt,
  type CorrectionScoreDeps,
} from '../pai/correction-receipt';

export interface PaiCorrectionsDeps extends Partial<Pick<CorrectionScoreDeps, 'write' | 'creditedSince'>> {
  auth?: RequestHandler;
}

const defaultCreditedSince: CorrectionScoreDeps['creditedSince'] = async (agentId, sinceIso, exceptKey) => {
  const { count, error } = await db
    .from('repid_score_events')
    .select('id', { count: 'exact', head: true })
    .eq('agent_id', agentId)
    .eq('event_type', PAI_CORRECTION_EVENT_TYPE)
    .gte('created_at', sinceIso)
    .neq('idempotency_key', exceptKey);
  return error || typeof count !== 'number' ? null : count;
};

export function createPaiCorrectionsRouter(deps: PaiCorrectionsDeps = {}): Router {
  const router = Router();
  const auth = deps.auth ?? (authMiddleware as RequestHandler);

  const enabled = (_req: Request, res: Response, next: NextFunction): void => {
    if (!receiptsEnabled()) {
      res.status(503).json({ error: 'disabled' });
      return;
    }
    next();
  };

  const agentOf = (req: Request): string | null => {
    const id = (req as { agent_id?: unknown }).agent_id;
    return typeof id === 'string' && id.trim() !== '' ? id.trim() : null;
  };

  // Each call is a few regex passes and one signature. 20 an hour per agent (per address if no agent).
  const correctionLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 20,
    keyGenerator: (req): string => agentOf(req) ?? ipKeyGenerator(trustedClientIp(req)),
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'too_many_requests' },
  });

  // Per-address brake on the keyless signature check, as /receipt/verify has.
  const verifyLimiter = rateLimit({
    windowMs: 60_000,
    max: 120,
    keyGenerator: (req): string => ipKeyGenerator(trustedClientIp(req)),
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'too_many_requests' },
  });

  router.post('/pai/corrections', enabled, auth, correctionLimiter, async (req: Request, res: Response): Promise<void> => {
    const agentId = agentOf(req);
    if (agentId === null) {
      res.status(403).json({ error: 'agent_key_required' });
      return;
    }
    const input = parseCorrectionBody(req.body);
    if (typeof input === 'string') {
      res.status(400).json({ error: 'invalid_body', message: input });
      return;
    }
    let sealed: ReturnType<typeof signCorrectionReceipt>;
    try {
      sealed = signCorrectionReceipt(buildCorrectionReceipt(agentId, input));
    } catch {
      // A signing key that is set but unusable. Never the error text: it is not ours to echo.
      res.status(503).json({ error: 'signing_unavailable' });
      return;
    }
    const score = await scoreCorrection(sealed.receipt, {
      write: deps.write ?? insertScoreEvent,
      creditedSince: deps.creditedSince ?? defaultCreditedSince,
    });
    res.status(200).json({ receipt: sealed.receipt, signature: sealed.signature, signed: sealed.signed, score });
  });

  router.post('/pai/receipts/verify', verifyLimiter, (req: Request, res: Response): void => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    res.status(200).json(checkCorrectionReceipt(body['receipt'], body['signature']));
  });

  return router;
}
