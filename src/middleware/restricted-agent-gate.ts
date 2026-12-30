import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { restrictedAgents } from '../config/restricted-agents';
import { db } from '../db';

/**
 * Confines a restricted agent's engine key to the two calls its work needs, and charges its model budget
 * before the model is reached. Mounted ahead of every router that checks keys itself, because several
 * routes skip authMiddleware. Does nothing while RESTRICTED_AGENTS is unset.
 *
 * It does its own key lookup: validateAgentApiKey answers "no such key" when the database is down, and
 * here that would let the agent through unrecognised.
 */
const ALLOWED = new Set(['POST /api/v1/llm/complete', 'POST /api/v1/peer-verify/respond']);
const LLM_FIELDS = new Set(['prompt', 'max_tokens', 'temperature', 'task_hint', 'tier_preference']);

/** Every key the request carries, in any form a route would accept. */
function presentedKeys(req: Request): string[] {
  return [req.headers.authorization, req.headers['x-api-key']].flat()
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.replace(/^bearer\s*/i, '').trim())
    .filter(Boolean);
}

export async function restrictedAgentGate(req: Request, res: Response, next: NextFunction): Promise<void> {
  const refuse = (status: number, error: string) => { res.status(status).json({ error }); };
  try {
    if (!process.env.RESTRICTED_AGENTS?.trim()) return next();
    const keys = presentedKeys(req);
    if (!keys.length) return next();
    const agents = restrictedAgents();

    for (const key of keys) {
      const { data, error } = await db.from('agent_api_keys').select('agent_id')
        .eq('key_hash', crypto.createHash('sha256').update(key).digest('hex')).is('revoked_at', null).maybeSingle();
      if (error) throw new Error(`key lookup failed: ${error.message}`);
      const id = data?.agent_id ? String(data.agent_id).toLowerCase() : null;
      const agent = id ? agents.get(id) : undefined;
      if (!id || !agent) continue;

      if (!ALLOWED.has(`${req.method} ${req.path}`)) {
        console.warn(`[restricted-agent] refused ${req.method} ${req.path} for ${id}`);
        return refuse(403, 'restricted_agent');
      }
      (req as any).restrictedAgent = { id };
      if (req.path === '/api/v1/llm/complete') {
        const body = (req.body ?? {}) as Record<string, unknown>;
        const { prompt, max_tokens: max } = body;
        // agent_id is not on the list: naming one makes the route score the call.
        if (!Object.keys(body).every((k) => LLM_FIELDS.has(k)) || typeof prompt !== 'string' || !prompt || !Number.isSafeInteger(max) || (max as number) <= 0) {
          return refuse(400, 'restricted_agent_request');
        }
        // A token is at least one byte, so this is the most the call can use.
        const { data: ok, error: budgetError } = await db.rpc('reserve_restricted_model_call', {
          p_agent_id: id, p_tokens: Buffer.byteLength(prompt) + (max as number), p_max_calls: agent.dailyCalls, p_max_tokens: agent.dailyTokens,
        });
        if (budgetError) throw new Error(`budget failed: ${budgetError.message}`);
        if (ok !== true) return refuse(429, 'restricted_agent_budget_spent');
      }
    }
    return next();
  } catch (e) {
    console.error(`[restricted-agent] refusing: ${(e as Error).message}`);
    return refuse(503, 'restricted_agent_check_failed');
  }
}
