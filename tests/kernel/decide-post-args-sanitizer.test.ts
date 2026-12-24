/**
 * POST /api/v1/kernel/decide through the REAL app: prose in `post_args` is not refused by the app-wide
 * SQL-keyword scan, and every other field of a decision still is. Modelled on pai-correction-mount.
 */
jest.mock('../../src/db', () => {
  const chain: any = {
    select: () => chain, eq: () => chain, ilike: () => chain, is: () => chain, order: () => chain, update: () => chain, insert: () => chain,
    limit: async () => ({ data: [], error: null }),
    maybeSingle: async () => ({ data: null, error: null }), single: async () => ({ data: null, error: null }),
  };
  return { db: { from: () => chain, rpc: async () => ({ data: null, error: null }) } };
});

import request from 'supertest';
import app from '../../src/index';

const prose = 'Read it first; then select what fits -- do not delete the draft.';
const send = (path: string, body: object) => request(app).post(path).send(body);

describe('the SQL-keyword scan and the text of a post', () => {
  it('post_args on /decide passes the scan and meets the real authMiddleware (401, not 400)', async () => {
    const r = await send('/api/v1/kernel/decide', { origin: 'Cli', post_args: { text: prose } });
    expect(r.status).toBe(401);
  });
  it('any other field on /decide is still scanned, and post_args is exempt nowhere else', async () => {
    for (const r of [await send('/api/v1/kernel/decide', { origin: prose }), await send('/api/v1/kernel/policy', { post_args: { text: prose } })]) {
      expect([r.status, r.body]).toEqual([400, { error: 'Validation failed' }]);
    }
  });
});
