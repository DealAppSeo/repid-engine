import { ProviderAdapter, CompletionRequest, CompletionResponse, RateLimitError, AuthError, providerHttpError, defaultModelFor } from './types';

/**
 * NVIDIA NIM adapter (build.nvidia.com). OpenAI-compatible. Added 2026-12-03 as one more
 * free tier-0 provider, after a visitor request failed with Groq past its daily quota,
 * Cerebras answering 404 and Z.AI overloaded.
 *
 * The default model id was read from the live /v1/models list on 2026-12-03. The hosted
 * endpoints make no per-token charge; the account has a request-rate limit and may have a
 * credit allowance, so treat a 402 or 429 here as "this pool is empty", not as a fault.
 *
 * Joins the chain only when NVIDIA_NIM_API_KEY (or NVIDIA_API_KEY) is set. Remove it with
 * ROUTER_ENABLE_NVIDIA=false. Default model overridable via NVIDIA_MODEL.
 */
export class NvidiaAdapter implements ProviderAdapter {
  name = 'nvidia';
  tier: 0 | 1 = 0;
  free = true;

  async isHealthy(): Promise<boolean> { return true; }

  async complete(req: CompletionRequest): Promise<CompletionResponse> {
    const startTime = Date.now();
    const model = req.model || defaultModelFor('nvidia', 'nvidia/nemotron-3.5-lightning-30b-a3b');
    const timeout = req.timeout || 30000;

    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), timeout);

    let res: Response;
    try {
      res = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${req.apiKey}`,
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
      throw new Error(`NVIDIA fetch error: ${e.message}`);
    }
    clearTimeout(id);

    if (res.status === 401 || res.status === 403) throw new AuthError('NVIDIA auth failed');
    if (res.status === 429) {
      const retry = res.headers.get('retry-after');
      const retryMs = retry ? parseInt(retry) * 1000 : 10000;
      throw new RateLimitError('NVIDIA rate limited', retryMs);
    }
    if (!res.ok) throw await providerHttpError('NVIDIA', res);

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
