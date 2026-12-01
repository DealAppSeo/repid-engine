/**
 * Who may do what on a contract, checked through the real contract routes on 127.0.0.1 over the
 * in-memory store (scripts/a2a/local-engine.ts). Sibling of a2a-buy-sell-dispute.test.ts.
 *
 *   - rating a delivery (/satisfy) is the buyer's call, in every payment setting;
 *   - the verdict of a dispute is the panel's, so neither party can write it (/resolve), and the
 *     defensibility figure reads the panel's verdict;
 *   - a contract is not created below the listing's price.
 */
const ENV_KEYS = [
  'SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'WRITER_DIRECT_APPLY', 'REPID_DECAY_MODE', 'X402_REAL_RPC',
  'SELF_REPORT_EVIDENCE_MODE', 'REPID_DELTA_STATEMENT_MODE', 'SAME_OWNER_SETTLEMENT_MODE', 'HAL_ENRICHMENT_ENABLED',
  'VALUE_CAP_ENFORCEMENT', 'VALUE_CAP_PER_CONTRACT_USDC', 'VALUE_CAP_DAILY_USDC',
] as const;
const ENV_SNAPSHOT: Record<string, string | undefined> = {};
for (const k of ENV_KEYS) ENV_SNAPSHOT[k] = process.env[k];
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'http://localhost:54321';
process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'dummy';
for (const k of ENV_KEYS.slice(2)) delete process.env[k];

jest.mock('../../src/db', () => ({
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  db: require('../../scripts/a2a/memory-store').createMemoryDb(),
}));

import crypto from 'crypto';
import type { MemoryDb, Row } from '../../scripts/a2a/memory-store';
import type { LocalEngine } from '../../scripts/a2a/local-engine';

/* eslint-disable @typescript-eslint/no-var-requires */
const db: MemoryDb = require('../../src/db').db;
const { startLocalEngine, seedLocalMarket } = require('../../scripts/a2a/local-engine');
const { computeDefensibilitySpec } = require('../../src/services/reliability');
/* eslint-enable @typescript-eslint/no-var-requires */

const CRITERIA = [
  { n: 1, text: 'The answer states a clear verdict on the request, without hedging.' },
  { n: 2, text: 'The answer names what it checked, so the check can be repeated.' },
];
const ALL_MET = { criterion_ratings: CRITERIA.map((c) => ({ n: c.n, met: true })) };

let engine: LocalEngine;
const keys = new Map<string, string>();

async function call(method: string, path: string, agentId: string, body?: unknown) {
  const r = await fetch(engine.baseUrl + path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${keys.get(agentId)}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: (await r.json().catch(() => null)) as any };
}

function parties() {
  const listing = db.tables.agent_services![0]!;
  const seller = db.tables.repid_agents!.find((a) => a.id === listing.provider_agent_id)!;
  const [buyer, outsider] = db.tables.repid_agents!.filter((a) => a.id !== seller.id);
  return { listing, seller, buyer: buyer!, outsider: outsider! };
}
const contract = (id: string): Row => db.tables.service_contracts!.find((c) => c.id === id)!;
const repid = (id: string): number => db.tables.repid_agents!.find((a) => a.id === id)!.current_repid;

const create = (p: ReturnType<typeof parties>, price?: unknown) =>
  call('POST', '/api/v1/contracts', p.buyer.id, {
    service_id: p.listing.id,
    buyer_agent_id: p.buyer.id,
    ...(price !== undefined ? { agreed_price_usdc_raw: price } : {}),
    payload: {
      content: 'The Base Sepolia chain id is 84532.',
      deliverable: 'A checked answer to the claim above.',
      acceptance_criteria: CRITERIA,
      deadline: new Date(Date.now() + 86_400_000).toISOString(),
    },
  });

async function delivered(p: ReturnType<typeof parties>) {
  const id = String((await create(p)).json.id);
  expect((await call('POST', `/api/v1/contracts/${id}/escrow`, p.buyer.id, {})).status).toBe(200);
  expect((await call('POST', `/api/v1/contracts/${id}/fulfill`, p.seller.id, { result: { verdict: 'PASS', answer: 'True.' } })).status).toBe(200);
  return id;
}

beforeAll(async () => {
  engine = await startLocalEngine({ db });
});
afterAll(async () => {
  await engine.stop();
  for (const k of ENV_KEYS) {
    if (ENV_SNAPSHOT[k] === undefined) delete process.env[k];
    else process.env[k] = ENV_SNAPSHOT[k];
  }
});
beforeEach(() => {
  for (const k of Object.keys(db.tables)) delete db.tables[k];
  keys.clear();
  seedLocalMarket(db);
  for (const a of db.tables.repid_agents!) {
    const raw = `test-key-${a.agent_name}`;
    keys.set(a.id, raw);
    (db.tables.agent_api_keys ||= []).push({ id: `key-${a.agent_name}`, agent_id: a.id, key_hash: crypto.createHash('sha256').update(raw).digest('hex') });
  }
});

