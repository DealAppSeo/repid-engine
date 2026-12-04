/**
 * POST /api/v1/pai/corrections through the REAL app (src/index.ts): where it is mounted, what it
 * answers with the switch off, and that prose with ';' and '--' is not refused by the app-wide
 * SQL-keyword sanitizer. The receipt itself is covered in tests/pai-correction-receipt.test.ts.
 */
jest.mock('../src/db', () => {
  const chain: any = {
    select: () => chain, eq: () => chain, ilike: () => chain, is: () => chain, order: () => chain, update: () => chain, insert: () => chain,
    limit: async () => ({ data: [], error: null }),
    maybeSingle: async () => ({ data: null, error: null }), single: async () => ({ data: null, error: null }),
  };
  return { db: { from: () => chain, rpc: async () => ({ data: null, error: null }) } };
});

import request from 'supertest';
import app from '../src/index';

const prose = { original: 'Send it by March 14; do not delete the draft -- select carefully.', revised: 'Send it by March 14 (unconfirmed); keep the draft.', context: 'No day was given.', lesson: 'flag-unconfirmed-dates' };

describe('PAI corrections, mounted in the app', () => {
  afterEach(() => { delete process.env['PAI_CORRECTION_RECEIPTS']; });

  it('switch off: 503 disabled, with or without a key', async () => {
    expect((await request(app).post('/api/v1/pai/corrections').send(prose)).body).toEqual({ error: 'disabled' });
    const keyed = await request(app).post('/api/v1/pai/corrections').set('authorization', 'Bearer not-a-real-key').send(prose);
    expect([keyed.status, keyed.body]).toEqual([503, { error: 'disabled' }]);
  });

  it('switch on: prose passes the sanitizer, and no key is a 401 from the real authMiddleware', async () => {
    process.env['PAI_CORRECTION_RECEIPTS'] = 'true';
    const none = await request(app).post('/api/v1/pai/corrections').send(prose);
    expect(none.status).toBe(401);
    expect(none.body.error).not.toBe('Validation failed');
    const wrong = await request(app).post('/api/v1/pai/corrections').set('authorization', 'Bearer not-a-real-key').send(prose);
    expect(wrong.status).toBe(403);
  });

  it('verify is keyless and answers a body that is not a receipt', async () => {
    const r = await request(app).post('/api/v1/pai/receipts/verify').send({ receipt: { schema: 'x' }, signature: '0x00' });
    expect([r.status, r.body]).toEqual([200, { valid: false, reason: 'malformed' }]);
  });
});
