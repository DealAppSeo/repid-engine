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
