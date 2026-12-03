import { ProviderAdapter, CompletionRequest, CompletionResponse, RateLimitError, AuthError, providerHttpError, defaultModelFor } from './types';

/**
 * Kilo AI Gateway adapter (ai-gateway.kilo.ai). OpenAI-compatible. Added 2026-12-03 as one
 * more free tier-0 pool. `kilo-auto/free` lets Kilo pick a zero-priced model per request.
 *
 * Read on 2026-12-03 from kilo.ai/terms and kilo.ai/docs/gateway:
 *   - Terms 1(A) and 5(C)(i) allow using the API to make the service available to our own
 *     end users; we answer for their use.
 *   - Free models work with no account: 200 requests per hour per IP address. That is one
 *     allowance for every caller of this engine, so a 429 here means "pool empty".
 *   - Auto Free "may route your requests to providers that log prompts and outputs and use
 *     them to improve their services", and Terms 7(A) give Kilo a licence to use submitted
 *     text to improve its own products.
 *
 * OFF unless ROUTER_ENABLE_KILO=true, for that last reason: turning it on is a decision
 * about visitors' text, the same decision as openrouter-free.ts. KILO_API_KEY is optional;
 * without it requests go out with no Authorization header. Model overridable via KILO_MODEL.
 */
/** What resolveAdapterKey answers when no KILO_API_KEY is set: the router skips a provider with no key. */
export const KILO_ANONYMOUS = 'anonymous';

export class KiloAdapter implements ProviderAdapter {
  name = 'kilo';
  tier: 0 | 1 = 0;
  free = true;

  async isHealthy(): Promise<boolean> { return true; }

  async complete(req: CompletionRequest): Promise<CompletionResponse> {
    const startTime = Date.now();
    const model = req.model || defaultModelFor('kilo', 'kilo-auto/free');
    const timeout = req.timeout || 30000;
    // Read here, not from req.apiKey: with no key set the router hands over a placeholder (KILO_ANONYMOUS).
    const ownKey = process.env['KILO_API_KEY']?.trim();

    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), timeout);

    let res: Response;
    try {
      res = await fetch('https://ai-gateway.kilo.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          ...(ownKey ? { 'Authorization': `Bearer ${ownKey}` } : {}),
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: req.prompt }],
          max_tokens: req.maxTokens,
          temperature: req.temperature
        }),
        signal: controller.signal
      });
    } catch (e: any) {
      clearTimeout(id);
      throw new Error(`Kilo fetch error: ${e.message}`);
    }
    clearTimeout(id);

    if (res.status === 401 || res.status === 403) throw new AuthError('Kilo auth failed');
    if (res.status === 429) {
      const retry = res.headers.get('retry-after');
      const retryMs = retry ? parseInt(retry) * 1000 : 10000;
      throw new RateLimitError('Kilo rate limited', retryMs);
    }
    if (!res.ok) throw await providerHttpError('Kilo', res);

    const data = await res.json();
    return {
      answer: data.choices?.[0]?.message?.content || '',
      tokensIn: data.usage?.prompt_tokens || 0,
      tokensOut: data.usage?.completion_tokens || 0,
      latencyMs: Date.now() - startTime,
      provider: this.name,
      model,
      rawResponse: data
    };
  }
}
