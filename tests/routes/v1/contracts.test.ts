import request from 'supertest';
import app from '../../../src/index';
import { db } from '../../../src/db';

// [F1] Escrow now asks who answers for the buyer and the provider (services/accountable-root.ts).
// This suite tests other rules, so both parties have one here; tests/escrow-accountable-root.test.ts
// covers the refusal itself.
jest.mock('../../../src/services/accountable-root', () => ({
  ...jest.requireActual('../../../src/services/accountable-root'),
  resolveAccountableRoot: jest.fn(async (ref: string) => ({
    ok: true,
    root: { kind: 'custodian', agentId: ref, subjectId: ref, wallet: '0x00000000000000000000000000000000000000c1', assurance: 'operator-assigned', via: 'own-custodian', grantPath: [] },
  })),
}));


jest.mock('../../../src/db', () => ({
  db: {
    from: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    insert: jest.fn().mockReturnThis(),
    update: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    single: jest.fn().mockResolvedValue({ data: { id: 'contract-id' }, error: null }),
    maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'test-id', active: true, provider_agent_id: 'provider-123', min_repid_to_purchase: 100, current_repid: 200 }, error: null }),
    range: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(),
    gte: jest.fn().mockReturnThis(),
    lte: jest.fn().mockResolvedValue({ data: [], error: null }),
    rpc: jest.fn().mockResolvedValue({ data: null, error: null }),
    upsert: jest.fn().mockResolvedValue({ data: null, error: null }),
  }
}));

// Mock authentication.
//
// CHANGED 2026-08-04: this mock used to set `apiKey` ONLY, which is precisely the
// shared-`REPID_API_KEYS`-key shape — authenticated, but with no bound agent
// identity. Every escrow test below therefore asserted that an unidentified caller
// could escrow someone else's contract, i.e. the suite encoded the authorization
// hole as expected behavior. `/escrow` now refuses that caller, so the mock supplies
// a bound identity and the contract rows name it as the buyer.
//
// The refusal itself is NOT tested here — it is tested against a deliberately
// unbound caller in tests/contracts-party-routes.test.ts, so that this suite keeps
// testing escrow's payment logic and that one keeps testing who may reach it.
jest.mock('../../../src/middleware/auth', () => ({
  authMiddleware: (req: any, res: any, next: any) => {
    req.apiKey = { key: 'test-key', tier: 'premium' };
    req.agent_id = 'buyer-123';
    next();
  }
}));