describe('rating a delivery is the buyer\'s call, with no payment held', () => {
  it('refuses the provider, and the contract stays fulfilled with no rating score written', async () => {
    const p = parties();
    const id = await delivered(p);
    const before = [repid(p.seller.id), repid(p.buyer.id)];
    const r = await call('POST', `/api/v1/contracts/${id}/satisfy`, p.seller.id, ALL_MET);
    expect(r.status).toBe(403);
    expect(r.json.error).toBe('self_satisfaction_forbidden');
    expect(contract(id).status).toBe('fulfilled');
    expect([repid(p.seller.id), repid(p.buyer.id)]).toEqual(before);
  });

  it('refuses an agent that is not the buyer', async () => {
    const p = parties();
    const id = await delivered(p);
    const r = await call('POST', `/api/v1/contracts/${id}/satisfy`, p.outsider.id, ALL_MET);
    expect(r.status).toBe(403);
    expect(r.json.error).toBe('not_the_buyer');
    expect(contract(id).status).toBe('fulfilled');
  });

  it('still lets the buyer rate and settle', async () => {
    const p = parties();
    const id = await delivered(p);
    const r = await call('POST', `/api/v1/contracts/${id}/satisfy`, p.buyer.id, ALL_MET);
    expect(r.status).toBe(200);
    expect(r.json.status).toBe('settled');
  });
});

describe('the verdict of a dispute is not written by a party to it', () => {
  it.each(['seller', 'buyer'] as const)('refuses the %s, and the contract stays disputed with no verdict', async (who) => {
    const p = parties();
    const id = await delivered(p);
    expect((await call('POST', `/api/v1/contracts/${id}/dispute`, p.buyer.id, { reason: 'x' })).status).toBe(200);
    const r = await call('POST', `/api/v1/contracts/${id}/resolve`, p[who].id, { dispute_verdict: who === 'seller' ? 'buyer_at_fault' : 'provider_at_fault' });
    expect(r.status).toBe(403);
    expect(r.json.error).toBe('party_cannot_resolve');
    expect(contract(id).status).toBe('disputed');
    expect(contract(id).dispute_verdict ?? null).toBeNull();
  });

  it('still refuses an agent that is not on the contract', async () => {
    const p = parties();
    const id = await delivered(p);
    await call('POST', `/api/v1/contracts/${id}/dispute`, p.buyer.id, { reason: 'x' });
    const r = await call('POST', `/api/v1/contracts/${id}/resolve`, p.outsider.id, { dispute_verdict: 'no_fault' });
    expect(r.status).toBe(403);
    expect(r.json.error).toBe('not_a_party');
  });
});

describe('the defensibility figure reads the panel\'s verdict', () => {
  const resolved = (id: string, seller: string, onContract: string) =>
    ({ id, provider_agent_id: seller, buyer_agent_id: 'someone-else', status: 'resolved', dispute_verdict: onContract, buyer_satisfaction_score: null });

  it('a resolved contract with no panel verdict is non-conclusive, whatever its own verdict field says', async () => {
    db.tables.service_contracts = [resolved('c1', 's1', 'buyer_at_fault')];
    expect(await computeDefensibilitySpec('s1')).toMatchObject({ upheld: 0, not_upheld: 0, non_conclusive: 1 });
  });

  it('the panel verdict decides when the two disagree, and an escalated dispute decides nothing', async () => {
    db.tables.service_contracts = [resolved('c1', 's1', 'buyer_at_fault'), resolved('c2', 's1', 'provider_at_fault'), resolved('c3', 's1', 'buyer_at_fault')];
    db.tables.dispute_validation_queue = [
      { id: 'q1', contract_id: 'c1', worker_verdict: 'provider_at_fault' },
      { id: 'q2', contract_id: 'c2', worker_verdict: 'no_fault' },
      { id: 'q3', contract_id: 'c3', worker_verdict: 'escalated' },
    ];
    expect(await computeDefensibilitySpec('s1')).toMatchObject({ upheld: 1, not_upheld: 1, non_conclusive: 1 });
  });

  it('a settled contract is still read from the buyer\'s rating', async () => {
    db.tables.service_contracts = [
      { id: 'c1', provider_agent_id: 's1', buyer_agent_id: 'b', status: 'settled', dispute_verdict: null, buyer_satisfaction_score: 1 },
      { id: 'c2', provider_agent_id: 's1', buyer_agent_id: 'b', status: 'settled', dispute_verdict: null, buyer_satisfaction_score: 0 },
    ];
    expect(await computeDefensibilitySpec('s1')).toMatchObject({ upheld: 1, not_upheld: 1, non_conclusive: 0 });
  });
});

describe('a contract is not created below the listing price', () => {
  it('refuses a lower price and creates nothing', async () => {
    const p = parties();
    const r = await create(p, Number(p.listing.base_price_usdc_raw) - 1);
    expect(r.status).toBe(400);
    expect(r.json).toMatchObject({ error: 'price_below_listing', listing_price_usdc_raw: Number(p.listing.base_price_usdc_raw) });
    expect(db.tables.service_contracts ?? []).toHaveLength(0);
  });

  it.each([['a string that is not a number', 'cheap'], ['null', null], ['zero', 0], ['a negative number', -5]])('refuses %s as a price', async (_n, price) => {
    const p = parties();
    const r = await create(p, price);
    expect(r.status).toBe(400);
    expect(db.tables.service_contracts ?? []).toHaveLength(0);
  });

  it('accepts the listing price, a higher price, and no price (the listing price is used)', async () => {
    const p = parties();
    const base = Number(p.listing.base_price_usdc_raw);
    const [same, more, none] = [await create(p, base), await create(p, base + 1), await create(p)];
    expect([same.status, more.status, none.status]).toEqual([201, 201, 201]);
    expect([same.json, more.json, none.json].map((c) => Number(c.agreed_price_usdc_raw))).toEqual([base, base + 1, base]);
  });
});
