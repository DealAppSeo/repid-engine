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
export function notFreeForKeyless(chain: string[], classOf: (provider: string) => string): string[] {
  return chain.filter((p) => classOf(p) !== 'free');
}

/**
 * Does a failed call say something about the PROVIDER? Not when the caller supplied the key:
 * tier-1 calls use the caller's key when one is given, and its 401 or 429 is the caller's.
 */
export function failureIsTheProviders(provider: string, tier: number, callerKeys?: Record<string, string>): boolean {
  return tier === 0 || !callerKeys?.[provider];
}
