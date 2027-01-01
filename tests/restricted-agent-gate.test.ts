/**
 * The engine's side of the restricted test agent: what its key can reach, whose name it can vote in, and
 * what it can spend. Every request here is one the agent's own process could send. All ids and keys are made up.
 */
import crypto from 'crypto';

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const KEYS: Record<string, string> = { 'me-key': ME, 'other-key': OTHER, 'ts_live_00ff': ME };
const hash = (k: string) => crypto.createHash('sha256').update(k).digest('hex');

const state = { keyLookupFails: false, budget: true as boolean | 'error', assigned: true as boolean | 'error' };
const reserve = jest.fn();
const updates: string[] = [];
jest.mock('../src/db', () => ({
  db: {
    rpc: (fn: string, args: unknown) => {
      reserve(fn, args);
      return Promise.resolve(state.budget === 'error' ? { data: null, error: { message: 'down' } } : { data: state.budget, error: null });
    },
    from: (table: string) => {
      let id = '';
      const row = () => {
        if (table === 'agent_api_keys') {
          if (state.keyLookupFails) return { data: null, error: { message: 'down' } };
          const agent = Object.entries(KEYS).find(([k]) => hash(k) === id)?.[1];
          return { data: agent ? { agent_id: agent, scopes: ['llm_complete'] } : null, error: null };
        }
        return { data: { id: id.replace(/^id\.eq\./, ''), agent_name: `trinity-${id.includes(ME) ? 'probe' : 'other'}` }, error: null };
      };
      const c: any = { select: () => c, eq: (_f: string, v: string) => { id = v; return c; }, or: (v: string) => { id = v; return c; }, is: () => c,
        update: () => c, insert: () => Promise.resolve({ error: null }), single: async () => row(), maybeSingle: async () => row(), then: (ok: any) => ok({ data: [], error: null }) };
      return c;
    },
  },
}));
jest.mock('../src/db/direct-pg', () => ({
  pgQuery: jest.fn(async (_s: string, p: unknown[], o?: { label?: string }) => {
    if (o?.label === 'restricted-vote-assignment') {
      if (state.assigned === 'error') throw new Error('down');
      return state.assigned && p[0] === 42 && p[1] === 'trinity-probe' ? [{ ok: 1 }] : [];
    }
    if (o?.label !== 'peer-verify-respond') return [];
    updates.push(JSON.stringify(p));
    return [{ id: 42, source_agent_id: OTHER, verifier_agent_id: ME, verification_status: 'verified', claim_text: 'c', certainty_at_claim: 0.9, threshold_used: 0.8 }];
  }),
  pgPing: jest.fn(),
}));
jest.mock('../src/services/peer-verify-score', () => ({ emitPeerVerifyScoreEvents: jest.fn(async () => ({ emitted: false })) }));
jest.mock('../src/engine/agent-log', () => ({ logAgentEvent: jest.fn(async () => undefined) }));

jest.mock('../src/providers/router', () => ({ __esModule: true, ...jest.requireActual('../src/providers/router'), routeRequest: jest.fn() }));
jest.mock('../src/billing/log-call', () => ({ logLlmCall: jest.fn() }));
jest.mock('../src/utils/tool-call-logger', () => ({ logToolCall: jest.fn() }));
jest.mock('../src/scoring/pipeline', () => ({ runScoreEvent: jest.fn(), NotFoundError: class extends Error {} }));
jest.mock('../src/services/email-otp', () => ({ gateEnabled: () => true, meterRun: jest.fn(() => ({ allowed: false, remaining: 0, verified: false, limit: 5 })) }));

import express from 'express';
import request from 'supertest';
import { pgQuery } from '../src/db/direct-pg';
import { validateAgentApiKey } from '../src/auth/api-keys';
import { restrictedAgentGate } from '../src/middleware/restricted-agent-gate';
import { llmRouter } from '../src/routes/route';
import { routeRequest } from '../src/providers/router';
import { runScoreEvent } from '../src/scoring/pipeline';
import { authMiddleware } from '../src/middleware/auth';
import peerVerificationRouter from '../src/routes/peer-verification';

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const PUB = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const SHARED = 'synthetic-shared-secret';
const CONFIG = JSON.stringify({ [ME]: { public_key: PUB, daily_calls: 10, daily_tokens: 5000 } });

