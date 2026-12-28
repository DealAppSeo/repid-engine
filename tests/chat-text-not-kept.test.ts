/**
 * A person's chat text is used to answer and to score, then dropped (Sean, 2026-12-28).
 *
 * Drives the two real routes the public chat pages call, /llm/complete and /score-event, with every
 * database write, cache write and console line recorded, and asserts that no word of the question, of
 * an earlier turn, or of any model's answer reaches one of them. The model calls are asserted to carry
 * the text, so a pass cannot mean "the text never arrived".
 */
const writes: Array<{ table: string; row: unknown }> = [];
const cacheWrites: unknown[] = [];

jest.mock('../src/db', () => {
  const agent = { id: 'agent-1', agent_name: 'A', current_repid: 1000, activity_30d: 0, vested_repid: 0, vesting_cliff_ends_at: null, wisdom_score: 1000, vdr_count: 0 };
  const from = (table: string) => {
    const result = table === 'repid_agents' ? { data: agent, error: null } : { data: null, error: null };
    const q: any = {};
    for (const m of ['select', 'eq', 'is', 'in', 'gte', 'order', 'limit', 'not']) q[m] = () => q;
    q.single = q.maybeSingle = async () => result;
    q.then = (ok: any, no: any) => Promise.resolve(result).then(ok, no);
    for (const m of ['insert', 'upsert', 'update']) q[m] = (row: unknown) => { writes.push({ table, row }); return q; };
    return q;
  };
  return { db: { from, rpc: async () => ({ data: 0, error: null }) } };
});
jest.mock('../src/cache/dragonfly', () => ({
  ...jest.requireActual('../src/cache/dragonfly'),
  cacheGet: jest.fn(async () => null),
  cacheSet: jest.fn(async (...a: unknown[]) => { cacheWrites.push(a); }),
}));
jest.mock('../src/auth/api-keys', () => ({
  ...jest.requireActual('../src/auth/api-keys'),
  validateAgentApiKey: jest.fn().mockResolvedValue({ agent_id: 'agent-1', scopes: ['score_event'] }),
}));
jest.mock('../src/services/graph-rag/retrieval-service', () => ({ RetrievalService: class { async retrieve() { return []; } } }));
jest.mock('../src/providers/router', () => ({ ...jest.requireActual('../src/providers/router'), routeRequest: jest.fn() }));
jest.mock('../src/services/email-otp', () => ({
  gateEnabled: jest.fn(() => false),
  meterRun: jest.fn(() => ({ allowed: true, remaining: 9, verified: true, limit: 10 })),
}));

import request from 'supertest';
import express from 'express';
import agentsExternalRouter from '../src/routes/agents-external';
import { llmRouter, __resetAnonLlmBudget } from '../src/routes/route';
import { routeRequest } from '../src/providers/router';
import { buildShadowPersistRow } from '../src/services/anfis-shadow-persist';

const QUESTION = 'zebraquestion is my landlord allowed to do this';
const EARLIER = 'giraffehistory what I told you yesterday';
const ANSWER = 'walrusanswer yes, with notice';
const PEER = 'ocelotpeer a checker model said this';
const SECRET = /zebraquestion|giraffehistory|walrusanswer|ocelotpeer/i;

const app = express();
app.use(express.json());
app.use('/api/v1/agents', agentsExternalRouter);
app.use('/api', llmRouter);

