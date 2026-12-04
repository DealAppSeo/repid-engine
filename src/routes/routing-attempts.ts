/**
 * How long POST /v1/llm/complete keeps trying providers before it answers 503.
 *
 * It used to stop after three attempts. On 2026-12-03 a visitor's request died in under a
 * second: Cerebras answered 404 for a model it no longer serves, Groq was past its free daily
 * quota, Z.AI said it was overloaded, and Gemini, the next pick, was never tried. Three
 * providers that fail in milliseconds are not three real tries.
 *
 * So the bound is the whole fallback chain, with a clock to stop a slow chain: a provider
 * that hangs can take 20 s, and a visitor is watching a spinner. The loop also ends early
 * when the router says every provider is exhausted.
 */
import { operationalCostClass } from '../providers/cost-class';
export const MAX_ROUTING_ATTEMPTS = 8; // groq, cerebras, zai, sambanova, gemini, cohere, deepseek, openrouter
// trustshell.dev stops waiting at 30 s (lib/repid-engine.ts ENGINE_TIMEOUT_MS), so starting a
// new provider after 25 s can only produce an answer nobody is there to read.
export const ROUTING_DEADLINE_MS = 25_000;

export function mayAttempt(attemptsMade: number, startedAt: number, now: number): boolean {
  return attemptsMade < MAX_ROUTING_ATTEMPTS && now - startedAt < ROUTING_DEADLINE_MS;
}

/**
 * Tier-0 providers a caller with no key may NOT be routed to: everything that is not on a
 * free-tier entitlement. 'unpriced' is excluded too, because "we have no price" is not "free".
 * Without this, raising the attempt bound would walk a keyless caller into providers billed
 * to our own keys; the old three-attempt cap was the only thing that happened to prevent it.
 */
/** Is a default call to this provider paid from our balance? Same rule notFreeForKeyless applies to a chain. */
export function billedToUs(provider: string, classOf: (provider: string) => string = operationalCostClass): boolean {
  return classOf(provider) !== 'free' || DECLARED_FREE_BUT_BILLED.includes(provider);
}

export function notFreeForKeyless(chain: string[], classOf: (provider: string) => string): string[] {
  return chain.filter((p) => classOf(p) !== 'free' || DECLARED_FREE_BUT_BILLED.includes(p));
}

/**
 * Providers the free-tier list names that still bill us on a default request. `openrouter`
 * is one: its adapter's default is a cheap PAID model paid from our balance, chosen because
 * the free slugs rate-limited (see providers/openrouter.ts).
 */
export const DECLARED_FREE_BUT_BILLED = ['openrouter'];

/**
 * A request this size or larger can by itself use up a free provider's per-minute token
 * allowance (the smallest we have seen is about 6,000 tokens). Counted as the prompt's
 * characters plus four per requested output token: about 5,000 tokens.
 */
export const LARGE_REQUEST_CHARS = 20_000;

export function requestChars(prompt: unknown, maxTokens: unknown): number {
  return (typeof prompt === 'string' ? prompt.length : 0) + 4 * (typeof maxTokens === 'number' && maxTokens > 0 ? maxTokens : 0);
}

/**
 * Does a failed call say something about the PROVIDER? Not when the caller supplied the key:
 * tier-1 calls use the caller's key when one is given, and its 401 or 429 is the caller's.
 */
export function failureIsTheProviders(provider: string, tier: number, callerKeys?: Record<string, string>, error?: unknown, sizeChars = 0): boolean {
  // A large request (a long prompt, or a big max_tokens) can draw a 429 (tokens per minute) or a
  // timeout from a healthy provider, and the caller chose the size. Its failures are never written to the health map everyone shares.
  // A provider that is really down is still marked by the next ordinary-sized request.
  if (sizeChars > LARGE_REQUEST_CHARS) return false;
  // 400, 413 and 422 mean the provider refused THIS request (a field it will not accept, a
  // body too large). That is about the request. A 404 stays a provider fault: it is how a
  // retired model shows up.
  if (/ HTTP (400|413|422)(?![0-9])/.test(String((error as { message?: unknown } | undefined)?.message ?? ''))) return false;
  return tier === 0 || !callerKeys?.[provider];
}

/** Longest prompt a caller other than our operator key may send. About 14,000 tokens. LLM_MAX_PROMPT_CHARS overrides. */
export function maxPromptChars(): number {
  const n = Number(process.env['LLM_MAX_PROMPT_CHARS']);
  return Number.isInteger(n) && n > 0 ? n : 48_000;
}

export function promptTooLong(prompt: unknown): boolean {
  return typeof prompt === 'string' && prompt.length > maxPromptChars();
}

/** max_tokens and temperature as a caller may send them. Absent is fine; nonsense is a 400 from us, not from eight providers. */
export function badSamplingFields(maxTokens: unknown, temperature: unknown): string | null {
  if (maxTokens !== undefined && (typeof maxTokens !== 'number' || !Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > 32768)) return 'max_tokens must be a whole number from 1 to 32768';
  if (temperature !== undefined && (typeof temperature !== 'number' || !Number.isFinite(temperature) || temperature < 0 || temperature > 2)) return 'temperature must be a number from 0 to 2';
  return null;
}
