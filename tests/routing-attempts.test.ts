import { readFileSync } from 'fs';
import { join } from 'path';
import { MAX_ROUTING_ATTEMPTS, ROUTING_DEADLINE_MS, mayAttempt, notFreeForKeyless, failureIsTheProviders } from '../src/routes/routing-attempts';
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
    expect(out).toEqual(['gemini', 'cohere', 'deepseek', 'never-priced']);
    const src = readFileSync(join(__dirname, '../src/routes/route.ts'), 'utf8');
    expect(src).toContain('!keyed && !bringsOwnKeys ? notFreeForKeyless(tier0aChainNames(), operationalCostClass) : []');
    expect(src).toContain('...anonExclusions, ...paidForKeyless])');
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
});
