// Real HTTP handler and allowance. No external providers, database or pager.
import { randomBytes } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { llmRouter, __resetAnonLlmBudget } from '../src/routes/route';
import { routeRequest } from '../src/providers/router';
import { paidFallbackSpentUsd, resetPaidFallback } from '../src/billing/paid-fallback';

jest.mock('../src/providers/router', () => ({ ...jest.requireActual('../src/providers/router'), routeRequest: jest.fn() }));
jest.mock('../src/services/operator-pager', () => ({ pageOperator: jest.fn() }));
jest.mock('../src/db', () => ({ db: { from: () => ({ insert: jest.fn() }) } }));
jest.mock('../src/billing/log-call', () => ({ logLlmCall: jest.fn() }));
jest.mock('../src/billing/caps', () => ({ incrementSpend: async () => undefined }));
jest.mock('../src/providers/health', () => ({ markSuccess: jest.fn(), markFailure: jest.fn() }));
jest.mock('../src/utils/tool-call-logger', () => ({ logToolCall: jest.fn() }));
jest.mock('../src/services/email-otp', () => ({ gateEnabled: () => false }));
jest.mock('../src/scoring/pipeline', () => ({}));
jest.mock('../src/auth/api-keys', () => ({}));

const app = express().use(express.json()).use('/api', llmRouter);
const fresh = () => randomBytes(24).toString('hex');
const post = (body: object) => request(app).post('/api/v1/llm/complete').send(body);
const paid = jest.fn();
let freeQuota = 0;
const free = jest.fn(async ({apiKey}) => {
  if (apiKey !== process.env.GROQ_API_KEY || freeQuota-- <= 0) throw Error('quota exhausted');
  return { answer: 'free', model: 'test', tokensIn: 2, tokensOut: 1, latencyMs: 1 };
});
const decision = (name: string, tier: number, complete: any) => ({
  adapter: name ? { name, tier, complete } : null,
  decision: { chosen_provider: name, chosen_tier: tier ? '1' : '0a', reason: name ? 'priority_healthy' : 'all_exhausted', tried: [] },
});
beforeEach(() => {
  jest.clearAllMocks();
  resetPaidFallback();
  __resetAnonLlmBudget();
  process.env.GROQ_API_KEY = fresh();
  process.env.DEEPSEEK_API_KEY = fresh();
  process.env.LLM_PAID_FALLBACK_DAILY_USD = '1';
  freeQuota = 0;
  paid.mockImplementation(async ({model}) => ({ answer: 'paid', model, tokensIn: 2, tokensOut: 1, latencyMs: 1 }));
  (routeRequest as jest.Mock).mockImplementation(async (r, excluded) => {
    if (r.tier_preference === 'tier1_only') return decision('openai', 1, paid);
    if (!excluded.includes('groq')) return decision('groq', 0, free);
    if (!excluded.includes('deepseek')) return decision('deepseek', 0, paid);
    return decision('', 0, null);
  });
});

it('Auto never routes a premature key and succeeds on free quota', async () => {
  freeQuota = 1;
  expect((await post({ prompt: 'hi', user_paid_keys: {openai: fresh()} })).body.answer).toBe('free');
  expect(Boolean((routeRequest as jest.Mock).mock.calls[0][0].user_paid_keys)).toBe(false);
  expect(paid).not.toHaveBeenCalled();
});

it('Free only stays closed even with allowance left', async () => {
  expect((await post({prompt:'hi', tier_preference:'tier0_only', consent_session:fresh()})).status).toBe(503);
  expect(paid).not.toHaveBeenCalled();
  expect(paidFallbackSpentUsd()).toBe(0);
});

describe.each(['user', 'host'] as const)('%s pays', payer => {
  const body = () => ({prompt:'How do I teach fractions?', consent_session:fresh(),
    tier_preference:'auto', ...(payer === 'user' ? {paid_provider:'openai'} : {})});
  const offer = async (question: object) => {
    const result = await post(question);
    expect(result.status).toBe(402);
    expect(result.body.offer).toMatchObject({payer, model:expect.any(String), max_usd:expect.any(Number)});
    expect(paidFallbackSpentUsd()).toBe(0);
    expect(paid).not.toHaveBeenCalled();
    return result.body.offer.id;
  };
  const yes = (q: object, id: string) => ({...q, paid_consent:{id, approved:true},
    ...(payer === 'user' ? {user_paid_keys:{openai:fresh()}} : {})});

  it('decline cancels the offer even if a late approval arrives', async () => {
    const q = body(), id = await offer(q);
    expect((await post({...q, paid_consent:{id, approved:false}})).body.error).toBe('paid_declined');
    expect((await post(yes(q,id))).status).toBe(403);
    expect(paid).not.toHaveBeenCalled();
    expect(paidFallbackSpentUsd()).toBe(0);
  });
  it('timeout refuses the old approval', async () => {
    const q = body(), id = await offer(q);
    const clock = jest.spyOn(Date,'now').mockReturnValue(Date.now()+121000);
    try { expect((await post(yes(q,id))).status).toBe(403); } finally { clock.mockRestore(); }
    expect(paid).not.toHaveBeenCalled();
    expect(paidFallbackSpentUsd()).toBe(0);
  });
  it('changed question or session cannot spend, concurrent yes and replay give one call', async () => {
    const q = body(), id = await offer(q), confirm = yes(q,id);
    expect((await post({...confirm,prompt:'Other'})).status).toBe(403);
    expect((await post({...confirm,consent_session:fresh()})).status).toBe(403);
    const results = await Promise.all([post(confirm),post(confirm)]);
    expect(results.map(r=>r.status).sort()).toEqual([200,403]);
    expect(paid).toHaveBeenCalledTimes(1);
    expect(paid.mock.calls[0][0].apiKey === (confirm.user_paid_keys?.openai ?? process.env.DEEPSEEK_API_KEY)).toBe(true);
    expect(paidFallbackSpentUsd()).toBe(payer === 'host' ? 0.02 : 0);
  });
  it('a failed billable call cannot retry or reuse approval', async () => {
    const q = body(), id = await offer(q);
    paid.mockRejectedValueOnce(new Error('delivery uncertain'));
    expect((await post(yes(q,id))).status).toBe(503);
    expect(paid).toHaveBeenCalledTimes(1);
  });
});

it('does not trust a misrouted paid adapter even when an operator allowance exists', async () => {
  (routeRequest as jest.Mock).mockResolvedValueOnce(decision('deepseek', 0, paid));
  const res = await post({ prompt: 'hi', tier_preference: 'tier0_first', consent_session: fresh() });
  expect(res.status).toBe(403);
  expect(paid).not.toHaveBeenCalled();
});

it('rechecks the hosted budget on approval, even after issuing the offer', async () => {
  const q = { prompt: 'hi', tier_preference: 'tier0_first', consent_session: fresh() };
  const {body} = await post(q);
  process.env.LLM_PAID_FALLBACK_DAILY_USD = '0';
  const response = await post({...q, paid_consent: {id: body.offer.id, approved: true}});
  expect(response.body.error).toBe('paid_allowance_unavailable');
  expect(paid).not.toHaveBeenCalled();
});