describe('Contracts Routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('creates a contract', async () => {
    jest.spyOn(db, 'from').mockReturnValue({
      select: jest.fn().mockReturnThis(),
      insert: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'test-service', active: true, min_repid_to_purchase: 100, base_price_usdc_raw: 10000 }, error: null }),
      single: jest.fn().mockResolvedValue({ data: { id: 'contract-id' }, error: null }),
      gte: jest.fn().mockReturnThis(),
      lte: jest.fn().mockResolvedValue({ data: [], error: null }),
      upsert: jest.fn().mockResolvedValue({ data: null, error: null })
    } as any);

    const res = await request(app).post('/api/v1/contracts').send({
      service_id: 'test-service',
      buyer_agent_id: 'buyer-123',
      payload: { request: 'test' }
    });
    if (res.status !== 201) console.log('CREATE CONTRACT ERROR:', res.text);
    expect(res.status).toBe(201);
  });

  describe('escrow with enforcement OFF', () => {
    beforeAll(() => {
      process.env.X402_ENFORCEMENT_ENABLED = 'false';
    });

    it('escrows a contract without payment (legacy behavior)', async () => {
      jest.spyOn(db, 'from').mockReturnValue({
        select: jest.fn().mockReturnThis(),
        update: jest.fn().mockReturnThis(),
        eq: jest.fn().mockReturnThis(),
        // buyer_agent_id matches the bound caller in the auth mock — without it
        // the party guard refuses before the legacy branch is ever reached.
        maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'test-id', status: 'pending', buyer_agent_id: 'buyer-123', provider_agent_id: 'provider-123' }, error: null }),
        single: jest.fn().mockResolvedValue({ data: { id: 'test-id', status: 'escrowed' }, error: null }),
        gte: jest.fn().mockReturnThis(),
        lte: jest.fn().mockResolvedValue({ data: [], error: null }),
        upsert: jest.fn().mockResolvedValue({ data: null, error: null })
      } as any);

      const res = await request(app).post('/api/v1/contracts/test-id/escrow');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('escrowed');
    });
  });

  describe('escrow with enforcement ON', () => {
    beforeAll(() => {
      process.env.X402_ENFORCEMENT_ENABLED = 'true';
    });

    afterAll(() => {
      process.env.X402_ENFORCEMENT_ENABLED = 'false';
    });

    const mockDbForEscrow = (opts: { contractStatus: string; existingSettlement: any; insertMock?: any }) => {
      jest.spyOn(db, 'from').mockImplementation((table: string) => {
        if (table === 'service_contracts') {
          return {
            select: jest.fn().mockReturnThis(),
            update: jest.fn().mockReturnThis(),
            eq: jest.fn().mockReturnThis(),
            maybeSingle: jest.fn().mockResolvedValue({
              data: {
                id: 'test-id',
                status: opts.contractStatus,
                agreed_price_usdc_raw: 10000,
                // buyer_agent_id added 2026-08-04: the party guard reads it, and
                // the bound caller in the auth mock is the buyer.
                buyer_agent_id: 'buyer-123',
                provider_agent_id: 'provider-123',
                // E-4: escrow fails closed on an unset/invalid payee, so this must
                // be a real, non-zero EVM address (was the non-address '0xProviderWallet').
                wallet_address: '0x2222222222222222222222222222222222222222'
              },
              error: null
            }),
            single: jest.fn().mockResolvedValue({
              data: {
                id: 'test-id',
                status: 'escrowed',
                x402_payment_id: 'settlement-uuid'
              },
              error: null
            })
          } as any;
        } else if (table === 'repid_agents') {
          return {
            select: jest.fn().mockReturnThis(),
            eq: jest.fn().mockReturnThis(),
            maybeSingle: jest.fn().mockResolvedValue({ data: { wallet_address: '0x2222222222222222222222222222222222222222' }, error: null }),
          } as any;
        } else if (table === 'x402_settlements') {
          return {
            select: jest.fn().mockReturnThis(),
            eq: jest.fn().mockReturnThis(),
            maybeSingle: jest.fn().mockResolvedValue({ data: opts.existingSettlement, error: null }),
            insert: opts.insertMock || jest.fn().mockReturnThis(),
            single: jest.fn().mockResolvedValue({ data: { id: 'settlement-uuid' }, error: null }),
            gte: jest.fn().mockReturnThis(),
            lte: jest.fn().mockResolvedValue({ data: [], error: null })
          } as any;
        }
        return {
          select: jest.fn().mockReturnThis(),
          eq: jest.fn().mockReturnThis(),
          maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
          upsert: jest.fn().mockResolvedValue({ data: null, error: null })
        } as any;
      });
    };

    it('returns 402 payment required if X-PAYMENT header is missing', async () => {
      mockDbForEscrow({ contractStatus: 'pending', existingSettlement: null });

      const res = await request(app).post('/api/v1/contracts/test-id/escrow');
      expect(res.status).toBe(402);
      expect(res.body.error).toBe('Payment required');
      expect(res.body.accepts).toBeDefined();
    });

    it('returns 409 conflict if contract is already escrowed', async () => {
      mockDbForEscrow({ contractStatus: 'escrowed', existingSettlement: null });

      const res = await request(app).post('/api/v1/contracts/test-id/escrow');
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('wrong_status');
    });

    it('accepts valid X-PAYMENT and transitions contract to escrowed', async () => {
      const mockInsert = jest.fn().mockReturnThis();
      mockDbForEscrow({
        contractStatus: 'pending',
        existingSettlement: null,
        insertMock: mockInsert
      });

      const res = await request(app)
        .post('/api/v1/contracts/test-id/escrow')
        .set('X-PAYMENT', Buffer.from(JSON.stringify({ txHash: '0xMockTxHash' })).toString('base64'));

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('escrowed');
      expect(res.body.x402_payment_id).toBe('settlement-uuid');
      expect(mockInsert).toHaveBeenCalledWith(expect.objectContaining({
        tip_id: 'contract_test-id',
        amount: 10000,
        asset: 'USDC',
        idempotency_key: 'test-id'
      }));
    });

    // The trust gate beside the payment (PAYMENT_GATE_MODE). The real gate is asked; only the database is a mock.
    describe('the trust gate, watching', () => {
      const pay = async () => {
        const insertMock = jest.fn().mockReturnThis();
        mockDbForEscrow({ contractStatus: 'pending', existingSettlement: null, insertMock });
        const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
        const res = await request(app)
          .post('/api/v1/contracts/test-id/escrow')
          .set('X-PAYMENT', Buffer.from(JSON.stringify({ txHash: '0xMockTxHash' })).toString('base64'));
        const lines = () => log.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith('[payment-gate:shadow]'));
        for (let i = 0; i < 100 && lines().length === 0 && process.env.PAYMENT_GATE_MODE; i++) await new Promise((r) => setTimeout(r, 20));
        const seen = lines();
        log.mockRestore();
        // The clock aside, what the buyer gets and what is written must not depend on the mode.
        const settlement = { ...insertMock.mock.calls[0]?.[0], delivered_at: 'clock' };
        return { status: res.status, body: res.body, settlement, seen };
      };
      afterEach(() => {
        delete process.env.PAYMENT_GATE_MODE;
      });

      it('off, the gate is not asked', async () => {
        const off = await pay();
        expect(off.status).toBe(200);
        expect(off.seen).toEqual([]);
      });

      it('on, a refusal is written down and the payment is exactly the same as with it off', async () => {
        const off = await pay();
        process.env.PAYMENT_GATE_MODE = 'shadow';
        const on = await pay();
        expect(on.seen).toHaveLength(1);
        expect(on.seen[0]).toContain('"would":"refuse"'); // no owner has signed a policy in this test
        expect({ ...on, seen: [] }).toEqual(off);
      });
    });
  });
});
