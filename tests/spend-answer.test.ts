/**
 * The Yes / No buttons on "allow more spending today?", through the real operator webhook.
 * Only the webhook secret AND the owner's chat can answer, and the limit moves only if the database says it did.
 */
import express from 'express';
import request from 'supertest';

const rpc = jest.fn(async (..._a: any[]): Promise<any> => ({ data: { ok: true, message: "OK. Today's limit is now $10.00, until midnight." }, error: null }));
const hitl = jest.fn(async (_req: any, res: any) => { res.sendStatus(200); });
jest.mock('../src/db', () => ({ db: { rpc: (...a: any[]) => rpc(...a), from: () => ({ select: async () => ({ data: [] }) }) } }));
jest.mock('../src/services/hitl-callback-handler', () => ({ handleHitlCallback: (...a: any[]) => (hitl as any)(...a) }));
jest.mock('../src/services/agent-controls', () => ({ setAgentEnabled: jest.fn(), listAgentControls: jest.fn() }));
jest.mock('../src/services/vertical-leaderboard', () => ({ fetchVerticalLeaderboard: jest.fn() }));
jest.mock('../src/services/metrics-snapshot', () => ({ getMetricsSnapshot: jest.fn() }));

const saved = { ...process.env };
Object.assign(process.env, { TELEGRAM_WEBHOOK_SECRET: 'not-real', TELEGRAM_ADMIN_CHAT_ID: '111', TELEGRAM_BOT_TOKEN: 'not-real' });
// eslint-disable-next-line @typescript-eslint/no-var-requires
const telegram = require('../src/routes/telegram').default;
const app = express().use(express.json()).use('/t', telegram);

const ASK = `0123abcd:${'f'.repeat(32)}`;
const realFetch = globalThis.fetch;
let sent: Array<{ method: string; body: any }> = [];
const tap = (data: string, chat = 111, secret = 'not-real') => request(app).post('/t/webhook')
  .set('x-telegram-bot-api-secret-token', secret)
  .send({ callback_query: { id: 'cb', data, message: { message_id: 7, chat: { id: chat } } } });

beforeEach(() => {
  sent = []; rpc.mockClear(); hitl.mockClear();
  globalThis.fetch = (async (url: string, init: any) => { sent.push({ method: String(url).split('/').pop()!, body: JSON.parse(init.body) }); return new Response('{}'); }) as any;
});
afterAll(() => { globalThis.fetch = realFetch; process.env = saved; });

test('Yes is passed on once, the buttons go, and the new limit is confirmed', async () => {
  await tap(`sg:y:${ASK}`).expect(200);
  expect(rpc).toHaveBeenCalledWith('spend_guard_decide', { p_ask: ASK, p_approve: true, p_by: 'telegram:111' });
  expect(sent.map((s) => s.method)).toEqual(['answerCallbackQuery', 'editMessageReplyMarkup', 'sendMessage']);
  expect(sent[2].body.text).toMatch(/now \$10\.00/);
  expect(hitl).not.toHaveBeenCalled();
});
test('No is passed on as No', async () => {
  await tap(`sg:n:${ASK}`).expect(200);
  expect(rpc.mock.calls[0][1]).toMatchObject({ p_approve: false });
});
test('the wrong secret, or any other chat, decides nothing', async () => {
  await tap(`sg:y:${ASK}`, 111, 'wrong').expect(401);
  await tap(`sg:y:${ASK}`, 222).expect(200);
  expect(rpc).not.toHaveBeenCalled();
});
test('a button that is not ours never reaches the database', async () => {
  for (const d of ['sg:y:', `sg:x:${ASK}`, `sg:y:${ASK}0`, "sg:y:' or 1=1"]) await tap(d).expect(200);
  expect(rpc).not.toHaveBeenCalled();
});
test('an old question, or a failed save, is never shown as approved', async () => {
  rpc.mockResolvedValueOnce({ data: { ok: false, message: 'Already approved.' }, error: null });
  await tap(`sg:y:${ASK}`).expect(200);
  rpc.mockResolvedValueOnce({ data: null, error: { message: 'down' } });
  await tap(`sg:y:${ASK}`).expect(200);
  expect(sent.map((s) => s.method)).toEqual(['answerCallbackQuery', 'answerCallbackQuery']);
  expect(sent[1].body.text).toMatch(/limit has not changed/);
});
test('other buttons still go where they went', async () => {
  await tap('approve:1').expect(200);
  expect(hitl).toHaveBeenCalledTimes(1);
});
