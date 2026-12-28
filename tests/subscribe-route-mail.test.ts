/** POST /subscribe stores one row per Gmail inbox and hands the trusted caller address to the mail caps. */
const lookups: string[] = [];
const inserts: Record<string, unknown>[] = [];
jest.mock('../src/db', () => ({
  db: {
    from: () => ({
      select: () => ({ eq: (_col: string, v: string) => { lookups.push(v); return { maybeSingle: async () => ({ data: null }) }; } }),
      insert: (row: Record<string, unknown>) => {
        inserts.push(row);
        return { select: () => ({ maybeSingle: async () => ({ data: { id: 7, confirmation_token: 'tok' }, error: null }) }) };
      },
    }),
  },
}));
const sendConfirmRequest = jest.fn(async () => 'not_sent');
jest.mock('../src/services/pro-lead-mail', () => ({
  ...jest.requireActual('../src/services/pro-lead-mail'),
  sendConfirmRequest: (...args: unknown[]) => (sendConfirmRequest as any)(...args),
}));

import express from 'express';
import request from 'supertest';
import router from '../src/routes/subscribe';

const app = express().use(express.json()).use('/api/v1', router);

test('a Gmail dot or +tag variant is looked up, stored and mailed as one address, with the edge-set caller IP', async () => {
  const r = await request(app).post('/api/v1/subscribe').set('X-Real-IP', '203.0.113.7').send({ email: 'A.B+news@Gmail.com', source: 'trustshell' });
  expect(r.status).toBe(201);
  expect(lookups).toEqual(['ab@gmail.com']);
  expect(inserts[0]).toMatchObject({ email: 'ab@gmail.com', source: 'trustshell' });
  expect(sendConfirmRequest).toHaveBeenCalledWith('ab@gmail.com', 'tok', { ip: '203.0.113.7' });
});

test('a scattered-dot Gmail signup is saved but gets no mail', async () => {
  sendConfirmRequest.mockClear();
  const r = await request(app).post('/api/v1/subscribe').send({ email: 'a.b.c.d.e@gmail.com', source: 'trustshell' });
  expect(r.status).toBe(201);
  expect(inserts.at(-1)).toMatchObject({ email: 'abcde@gmail.com' });
  expect(sendConfirmRequest).not.toHaveBeenCalled();
});
