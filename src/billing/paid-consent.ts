import { createHash, randomUUID } from 'node:crypto';
import { PRICING_PER_1M_TOKENS } from './pricing';
import { RESERVE_USD } from './paid-fallback';

// D-216. Short-lived, single-process offers. Losing this map (restart, another
// replica) denies redemption. Never persist the prompt, session or provider key.
type Offer = {
  id: string;
  provider: string;
  model: string;
  payer: 'user' | 'host';
  max_usd: number;
  max_tokens: number;
  expires_at: number;
};
const pending = new Map<string, { binding: string; offer: Offer }>();

export function questionBinding(session: unknown, fields: unknown[]): string | undefined {
  if (typeof session !== 'string' || !/^[a-f0-9]{32,128}$/.test(session)) return;
  return createHash('sha256').update(JSON.stringify([session, ...fields])).digest('hex');
}

// Restrict offers to adapters honoring both model and output limit. No
// unpriced fallback. Bound the request at our rate card, including framing
// headroom. This is not a guarantee about the provider's eventual invoice.
export function offerPaid(binding: string | undefined, provider: string, model: string,
  payer: Offer['payer'], prompt: string, maxTokens?: number): Offer | undefined {
  if (!binding || !['openai','anthropic','gemini','cohere','deepseek'].includes(provider)) return;
  const rate = PRICING_PER_1M_TOKENS[provider]?.[model];
  if (!rate || !(rate.in > 0 && rate.out > 0)) return;
  const limit = maxTokens ?? 1024;
  const upper = ((Buffer.byteLength(prompt) + 256) * rate.in + limit * rate.out) / 1e6;
  if (!(upper > 0 && upper <= RESERVE_USD)) return;
  const now = Date.now();
  for (const [id, entry] of pending) {
    if (entry.offer.expires_at > now) break;
    pending.delete(id);
  }
  if (pending.size >= 4096) return;
  const offer = { id: randomUUID(), provider, model, payer, max_usd: RESERVE_USD,
    max_tokens: limit, expires_at: now + 120_000 };
  pending.set(offer.id, { binding, offer });
  return offer;
}

// Consume synchronously before routing can await. A decline also invalidates
// its offer. An unknown outcome after a provider failure needs a new decision.
export function takeDecision(binding: string | undefined, decision: unknown): Offer | 'declined' | undefined {
  if (!binding || !decision || typeof decision !== 'object') return;
  const { id, approved } = decision as { id?: unknown; approved?: unknown };
  if (typeof id !== 'string' || typeof approved !== 'boolean') return;
  const entry = pending.get(id);
  if (!entry || entry.binding !== binding) return;
  pending.delete(id);
  if (entry.offer.expires_at <= Date.now()) return;
  return approved ? entry.offer : 'declined';
}
