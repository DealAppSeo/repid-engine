/** /confirm: GET only shows a page (scanners open links); POST confirms once, and only then is anyone welcomed. */
type Row = { email: string; source: string; ref_code: string | null; confirmed: boolean; unsubscribed_at: string | null };
let row: Row;
let gateway: unknown[] = [];
const updates: unknown[] = [];
jest.mock('../src/db', () => ({
  db: {
    from: (table: string) => {
      if (table === 'trustshell_v15_waitlist') return { select: () => ({ order: () => ({ limit: async () => ({ data: gateway }) }) }) };
      return {
        update: (patch: any) => {
          // The fake applies the filters the route asks for, so dropping one makes a test fail.
          let hit = true;
          const q: any = {
            eq: () => q,
            not: (col: string, _op: string, v: unknown) => { if ((row as any)[col] === v) hit = false; return q; },
            is: (col: string, v: unknown) => { if ((row as any)[col] !== v) hit = false; return q; },
            select: () => q,
            maybeSingle: async () => { if (!hit) return { data: null, error: null }; updates.push(patch); Object.assign(row, patch); return { data: { ...row }, error: null }; },
          };
          return q;
        },
      };
    },
  },
}));
const sendWelcome = jest.fn(async (..._a: unknown[]) => 'sent');
jest.mock('../src/services/pro-lead-mail', () => ({
  ...jest.requireActual('../src/services/pro-lead-mail'),
  sendWelcome: (...a: unknown[]) => sendWelcome(...a),
}));

import express from 'express';
import request from 'supertest';
import router from '../src/routes/subscribe';

const app = express().use('/api/v1', router);
const ID = ['3f1c2b4a', '9d8e', '4f7a', 'b6c5', '1a2b3c4d5e6f'].join('-');
const URL_ = `/api/v1/confirm?token=${ID}`;

beforeEach(() => {
  row = { email: 'ab@gmail.com', source: 'trustshell', ref_code: 'trustshell.dev/gateway', confirmed: false, unsubscribed_at: null };
  gateway = []; updates.length = 0; sendWelcome.mockClear();
});

test('GET shows the button and the box, and changes nothing', async () => {
  const r = await request(app).get(URL_);
  expect(r.status).toBe(200);
  expect(r.text).toContain('Is this you?');
  expect(r.text).toContain('name="wants"');
  expect(updates).toEqual([]);
  expect(sendWelcome).not.toHaveBeenCalled();
});

test('a bad token is 400 and never echoed', async () => {
  for (const r of [await request(app).get('/api/v1/confirm?token=<script>'), await request(app).post('/api/v1/confirm?token=<script>')]) {
    expect(r.status).toBe(400);
    expect(r.text).not.toContain('<script>');
  }
  expect(sendWelcome).not.toHaveBeenCalled();
});

test('pressing the button confirms, passes on what they want and their gateway note, and a second press does nothing', async () => {
  gateway = [{ email: 'other@x.co', metadata: { note: 'not mine' } }, { email: 'A.B@gmail.com', metadata: { note: 'show me proof' } }];
  const first = await request(app).post(URL_).type('form').send({ wants: 'help with bills' });
  expect(first.text).toContain('Welcome!');
  expect(updates).toEqual([{ confirmed: true }]);
  expect(sendWelcome).toHaveBeenCalledWith('ab@gmail.com', ID, { source: 'trustshell', ref: 'trustshell.dev/gateway', wants: 'help with bills', note: 'show me proof' });
  const again = await request(app).post(URL_).type('form').send({ wants: 'x' });
  expect(again.text).toContain('Nothing more to do');
  expect(sendWelcome).toHaveBeenCalledTimes(1);
});

test('someone who took their address off the list is not welcomed', async () => {
  row.unsubscribed_at = '2026-12-28T00:00:00Z';
  await request(app).post(URL_).type('form').send({});
  expect(updates).toEqual([]);
  expect(sendWelcome).not.toHaveBeenCalled();
});
