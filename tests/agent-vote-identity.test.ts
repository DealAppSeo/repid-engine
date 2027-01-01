/**
 * Each agent votes with its own key (AGENT_VOTE_KEYS).
 *
 * Before this, every agent signed with one shared secret and the signed text did not name the voter, so any
 * holder could vote as any other agent. All keys and ids here are generated or made up in this file.
 */
import crypto from 'crypto';
import express from 'express';
import request from 'supertest';

const MEL = 'aaaaaaaa-bbbb-4ccc-8ddd-000000000001';
const APM = 'aaaaaaaa-bbbb-4ccc-8ddd-000000000002';
const AGENTS: Record<string, string> = { 'agent-mel': MEL, 'agent-apm': APM };
const SHARED = 'fixture-shared-secret';
const RESPONSE = '99999999-8888-4777-8666-555555555555';

const mockPg = jest.fn(async (_sql: string, _params: unknown[], opts?: any) =>
  opts?.label === 'peer-verify-respond'
    ? [{ id: 42, source_agent_id: '11111111-2222-4333-8444-555555555555', verification_status: 'verified', claim_text: 'x', certainty_at_claim: 50, threshold_used: 70 }]
    : []);
jest.mock('../src/db/direct-pg', () => ({ pgQuery: (...a: any[]) => (mockPg as any)(...a), pgPing: jest.fn(async () => true) }));
jest.mock('../src/services/peer-verify-score', () => ({ emitPeerVerifyScoreEvents: jest.fn(async () => ({ emitted: false })) }));
jest.mock('../src/db', () => ({
  db: {
    from: (table: string) => {
      if (table === 'repid_agents') {
        return { select: () => ({ or: (clause: string) => ({ single: async () => {
          const value = clause.split('.eq.')[1]!;
          const hit = Object.entries(AGENTS).find(([n, id]) => n === value || id === value.toLowerCase());
          return hit ? { data: { agent_name: hit[0], id: hit[1] }, error: null } : { data: null, error: { code: 'PGRST116' } };
        } }) }) };
      }
      const chain: any = { select: () => chain, eq: () => chain, in: () => chain, update: () => ({ eq: async () => ({ error: null }) }), then: (r: any) => r({ data: [], error: null }) };
      return chain;
    },
    rpc: async () => ({ data: null, error: null }),
  },
}));

import router from '../src/routes/peer-verification';
import { agentVoteKeys, voteText } from '../src/config/agent-vote-keys';

const keys = { mel: crypto.generateKeyPairSync('ed25519'), apm: crypto.generateKeyPairSync('ed25519') };
const spki = (k: crypto.KeyObject) => k.export({ format: 'der', type: 'spki' }).toString('base64');
const registry = (over: Record<string, string> = {}) => JSON.stringify({ [MEL]: spki(keys.mel.publicKey), ...over });

const own = (key: crypto.KeyObject, verifierId: string, verdict = 'verified', queueId = 42) =>
  crypto.sign(null, Buffer.from(voteText({ queueId, verifierId, responseId: RESPONSE, verdict })), key).toString('hex');
const shared = (verdict = 'verified') => crypto.createHmac('sha256', SHARED).update(`42:${RESPONSE}:${verdict}`).digest('hex');

function vote(body: Record<string, unknown>, boundTo?: string) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { if (boundTo) (req as any).agent_id = boundTo; next(); });
  app.use('/r', router);
  return request(app).post('/r/respond').send({ queue_id: 42, verifier_response_id: RESPONSE, verdict: 'verified', ...body });
}
const recorded = () => mockPg.mock.calls.length > 0;

const ENV = { ...process.env };
beforeEach(() => {
  mockPg.mockClear();
  process.env.PEER_VERIFY_HMAC_SECRET = SHARED;
  process.env.AGENT_VOTE_KEYS = registry();
  delete process.env.PEER_VERIFY_PANEL_ENABLED;
});
afterAll(() => { process.env = ENV; });

