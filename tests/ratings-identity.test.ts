import express from 'express';
import request from 'supertest';
import { db } from '../src/db';
import ratings from '../src/routes/v1/ratings';

jest.mock('../src/db', () => ({ db: { from: jest.fn() } }));

const insert = jest.fn().mockReturnThis();
const body = { subjectAgentId: 'provider', outcomeId: 'order', raterId: 'buyer', stage: 'retained', verdict: 'good' };

function app(caller?: string) {
  const server = express();
  server.use(express.json());
  server.use((req, _res, next) => {
    Object.assign(req, { agent_id: caller });
    next();
  });
  server.use('/api/v1', ratings);
  return server;
}

beforeEach(() => {
  jest.clearAllMocks();
  (db.from as jest.Mock).mockReturnValue({
    select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), insert,
    maybeSingle: async () => ({ data: { agent_id: 'provider', counterparty_id: 'buyer', gate_decision: 'ALLOW', fold_root: 17 } }),
    single: async () => ({ data: { id: 'rating' } }),
    limit: async () => ({ data: [] }),
  });
});

it.each([undefined, ' ', 'other'])('rejects caller %p before reading the outcome', async caller => {
  await request(app(caller)).post('/api/v1/ratings').send(body).expect(403);
  expect(db.from).not.toHaveBeenCalled();
});

it('records the bound counterparty', async () => {
  await request(app('buyer')).post('/api/v1/ratings').send(body).expect(201);
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({ rater_id: 'buyer' }));
});

it('still checks the recorded counterparty', async () => {
  await request(app('other')).post('/api/v1/ratings').send({ ...body, raterId: 'other' }).expect(422);
  expect(insert).not.toHaveBeenCalled();
});

it('keeps summaries public', async () => {
  await request(app()).get('/api/v1/ratings/provider').expect(200);
});