const KEYS = ['GROQ_API_KEY', 'CEREBRAS_API_KEY', 'FIREWORKS_API_KEY', 'DEEPSEEK_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'CROSS_LLM_VERIFIER_URL', 'HAL_SCORE_EVENT_FACTCHECK', 'SCORE_EVENT_GUARD_MODE'];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const sent: string[] = [];
const logged: string[] = [];

beforeEach(() => {
  writes.length = cacheWrites.length = sent.length = logged.length = 0;
  __resetAnonLlmBudget();
  for (const k of KEYS) delete process.env[k];
  for (const k of ['GROQ_API_KEY', 'FIREWORKS_API_KEY', 'DEEPSEEK_API_KEY']) process.env[k] = 'test-key-not-real';
  for (const m of ['log', 'info', 'warn', 'error'] as const) {
    jest.spyOn(console, m).mockImplementation((...a: unknown[]) => { logged.push(a.map(String).join(' ')); });
  }
  jest.spyOn(global, 'fetch').mockImplementation(async (_url: any, init: any) => {
    const body = String(init?.body ?? '');
    sent.push(body);
    const content = body.includes('Classify this prompt') ? '{"category":"factual","confidence":"high"}' : PEER;
    return new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } });
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

const settle = () => new Promise((r) => setTimeout(r, 50)); // the audit writes are fire-and-forget
const tables = () => new Set(writes.map((w) => w.table));
function expectNothingKept() {
  expect(JSON.stringify(writes)).not.toMatch(SECRET);
  expect(JSON.stringify(cacheWrites)).not.toMatch(SECRET);
  expect(logged.join('\n')).not.toMatch(SECRET);
}

it.each(['off', 'enforce'])('score-event scores the exchange and keeps none of its words (guard %s)', async (mode) => {
  process.env.SCORE_EVENT_GUARD_MODE = mode;
  const res = await request(app).post('/api/v1/agents/agent-1/score-event').set('Authorization', 'Bearer ts_live_test').send({
    llm_provider: 'groq', certainty: 0.85, decision_text: ANSWER, outcome: 'success', task_domain: 'general', prompt: `${EARLIER}\n\n${QUESTION}`,
  });
  await settle();
  expect([200, 403]).toContain(res.status);
  // Presence: the checkers were asked about the text, and the comparison row was written.
  expect(sent.join('\n')).toMatch(/zebraquestion/);
  expect(sent.join('\n')).toMatch(/giraffehistory/);
  expect(tables()).toContain('cross_llm_comparisons');
  if (res.status === 200) expect(tables()).toContain('repid_score_events');
  expect(tables()).not.toContain('agent_memory_nodes');
  expectNothingKept();
});

it.each([true, false])('llm/complete logs the routing choice and keeps none of the words (model succeeds: %s)', async (ok) => {
  const complete = ok
    ? jest.fn().mockResolvedValue({ answer: ANSWER, provider: 'groq', model: 'm', tokensIn: 1, tokensOut: 1, latencyMs: 1 })
    : jest.fn().mockRejectedValue(new Error('provider down'));
  (routeRequest as jest.Mock).mockResolvedValue({
    adapter: { name: 'groq', tier: 0, isHealthy: jest.fn().mockResolvedValue(true), complete },
    decision: { chosen_provider: 'groq', chosen_tier: '0a', reason: 'priority_healthy', tried: [] },
    staticProvider: 'groq', staticTier: '0a', anfisProvider: 'groq', anfisTier: '0a', anfisConfidence: 0.5,
  });
  const res = await request(app).post('/api/v1/llm/complete').send({ prompt: `${EARLIER}\n\n${QUESTION}` });
  await settle();
  if (ok) expect(res.body.answer).toBe(ANSWER);
  expect(JSON.stringify(complete.mock.calls)).toMatch(/zebraquestion/);
  const row = writes.find((w) => w.table === 'anfis_routing_logs')?.row as Record<string, unknown>;
  expect(row).toMatchObject({ request_text: '', success: ok });
  expect(row.category).toBeTruthy();
  expectNothingKept();
});

it('the shadow routing row has no prompt field to fill', () => {
  const row = buildShadowPersistRow({ staticProvider: 'groq', staticTier: '0a', staticReason: 's', anfisProvider: 'groq', anfisTier: '0a', anfisConfidence: 1 });
  expect(row).not.toHaveProperty('prompt_preview');
});
