import request from 'supertest';
import app from '../../src/index';

// [F1] Escrow now asks who answers for the buyer and the provider (services/accountable-root.ts).
// This suite tests the payment flow, so both parties have one here, as the house agents do in
// production (the operator's custodian); tests/escrow-accountable-root.test.ts covers the refusal.
jest.mock('../../src/services/accountable-root', () => ({
  ...jest.requireActual('../../src/services/accountable-root'),
  resolveAccountableRoot: jest.fn(async (ref: string) => ({
    ok: true,
    root: { kind: 'custodian', agentId: ref, subjectId: ref, wallet: '0x00000000000000000000000000000000000000c1', assurance: 'operator-assigned', via: 'own-custodian', grantPath: [] },
  })),
}));

jest.mock('../../src/db', () => {
  let currentStatus = 'pending';
  const mockSelect = jest.fn().mockReturnThis();
  const mockEq = jest.fn().mockReturnThis();

  return {
    db: {
      from: jest.fn().mockReturnThis(),
      select: mockSelect,
      insert: jest.fn().mockReturnThis(),
      update: jest.fn().mockImplementation((args) => {
        if (args && args.status) {
          currentStatus = args.status;
        }
        const chain = {
          eq: () => chain,
          select: () => chain,
          single: () => Promise.resolve({ data: { id: 'test-id', status: currentStatus }, error: null })
        };
        return chain;
      }),
      eq: mockEq,
      neq: jest.fn().mockReturnThis(),
      gte: jest.fn().mockReturnThis(),
      gt: jest.fn().mockReturnThis(),
      lte: jest.fn().mockReturnThis(),
      lt: jest.fn().mockReturnThis(),
      not: jest.fn().mockReturnThis(),
      is: jest.fn().mockReturnThis(),
      ilike: jest.fn().mockReturnThis(),
      in: jest.fn().mockReturnThis(),
      match: jest.fn().mockReturnThis(),
      delete: jest.fn().mockReturnThis(),
      single: jest.fn().mockResolvedValue({ data: { id: 'contract-id' }, error: null }),
      maybeSingle: jest.fn().mockImplementation(() => {
        return Promise.resolve({
          data: {
            id: 'test-id',
            status: currentStatus,
            active: true,
            provider_agent_id: 'provider-123',
            buyer_agent_id: 'buyer-456',
            min_repid_to_purchase: 100,
            current_repid: 200
          },
          error: null
        });
      }),
      range: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      order: jest.fn().mockReturnThis(),
      rpc: jest.fn().mockResolvedValue({ data: null, error: null }),
      upsert: jest.fn().mockReturnThis(),
    }
  };
});

// Mock authentication
jest.mock('../../src/middleware/auth', () => ({
  authMiddleware: (req: any, res: any, next: any) => {
    req.apiKey = { key: 'test-key', tier: 'premium' };
    // /fulfill and /satisfy now require a caller BOUND to a party on the
    // contract — that closed a bypass where a provider could fulfil its own
    // contract with a self-declared PASS and then release its own payment.
    // This lifecycle test drives BOTH endpoints, so it needs an identity:
    // the provider delivers, the buyer accepts. Real authMiddleware attaches
    // this from a DB-issued agent key; here the test states which party is
    // acting via `x-test-party`, defaulting to the provider.
    const party = req.headers['x-test-party'];
    req.agent_id = party === 'buyer' ? 'buyer-456' : 'provider-123';
    next();
  }
}));

jest.mock('../../src/services/validation-repid-delta', () => ({
  applyServiceFulfilledDeltas: jest.fn(),
  applyServiceSatisfiedDeltas: jest.fn()
}));

describe('Integration: Two Agent Contract', () => {
  it('runs full contract lifecycle', async () => {
    let res = await request(app).post('/api/v1/contracts').send({
      service_id: 'test-service',
      buyer_agent_id: 'buyer-123',
      payload: { request: 'test' }
    });
    expect(res.status).toBe(201);
    
    res = await request(app).post('/api/v1/contracts/test-id/escrow');
    expect(res.status).toBe(200);

    res = await request(app).post('/api/v1/contracts/test-id/fulfill').send({ result: { success: true }});
    if (res.status !== 200) console.error('FULFILL ERROR:', res.text || res.body);
    expect(res.status).toBe(200);

    // Rating is the buyer's call in every payment setting. Until 2026-12-01 this step ran as the
    // provider (the default party above) and passed.
    res = await request(app).post('/api/v1/contracts/test-id/satisfy').send({ satisfaction_score: 0.9 });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('self_satisfaction_forbidden');

    res = await request(app).post('/api/v1/contracts/test-id/satisfy').set('x-test-party', 'buyer').send({ satisfaction_score: 0.9 });
    expect(res.status).toBe(200);
  });
});