describe('an agent with its own key', () => {
  test('votes as itself', async () => {
    const res = await vote({ verifier_agent_id: 'agent-mel', signature: own(keys.mel.privateKey, MEL) });
    expect(res.status).toBe(200);
  });

  test('cannot be impersonated with the shared secret', async () => {
    const res = await vote({ verifier_agent_id: 'agent-mel', signature: shared() });
    expect(res.status).toBe(401);
    expect(recorded()).toBe(false);
  });

  test('cannot be impersonated by another agent signing with its own key, named by name or by id', async () => {
    process.env.AGENT_VOTE_KEYS = registry({ [APM]: spki(keys.apm.publicKey) });
    for (const name of ['agent-mel', MEL, MEL.toUpperCase()]) {
      for (const claimed of [MEL, APM]) {
        const res = await vote({ verifier_agent_id: name, signature: own(keys.apm.privateKey, claimed) });
        expect(res.status).toBe(401);
      }
    }
    expect(recorded()).toBe(false);
  });

  test('a signed vote cannot be changed or moved to another review', async () => {
    const signature = own(keys.mel.privateKey, MEL);
    expect((await vote({ verifier_agent_id: 'agent-mel', signature, verdict: 'disputed' })).status).toBe(401);
    expect((await vote({ verifier_agent_id: 'agent-mel', signature, queue_id: 43 })).status).toBe(401);
    expect(recorded()).toBe(false);
  });

  test('still works after the shared secret is removed', async () => {
    delete process.env.PEER_VERIFY_HMAC_SECRET;
    expect((await vote({ verifier_agent_id: 'agent-mel', signature: own(keys.mel.privateKey, MEL) })).status).toBe(200);
    expect((await vote({ verifier_agent_id: 'agent-apm', signature: shared() })).status).toBe(503);
  });
});

describe('moving over one agent at a time', () => {
  test('an agent not on the list keeps using the shared secret', async () => {
    expect((await vote({ verifier_agent_id: 'agent-apm', signature: shared() })).status).toBe(200);
  });

  test('with no list at all nothing changes', async () => {
    delete process.env.AGENT_VOTE_KEYS;
    expect((await vote({ verifier_agent_id: 'agent-mel', signature: shared() })).status).toBe(200);
  });
});

describe('an API key bound to one agent', () => {
  test('cannot send a vote for another agent, even a correctly signed one', async () => {
    const res = await vote({ verifier_agent_id: 'agent-mel', signature: own(keys.mel.privateKey, MEL) }, APM);
    expect(res.status).toBe(403);
    expect(recorded()).toBe(false);
  });

  test('can send its own vote', async () => {
    expect((await vote({ verifier_agent_id: 'agent-mel', signature: own(keys.mel.privateKey, MEL) }, MEL.toUpperCase())).status).toBe(200);
  });
});

describe('the list itself', () => {
  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey;
  test.each([
    ['not JSON', '{oops'],
    ['an array', '[]'],
    ['a name instead of an id', JSON.stringify({ 'agent-mel': spki(keys.mel.publicKey) })],
    ['an uppercase id', JSON.stringify({ [MEL.toUpperCase()]: spki(keys.mel.publicKey) })],
    ['a value that is not a key', JSON.stringify({ [MEL]: 'AAAA' })],
    ['a key of another type', JSON.stringify({ [MEL]: spki(rsa) })],
    ['one key given to two agents', JSON.stringify({ [MEL]: spki(keys.mel.publicKey), [APM]: spki(keys.mel.publicKey) })],
  ])('%s refuses every vote instead of falling back to the shared secret', async (_name, raw) => {
    expect(() => agentVoteKeys(raw)).toThrow();
    process.env.AGENT_VOTE_KEYS = raw;
    expect((await vote({ verifier_agent_id: 'agent-apm', signature: shared() })).status).toBe(503);
    expect(recorded()).toBe(false);
  });

  test('an error never repeats the configured value', () => {
    expect(() => agentVoteKeys('{"secret-looking-value')).toThrow(/AGENT_VOTE_KEYS/);
    try { agentVoteKeys('{"secret-looking-value'); } catch (e) { expect((e as Error).message).not.toContain('secret-looking'); }
  });
});