function app() {
  const a = express();
  a.use(express.json());
  a.use(restrictedAgentGate);
  a.post('/api/v1/llm/complete', (req, res) => { res.json({ reached: true, body: req.body, restricted: Boolean((req as any).restrictedAgent) }); });
  a.use(authMiddleware);
  a.use('/api/v1/peer-verify', peerVerificationRouter);
  a.use((_req, res) => { res.json({ reached: true }); });
  return a;
}
const RESPONSE = '99999999-8888-4777-8666-555555555555';
const v2 = (agent: string, verdict = 'verified', queue = 42) => `v2:${queue}:${agent}:${RESPONSE}:${verdict}`;
const signed = (text: string) => crypto.sign(null, Buffer.from(text), privateKey).toString('hex');
const shared = (verdict = 'verified') => crypto.createHmac('sha256', SHARED).update(`42:${RESPONSE}:${verdict}`).digest('hex');
const vote = (key: string, agent: string, signature: string) => request(app()).post('/api/v1/peer-verify/respond').set('Authorization', `Bearer ${key}`)
  .send({ queue_id: 42, verifier_agent_id: agent, verifier_response_id: RESPONSE, verdict: 'verified', signature });
const ask = (body: object, key = 'me-key') => request(app()).post('/api/v1/llm/complete').set('Authorization', `Bearer ${key}`).send(body);

beforeEach(() => {
  Object.assign(state, { keyLookupFails: false, budget: true, assigned: true });
  reserve.mockClear(); updates.length = 0;
  process.env.RESTRICTED_AGENTS = CONFIG;
  process.env.PEER_VERIFY_HMAC_SECRET = SHARED;
  process.env.REPID_API_KEYS = 'env-key:pro';
  for (const m of ['error', 'warn', 'log'] as const) jest.spyOn(console, m).mockImplementation(() => undefined);
});
afterEach(() => { delete process.env.RESTRICTED_AGENTS; jest.restoreAllMocks(); });

describe('what its key can reach', () => {
  it.each([
    ['POST', `/api/v1/agents/${ME}/keys`], ['POST', `/api/v1/agents/${ME}/score-event`], ['POST', '/api/v1/score'],
    ['POST', '/api/v1/grants'], ['POST', '/api/v1/contracts'], ['GET', '/api/v1/ops/flags'], ['GET', '/api/v1/llm/complete'],
    ['POST', '/API/V1/score'], ['POST', '/api/v1/peer-verify/respond/'], ['POST', '/v1/chat/completions'],
  ])('%s %s is refused', async (method, path) => {
    const r = await (request(app()) as any)[method.toLowerCase()](path).set('Authorization', 'Bearer me-key').send({});
    expect(r.status).toBe(403);
    expect(r.body.reached).toBeUndefined();
  });
  it.each([
    ['in x-api-key', { 'x-api-key': 'me-key' }],
    ['behind another agent\'s key', { Authorization: 'Bearer other-key', 'x-api-key': 'me-key' }],
    ['with an odd bearer prefix', { Authorization: 'bearer   me-key' }],
    ['with no prefix', { Authorization: 'me-key' }],
    ['in x-agent-key, which the owner-binding route takes', { 'x-agent-key': 'me-key' }],
    ['in x-agent-key, behind another agent\'s key', { Authorization: 'Bearer other-key', 'x-agent-key': 'me-key' }],
  ])('its key is recognised %s', async (_n, headers) => {
    expect((await request(app()).post('/api/v1/score').set(headers).send({})).status).toBe(403);
  });
  // authMiddleware drops "Bearer " wherever it stands, so it reads the real key where the gate sees an unknown one.
  it.each(['ts_live_Bearer 00ff', 'ts_Bearer live_00ff', 'Bearer Bearer ts_live_00ff'])('its key, disguised as "%s", reaches nothing', async (Authorization) => {
    for (const path of ['/api/v1/score', '/api/v1/social/drafts', '/api/v1/peer-verify/respond']) {
      const res = await request(app()).post(path).set({ Authorization }).send({});
      expect([path, res.status, res.body.reached]).toEqual([path, 403, undefined]);
    }
  });
  it('any other code that looks its key up is told there is no such key', async () => {
    expect(await validateAgentApiKey('me-key')).toBeNull();
    expect((await validateAgentApiKey('other-key'))?.agent_id).toBe(OTHER);
    process.env.RESTRICTED_AGENTS = 'not json';
    expect(await validateAgentApiKey('other-key')).toBeNull();
    delete process.env.RESTRICTED_AGENTS;
    expect((await validateAgentApiKey('me-key'))?.agent_id).toBe(ME);
  });
  it('other callers are untouched', async () => {
    for (const key of ['other-key', 'env-key']) expect((await request(app()).get('/api/v1/anything').set('Authorization', `Bearer ${key}`)).body).toEqual({ reached: true });
  });
  it('with no agent enrolled, nothing is looked up or refused', async () => {
    delete process.env.RESTRICTED_AGENTS;
    state.keyLookupFails = true;
    expect((await ask({ prompt: 'hi' })).body.reached).toBe(true);
    expect(reserve).not.toHaveBeenCalled();
  });
  it.each(['not json', '[]', '{"x":{}}', JSON.stringify({ [ME]: { public_key: 'AAAA', daily_calls: 1, daily_tokens: 1 } }), JSON.stringify({ [ME]: { public_key: PUB, daily_calls: -1, daily_tokens: 1 } })])(
    'a broken setting (%s) refuses keyed requests instead of enrolling nobody', async (raw) => {
      process.env.RESTRICTED_AGENTS = raw;
      expect((await ask({ prompt: 'hi', max_tokens: 5 })).status).toBe(503);
    });
  it('a failed key lookup refuses the request', async () => {
    state.keyLookupFails = true;
    expect((await ask({ prompt: 'hi', max_tokens: 5 })).status).toBe(503);
  });
});

