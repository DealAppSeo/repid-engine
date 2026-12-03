import { readFileSync } from 'fs';
import { join } from 'path';
import { MAX_ROUTING_ATTEMPTS, ROUTING_DEADLINE_MS, mayAttempt, notFreeForKeyless, failureIsTheProviders, badSamplingFields, promptTooLong, maxPromptChars, LARGE_REQUEST_CHARS, requestChars } from '../src/routes/routing-attempts';
import { operationalCostClass } from '../src/providers/cost-class';

describe('how long /llm/complete keeps trying providers', () => {
  it('three fast failures do not end the request (the 2026-12-03 visitor failure)', () => {
    expect(mayAttempt(3, 0, 900)).toBe(true);
  });

  it('stops after the whole chain has been tried', () => {
    expect(mayAttempt(MAX_ROUTING_ATTEMPTS - 1, 0, 900)).toBe(true);
    expect(mayAttempt(MAX_ROUTING_ATTEMPTS, 0, 900)).toBe(false);
  });

  it('stops when the clock runs out, however few were tried', () => {
    expect(mayAttempt(1, 0, ROUTING_DEADLINE_MS - 1)).toBe(true);
    expect(mayAttempt(1, 0, ROUTING_DEADLINE_MS)).toBe(false);
  });

  it('the route uses this bound and has no attempt count of its own', () => {
    const src = readFileSync(join(__dirname, '../src/routes/route.ts'), 'utf8');
    expect(src).toContain('while (mayAttempt(attempts, routingStartedAt, Date.now()))');
    expect(src).not.toMatch(/const maxAttempts = \d/);
  });

  it('a caller with no key is never routed to a provider billed to us', () => {
    const chain = ['groq', 'cerebras', 'zai', 'sambanova', 'gemini', 'cohere', 'deepseek', 'openrouter', 'never-priced'];
    const out = notFreeForKeyless(chain, operationalCostClass);
    // openrouter is on the free-tier list, but its default model is paid from our balance.
    expect(out).toEqual(['gemini', 'cohere', 'deepseek', 'openrouter', 'never-priced']);
    const src = readFileSync(join(__dirname, '../src/routes/route.ts'), 'utf8');
    expect(src).toContain('freePoolCaller && !paidFallbackOpen() ? notFreeForKeyless([...tier0aChainNames(), ...slmChainNames()], operationalCostClass) : []');
    // The small-model adapters run on our own keys and are not on the free list.
    expect(notFreeForKeyless(['llama-3-2-1b', 'gemma-3-2b', 'phi-4'], operationalCostClass)).toEqual(['llama-3-2-1b', 'gemma-3-2b', 'phi-4']);
    expect(src).toContain('...anonExclusions, ...paidForKeyless])');
  });

  it('an agent key is not our operator key: it gets the free pool, free pins, and no tier-1 call on our keys', () => {
    const src = readFileSync(join(__dirname, '../src/routes/route.ts'), 'utf8');
    expect(src).toContain('const operatorKeyed = hasValidEnvApiKey(req.headers);');
    expect(src).toContain('keyed && !operatorKeyed ? envKeyedTier1(user_paid_keys');
    expect(src).toContain('} else if (!operatorKeyed && !bringsOwnKeys && model != null) {');
    expect(src).toContain('...(!operatorKeyed && !bringsOwnKeys ? { pin_free_only: true } : {})');
    // `keyed` alone must not decide what may be spent anywhere in the route.
    expect(src).not.toContain('!keyed && !bringsOwnKeys');
  });

  it('an oversized prompt is refused before any provider sees it', () => {
    expect(promptTooLong('x'.repeat(maxPromptChars()))).toBe(false);
    expect(promptTooLong('x'.repeat(maxPromptChars() + 1))).toBe(true);
    expect(promptTooLong(undefined)).toBe(false); // the missing-prompt 400 answers that
    const src = readFileSync(join(__dirname, '../src/routes/route.ts'), 'utf8');
    expect(src.indexOf('!operatorKeyed && promptTooLong(prompt)')).toBeGreaterThan(0);
    expect(src.indexOf('!operatorKeyed && promptTooLong(prompt)')).toBeLessThan(src.indexOf('// F1 family pin. Checked before the gate meters a run'));
  });

  it('a failure on a large prompt is not recorded against the provider, whatever the error', () => {
    const rateLimited = new Error('Groq rate limited');
    expect(failureIsTheProviders('groq', 0, undefined, rateLimited, LARGE_REQUEST_CHARS)).toBe(true);
    expect(failureIsTheProviders('groq', 0, undefined, rateLimited, LARGE_REQUEST_CHARS + 1)).toBe(false);
    expect(failureIsTheProviders('groq', 0, undefined, new Error('Groq fetch error: aborted'), LARGE_REQUEST_CHARS + 1)).toBe(false);
    // max_tokens counts toward the size: a short prompt asking for 32,768 tokens is a large request.
    expect(requestChars('hi', 32768)).toBeGreaterThan(LARGE_REQUEST_CHARS);
    expect(requestChars('x'.repeat(2000), 1500)).toBeLessThan(LARGE_REQUEST_CHARS);
    expect(requestChars(undefined, 'many')).toBe(0);
    const src = readFileSync(join(__dirname, '../src/routes/route.ts'), 'utf8');
    expect(src).toContain('| undefined, error, requestChars(prompt, max_tokens));');
  });

  it("a failure on the caller's own key is not recorded against the provider", () => {
    expect(failureIsTheProviders('openai', 1, { openai: 'junk' })).toBe(false);
    expect(failureIsTheProviders('openai', 1, { anthropic: 'junk' })).toBe(true);
    expect(failureIsTheProviders('openai', 1, undefined)).toBe(true);
    expect(failureIsTheProviders('groq', 0, { groq: 'ignored-for-tier-0' })).toBe(true);
    const src = readFileSync(join(__dirname, '../src/routes/route.ts'), 'utf8');
    expect(src).toContain('if (ours) markRateLimit(');
    expect(src).not.toContain("new AuthError(`No key found for");
  });

  it('a request the provider refused as malformed is not recorded against the provider', () => {
    expect(failureIsTheProviders('groq', 0, undefined, new Error('Groq HTTP 400: bad temperature'))).toBe(false);
    expect(failureIsTheProviders('groq', 0, undefined, new Error('Groq HTTP 422'))).toBe(false);
    expect(failureIsTheProviders('cerebras', 0, undefined, new Error('Cerebras HTTP 404: model_not_found'))).toBe(true);
    expect(failureIsTheProviders('groq', 0, undefined, new Error('Groq HTTP 500'))).toBe(true);
  });

  it('nonsense max_tokens or temperature is refused before any provider is called', () => {
    expect(badSamplingFields(undefined, undefined)).toBeNull();
    expect(badSamplingFields(400, 0.7)).toBeNull();
    for (const m of [0, -1, 1.5, '100', 1e9, null]) expect(badSamplingFields(m, undefined)).toMatch(/max_tokens/);
    for (const t of [-0.1, 2.1, '1', NaN, null]) expect(badSamplingFields(undefined, t)).toMatch(/temperature/);
    const src = readFileSync(join(__dirname, '../src/routes/route.ts'), 'utf8');
    expect(src.indexOf('badSamplingFields(max_tokens, temperature)')).toBeGreaterThan(0);
    expect(src.indexOf('badSamplingFields(max_tokens, temperature)')).toBeLessThan(src.indexOf('// F1 family pin. Checked before the gate meters a run'));
  });
});
