/** Unsubscribe: GET only shows a page (mail scanners prefetch links); POST does the update. */
const update = jest.fn();
jest.mock('../src/db', () => ({
  db: {
    from: () => ({
      update: (row: unknown) => {
        update(row);
        return { eq: () => ({ select: () => ({ maybeSingle: async () => ({ data: { id: 1 }, error: null }) }) }) };
      },
    }),
  },
}));
jest.mock('../src/services/pro-lead-mail', () => ({ sendWelcome: jest.fn() }));

import express from 'express';
import request from 'supertest';
import router, { unsubscribePage } from '../src/routes/subscribe';

const app = express().use('/api/v1', router);
const ID = ['3f1c2b4a', '9d8e', '4f7a', 'b6c5', '1a2b3c4d5e6f'].join('-');

beforeEach(() => update.mockClear());

test('GET shows a confirm form and changes nothing', async () => {
  const r = await request(app).get(`/api/v1/unsubscribe?token=${ID}`);
  expect(r.status).toBe(200);
  expect(r.text).toContain('<form method="post"');
  expect(update).not.toHaveBeenCalled();
});

test('GET with a bad token is 400 and changes nothing', async () => {
  const r = await request(app).get('/api/v1/unsubscribe?token=<script>');
  expect(r.status).toBe(400);
  expect(r.text).not.toContain('<script>');
  expect(update).not.toHaveBeenCalled();
});

test('POST unsubscribes (HTML for people, JSON for clients)', async () => {
  const page = await request(app).post(`/api/v1/unsubscribe?token=${ID}`);
  expect(page.status).toBe(200);
  expect(page.text).toContain("unsubscribed");
  const json = await request(app).post(`/api/v1/unsubscribe?token=${ID}`).set('Accept', 'application/json');
  expect(json.body).toEqual({ ok: true, unsubscribed: true });
  expect(update).toHaveBeenCalledTimes(2);
});

test('page without a token has no form', () => {
  expect(unsubscribePage('t', 'b')).not.toContain('<form');
});
