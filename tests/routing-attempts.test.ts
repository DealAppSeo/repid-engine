import { readFileSync } from 'fs';
import { join } from 'path';
import { MAX_ROUTING_ATTEMPTS, ROUTING_DEADLINE_MS, mayAttempt } from '../src/routes/routing-attempts';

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
});