describe('whose name it can vote in', () => {
  it('its own, signed with its own key', async () => {
    expect((await vote('me-key', ME, signed(v2(ME)))).status).toBe(200);
    expect(updates).toHaveLength(1);
  });
  it.each<[string, string, string, () => string]>([
    ['another agent, with the shared secret', 'me-key', OTHER, () => shared()],
    ['another agent, with its own key', 'me-key', OTHER, () => signed(v2(OTHER))],
    ['itself, with the shared secret', 'me-key', ME, () => shared()],
    ['itself, with a signature for another verdict', 'me-key', ME, () => signed(v2(ME, 'disputed'))],
    ['itself, with a signature for another queue item', 'me-key', ME, () => signed(v2(ME, 'verified', 41))],
    ['another agent voting as it, with the shared secret', 'other-key', ME, () => shared()],
    ['a shared engine key voting as it, with the shared secret', 'env-key', ME, () => shared()],
  ])('refused: %s', async (_n, key, agent, sig) => {
    expect([401, 403]).toContain((await vote(key, agent, sig())).status);
    expect(updates).toHaveLength(0);
  });
  it('a broken setting refuses every vote, since it can no longer tell who is enrolled', async () => {
    process.env.RESTRICTED_AGENTS = 'not json';
    expect((await vote('env-key', OTHER, shared())).status).toBe(503);
    expect(updates).toHaveLength(0);
  });
  it.each<[string, boolean | 'error', number]>([['was not given', false, 403], ['cannot be looked up', 'error', 500]])(
    'a review it %s is refused, even under its own name and key', async (_n, assigned, status) => {
      state.assigned = assigned;
      expect((await vote('me-key', ME, signed(v2(ME)))).status).toBe(status);
      expect(updates).toHaveLength(0);
    });
  // Five failed queries in a row close the engine's shared database client to every caller for five minutes,
  // so a value Postgres would reject must not become a query. The agent can sign any text it likes.
  it.each<[string, object]>([
    ['a queue id that is not a number', { queue_id: 'x' }],
    ['a queue id too large for the column', { queue_id: '99999999999999999999' }],
    ['a queue id that is a list', { queue_id: [42] }],
    ['a response id that is not a uuid', { verifier_response_id: 'x' }],
    ['a provider holding a NUL byte', { provider: 'a\u0000' }],
  ])('refused before any query: %s', async (_n, change) => {
    const body = { queue_id: 42 as unknown, verifier_agent_id: ME, verifier_response_id: RESPONSE, verdict: 'verified', ...change };
    (pgQuery as jest.Mock).mockClear();
    const res = await request(app()).post('/api/v1/peer-verify/respond').set('Authorization', 'Bearer me-key')
      .send({ ...body, signature: signed(`v2:${body.queue_id}:${ME}:${body.verifier_response_id}:verified`) });
    expect(res.status).toBe(400);
    expect(pgQuery).not.toHaveBeenCalled();
  });
  it('agents that are not enrolled vote as before', async () => {
    state.assigned = false;
    expect((await vote('env-key', OTHER, shared())).status).toBe(200);
  });
});

