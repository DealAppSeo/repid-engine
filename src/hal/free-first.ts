/**
 * free-first.ts: HAL_FREE_FIRST=true asks every free host for a seat before the host that bills per token.
 *
 * Off (the default) this file does nothing, and the panel is the one buildFactCheckProvidersWith() already built.
 *
 * WHY. Measured on llm_call_log, 7 days to 2027-01-01, 1,212 checks: groq's gpt-oss-20b answered 334 times and refused
 * 876 times ("requests per day: Limit 100"), and each refusal went straight to Cerebras. The qwen seat went to Cerebras
 * every time. Groq's limit is per model, so gpt-oss-120b and qwen3.8-27b each have a free 100 a day that nothing asked.
 *
 * | seat (family) | first              | then                              | last, billed          |
 * |---------------|--------------------|-----------------------------------|-----------------------|
 * | openai        | groq gpt-oss-20b   | groq gpt-oss-120b, by the gateway | cerebras gpt-oss-120b |
 * | qwen          | groq qwen3.8-27b, by the gateway |                     | cerebras qwen         |
 * | glm           | z.ai glm-4.5-flash | none: it is the slowest seat, and a second wait would double it | none |
 * | gemini        | OpenRouter gemma-4-31b-it:free |                       | none                  |
 *
 * A seat is still one family and one vote: a stand-in answers IN PLACE of the one that failed, never beside it.
 *
 * TWO ROUTES, NO MODEL ON BOTH. Groq's two extra models go through the LiteLLM gateway, so a retired model is one line
 * in its config. OpenRouter is called directly: through the gateway it would draw on the same daily allowance. The fleet
 * answers with Nemotron, so no seat here is Nemotron: a judge should not come from the answerer's maker.
 *
 * PRIVACY. HAL's text can come from users. Every OpenRouter call here says data_collection "deny": OpenRouter then uses
 * only hosts it lists as not collecting prompts, and refuses the call when a model has none
 * (its docs, "Provider selection"). A refused seat is a missing voter, not a leak.
 */
import { PROVIDER_URLS } from '../egress/provider-hosts';
import { isProviderDisabled } from '../providers/disabled-providers';
import type { FactCheckProviderCfg } from './fact-check';

export function freeFirstOn(): boolean {
  return process.env.HAL_FREE_FIRST === 'true';
}

/** Gateway names, defined in trinity-ecosystem's litellm.config.yaml with no fallback: a name must stay one family. */
export const GATEWAY_GPT_OSS = 'hal/gpt-oss-120b';
export const GATEWAY_QWEN = 'hal/qwen3.8-27b';
export const FREE_GEMMA = 'google/gemma-4-31b-it:free';
/** Who really answers those two gateway names, so they count as one host with the direct groq seat. */
const GROQ_HOST = new URL(PROVIDER_URLS.groqChatCompletions).host;

/**
 * Rearrange a built panel. Returns a new list; a seat whose extra key is missing is left exactly as it was.
 *
 * LLM_DISABLED_PROVIDERS reaches every host here, not only the head of a seat. The caller filters by the head's name, so
 * a switched-off host one step down the chain would still be asked, and "cerebras" off would still bill. "groq",
 * "cerebras" and "openrouter" each cover all of that vendor's models; groq-120b, groq-qwen and or-gemma work alone.
 */
export function applyFreeFirst(panel: FactCheckProviderCfg[]): FactCheckProviderCfg[] {
  const base = process.env.LITELLM_URL?.trim().replace(/\/+$/, '');
  const gatewayKey = process.env.LITELLM_MASTER_KEY?.trim();
  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();

  const cerebrasOff = isProviderDisabled('cerebras');
  const billed = (next: FactCheckProviderCfg | undefined): { standIn?: FactCheckProviderCfg } =>
    next && !cerebrasOff && !isProviderDisabled(next.name) ? { standIn: next } : {};
  const viaGateway = (name: string, model: string, family: string): FactCheckProviderCfg | undefined =>
    base && gatewayKey && !isProviderDisabled('groq') && !isProviderDisabled(name)
      ? { name, endpoint: `${base}/v1/chat/completions`, apiKey: gatewayKey, model, family, tier: 'free', upstream: GROQ_HOST }
      : undefined;
  const out = panel.map((seat): FactCheckProviderCfg => {
    if (seat.name === 'groq' && seat.family === 'openai') {
      const next = viaGateway('groq-120b', GATEWAY_GPT_OSS, 'openai');
      const { standIn, ...head } = seat;
      return next ? { ...head, standIn: { ...next, ...billed(standIn) } } : { ...head, ...billed(standIn) };
    }
    if (seat.name === 'cerebras' && seat.family === 'qwen') {
      const first = viaGateway('groq-qwen', GATEWAY_QWEN, 'qwen');
      return first ? { ...first, ...billed(seat) } : seat;
    }
    return seat;
  });
  if (openRouterKey && !isProviderDisabled('openrouter') && !out.some((s) => s.family === 'gemini')) {
    out.push({
      name: 'or-gemma', endpoint: PROVIDER_URLS.openrouterChatCompletions, apiKey: openRouterKey, model: FREE_GEMMA,
      family: 'gemini', tier: 'free', extraBody: { provider: { data_collection: 'deny' } },
    });
  }
  return out;
}

// ── A HOST THAT SAID "NOT NOW" IS LEFT ALONE FOR A WHILE ────────────────────────────────────────────────────────────
// Without this every check asks it again: in those 7 days, 876 refusals from groq and 744 from an account with no
// balance, each asked before the seat could move on. In memory only, so a restart asks once more.

const restingUntil = new Map<string, number>();
const keyOf = (p: { name: string; model: string }): string => `${p.name}|${p.model}`;

/** How long to leave a host alone after this error; 0 = ask again next time (a timeout, a 5xx, a garbled reply). */
export function restMsAfter(error: string | undefined): number {
  const e = error ?? '';
  const status = Number(/^HTTP (\d{3})\b/.exec(e)?.[1]);
  // No balance, no permission, no such model (or no host left that keeps nothing): only an owner changes these.
  if ([401, 402, 403, 404, 410].includes(status)) return 60 * 60_000;
  // A day's allowance. Groq's refills one request about every 14 minutes, so 15 finds the next one.
  if (status === 429 && /per[- ]day|\(RPD\)|\(TPD\)/i.test(e)) return 15 * 60_000;
  return 0;
}

export function noteResult(p: { name: string; model: string }, error: string | undefined, now = Date.now()): void {
  const ms = restMsAfter(error);
  if (ms > 0) restingUntil.set(keyOf(p), now + ms);
}

export function isResting(p: { name: string; model: string }, now = Date.now()): boolean {
  return now < (restingUntil.get(keyOf(p)) ?? 0);
}

export function resetResting(): void {
  restingUntil.clear();
}
