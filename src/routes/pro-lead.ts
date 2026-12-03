/**
 * POST /api/v1/leads/professional  {name, email, note?, ref?}
 *   → {ok, mode: 'test'|'live'} | {ok:false, error}
 * The answer never says whether the address wrote in before or whether its mail went out.
 *
 * Sends the confirmation and the owner alert for a Professional AI enquiry. Off by default
 * (mode 'test', nothing sent). See src/services/pro-lead-mail.ts.
 */
import { Router, Request, Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { trustedClientIp } from '../middleware/client-ip';
import { handleProLead, publicAnswer } from '../services/pro-lead-mail';

export const proLeadRouter = Router();

const limiter = rateLimit({
  windowMs: 60_000,
  max: 10,
  keyGenerator: (req): string => ipKeyGenerator(trustedClientIp(req)),
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'too_many_requests' },
});

proLeadRouter.post('/v1/leads/professional', limiter, async (req: Request, res: Response): Promise<void> => {
  const result = await handleProLead(req.body, trustedClientIp(req));
  res.status(result.ok ? 200 : result.error === 'too_many_requests' ? 429 : 400).json(publicAnswer(result));
});
