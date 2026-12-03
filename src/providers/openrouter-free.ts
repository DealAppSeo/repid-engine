import { CompletionRequest, CompletionResponse, defaultModelFor } from './types';
import { OpenRouterAdapter } from './openrouter';

/**
 * OpenRouter's Free Models Router (`openrouter/free`): OpenRouter picks a zero-priced model.
 * Same key as the paid OpenRouter adapter, different model, and a different name so the two
 * are classified, ordered and logged apart: `openrouter` is a cheap PAID last resort.
 *
 * OFF unless ROUTER_ENABLE_OPENROUTER_FREE=true. Two reasons it is not on by default:
 *   1. Free models on OpenRouter are rate-limited per account per day, and an earlier `:free`
 *      default 429'd under load (see openrouter.ts).
 *   2. Which company serves a free model is OpenRouter's choice per request, and some free
 *      models keep prompts for training. Turning this on is a decision about visitors' text.
 * Default model overridable via OPENROUTER_FREE_MODEL.
 */
export class OpenRouterFreeAdapter extends OpenRouterAdapter {
  name = 'openrouter-free';

  async complete(req: CompletionRequest): Promise<CompletionResponse> {
    return super.complete({ ...req, model: req.model || defaultModelFor('openrouter-free', 'openrouter/free') });
  }
}