describe('what it can spend', () => {
  it('reserves the call and its largest possible size before the model is reached', async () => {
    const r = await ask({ prompt: 'x'.repeat(100), max_tokens: 200 });
    expect(r.body).toMatchObject({ reached: true, restricted: true });
    expect(reserve).toHaveBeenCalledWith('reserve_restricted_model_call', { p_agent_id: ME, p_tokens: 300, p_max_calls: 10, p_max_tokens: 5000 });
  });
  it.each([['spent', false, 429], ['unreadable', 'error' as const, 503]])('a budget that is %s refuses the call', async (_n, budget, status) => {
    state.budget = budget;
    const r = await ask({ prompt: 'hi', max_tokens: 5 });
    expect(r.status).toBe(status);
    expect(r.body.reached).toBeUndefined();
  });
  it.each([
    ['no max_tokens', { prompt: 'hi' }], ['a negative max_tokens', { prompt: 'hi', max_tokens: -5 }], ['a text max_tokens', { prompt: 'hi', max_tokens: '5' }],
    ['no prompt', { max_tokens: 5 }], ['an approval for a paid model', { prompt: 'hi', max_tokens: 5, paid_consent: 'x' }],
    ['a paid provider', { prompt: 'hi', max_tokens: 5, paid_provider: 'openai' }], ['its own provider key', { prompt: 'hi', max_tokens: 5, user_paid_keys: { openai: 'k' } }],
    ['a pinned model', { prompt: 'hi', max_tokens: 5, model: 'm' }], ['another agent\'s id', { prompt: 'hi', max_tokens: 5, agent_id: OTHER }],
    ['its own id, which would make the call move its score', { prompt: 'hi', max_tokens: 5, agent_id: ME }],
  ])('refused, and not charged: %s', async (_n, body) => {
    expect((await ask(body)).status).toBe(400);
    expect(reserve).not.toHaveBeenCalled();
  });
  it('one charge buys one provider call: a failure is not retried on another provider', async () => {
    process.env.GROQ_API_KEY = 'synthetic';
    const complete = jest.fn(async () => { throw new Error('timeout'); });
    (routeRequest as jest.Mock).mockResolvedValue({
      adapter: { name: 'groq', tier: 0, complete },
      decision: { chosen_provider: 'groq', chosen_tier: '0a', reason: 'priority_healthy', tried: [] }, staticProvider: 'groq', staticTier: '0a', anfisProvider: 'groq', anfisTier: '0a', anfisConfidence: 0.5,
    });
    const a = express().use(express.json()).use(restrictedAgentGate).use('/api', llmRouter);
    const r = await request(a).post('/api/v1/llm/complete').set('Authorization', 'Bearer me-key').send({ prompt: 'hi', max_tokens: 5 });
    expect(r.status).toBe(503);
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledTimes(1);
  });
  it('through the real route: free models only, its own budget instead of the public trial, and no score', async () => {
    process.env.GROQ_API_KEY = 'synthetic';
    (routeRequest as jest.Mock).mockResolvedValue({
      adapter: { name: 'groq', tier: 0, complete: async () => ({ answer: 'ok', provider: 'groq', model: 'm', tokensIn: 1, tokensOut: 1, latencyMs: 1 }) },
      decision: { chosen_provider: 'groq', chosen_tier: '0a', reason: 'priority_healthy', tried: [] }, staticProvider: 'groq', staticTier: '0a', anfisProvider: 'groq', anfisTier: '0a', anfisConfidence: 0.5,
    });
    const a = express().use(express.json()).use(restrictedAgentGate).use('/api', llmRouter);
    const send = (body: object) => request(a).post('/api/v1/llm/complete').set('Authorization', 'Bearer me-key').send(body);
    const r = await send({ prompt: 'hi', max_tokens: 5, tier_preference: 'tier1_only' });
    expect([r.status, r.body.answer]).toEqual([200, 'ok']);
    expect((routeRequest as jest.Mock).mock.calls[0][0].tier_preference).toBe('tier0_only');
    expect(runScoreEvent).not.toHaveBeenCalled();
  });
});
