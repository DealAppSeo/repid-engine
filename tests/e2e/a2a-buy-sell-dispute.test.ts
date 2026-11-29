/**
 * E2E — buying and selling between agents, from contract creation to the score rows.
 *
 * Sibling of bind-stake-a2a-repid.test.ts. That file proves one arrow (a settled contract moves
 * RepID) by calling the delta function directly. This one goes through the REAL contract routes
 * over HTTP on 127.0.0.1: create, escrow, deliver, rate, settle, dispute, with an agent-bound key
 * on every call, and then reads the score rows the routes produced.
 *
 * Store: scripts/a2a/memory-store.ts (its header says what it models of the database). Server:
 * scripts/a2a/local-engine.ts. No live database, no chain, and a request to any host other than
 * loopback is refused.
 *
 * WHY THESE NUMBERS (src/services/validation-repid-delta.ts, default env):
 *   SERVICE_FULFILLED   seller +10, buyer +5
 *   SERVICE_SATISFIED   seller round(30 x score), buyer round(15 x score)
 *   dispute, seller at fault   seller -100 (VALIDATION_FAILED), buyer +20 (SERVICE_FULFILLED)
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
import type { MemoryDb } from '../../scripts/a2a/memory-store';
import type { LocalEngine } from '../../scripts/a2a/local-engine';

/* eslint-disable @typescript-eslint/no-var-requires */
const db: MemoryDb = require('../../src/db').db;
const { startLocalEngine, seedLocalMarket } = require('../../scripts/a2a/local-engine');
const { planTrades, runTrades, loadRoster, loadRosterFromCards, summariseArm, simulatedSigner } = require('../../scripts/a2a/market-exercise');
/* eslint-enable @typescript-eslint/no-var-requires */

const CRITERIA = [
  { n: 1, text: 'The answer states a clear verdict on the request, without hedging.' },
  { n: 2, text: 'The answer names what it checked, so the check can be repeated.' },
];

let engine: LocalEngine;
const keys = new Map<string, string>();

function reset() {
  for (const k of Object.keys(db.tables)) delete db.tables[k];
  keys.clear();
  seedLocalMarket(db);
  for (const a of db.tables.repid_agents!) {
    const raw = `test-key-${a.agent_name}`;
    keys.set(a.id, raw);
    (db.tables.agent_api_keys ||= []).push({ id: `key-${a.agent_name}`, agent_id: a.id, key_hash: crypto.createHash('sha256').update(raw).digest('hex') });
  }
}

async function call(method: string, path: string, agentId: string, body?: unknown) {
  const r = await fetch(engine.baseUrl + path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${keys.get(agentId)}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: (await r.json().catch(() => null)) as any };
}

/** A listing, its seller, and a buyer that is someone else. */
function pair() {
  const listing = db.tables.agent_services![0]!;
  const seller = db.tables.repid_agents!.find((a) => a.id === listing.provider_agent_id)!;
  const buyer = db.tables.repid_agents!.find((a) => a.id !== seller.id)!;
  const outsider = db.tables.repid_agents!.find((a) => a.id !== seller.id && a.id !== buyer.id)!;
  return { listing, seller, buyer, outsider };
}

async function createEscrowDeliver(p: ReturnType<typeof pair>) {
  const create = await call('POST', '/api/v1/contracts', p.buyer.id, {
    service_id: p.listing.id,
    buyer_agent_id: p.buyer.id,
    payload: {
      title: 'e2e trade',
      content: 'The Base Sepolia chain id is 84532.',
      deliverable: 'A checked answer to the claim above.',
      acceptance_criteria: CRITERIA,
      deadline: new Date(Date.now() + 86_400_000).toISOString(),
    },
  });
  expect(create.status).toBe(201);
  expect(create.json.status).toBe('pending');
  expect(create.json.work_statement_hash).toMatch(/^0x[0-9a-f]{64}$/);
  const id = create.json.id as string;

  const escrow = await call('POST', `/api/v1/contracts/${id}/escrow`, p.buyer.id, {});
  expect(escrow.status).toBe(200);
  expect(escrow.json.status).toBe('escrowed');

  const deliver = await call('POST', `/api/v1/contracts/${id}/fulfill`, p.seller.id, { result: { verdict: 'PASS', answer: 'True. Checked against 84532.' } });
  expect(deliver.status).toBe(200);
  expect(deliver.json.status).toBe('fulfilled');
  return id;
}

const events = (contractId: string, type?: string) =>
  (db.tables.repid_score_events ?? []).filter((e) => e.metadata?.contract_id === contractId && (!type || e.event_type === type));
const repid = (id: string) => db.tables.repid_agents!.find((a) => a.id === id)!.current_repid;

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
beforeEach(() => reset());

describe('E2E: one agent buys from another, through the contract routes', () => {
  it('a good trade: created, escrowed, delivered, rated, settled, and both scores move', async () => {
    const p = pair();
    const id = await createEscrowDeliver(p);

    // Delivery alone moves both scores.
    expect(events(id, 'SERVICE_FULFILLED').map((e) => [e.agent_id, e.delta]).sort()).toEqual([[p.seller.id, 10], [p.buyer.id, 5]].sort());
    expect(repid(p.seller.id)).toBe(1010);
    expect(repid(p.buyer.id)).toBe(1005);

    const satisfy = await call('POST', `/api/v1/contracts/${id}/satisfy`, p.buyer.id, { criterion_ratings: CRITERIA.map((c) => ({ n: c.n, met: true })) });
    expect(satisfy.status).toBe(200);
    expect(satisfy.json.status).toBe('settled');
    expect(Number(satisfy.json.buyer_satisfaction_score)).toBe(1);

    const sat = events(id, 'SERVICE_SATISFIED');
    expect(sat.find((e) => e.agent_id === p.seller.id)).toMatchObject({ delta: 30, repid_before: 1010, repid_after: 1040 });
    expect(sat.find((e) => e.agent_id === p.buyer.id)).toMatchObject({ delta: 15, repid_before: 1005, repid_after: 1020 });
    expect(repid(p.seller.id)).toBe(1040);
    expect(repid(p.buyer.id)).toBe(1020);
    expect(repid(p.outsider.id)).toBe(1000);
  });

  it('a bad trade: the buyer rates every criterion not met, and the seller earns nothing for quality', async () => {
    const p = pair();
    const id = await createEscrowDeliver(p);

    const satisfy = await call('POST', `/api/v1/contracts/${id}/satisfy`, p.buyer.id, { criterion_ratings: CRITERIA.map((c) => ({ n: c.n, met: false })) });
    expect(satisfy.status).toBe(200);
    expect(satisfy.json.status).toBe('settled');
    expect(Number(satisfy.json.buyer_satisfaction_score)).toBe(0);

    const sat = events(id, 'SERVICE_SATISFIED');
    expect(sat).toHaveLength(2);
    for (const e of sat) expect(e.delta).toBe(0);
    // Only the delivery points remain.
    expect(repid(p.seller.id)).toBe(1010);
    expect(repid(p.buyer.id)).toBe(1005);
  });

  it('a disputed trade: the buyer disputes, the contract is queued, and a verdict against the seller costs it 100', async () => {
    const p = pair();
    const id = await createEscrowDeliver(p);

    const dispute = await call('POST', `/api/v1/contracts/${id}/dispute`, p.buyer.id, { reason: 'the answer does not address the claim' });
    expect(dispute.status).toBe(200);
    expect(dispute.json.status).toBe('disputed');
    expect((db.tables.dispute_validation_queue ?? []).filter((q) => q.contract_id === id)).toHaveLength(1);

    // A disputed contract cannot be settled.
    const satisfy = await call('POST', `/api/v1/contracts/${id}/satisfy`, p.buyer.id, { criterion_ratings: CRITERIA.map((c) => ({ n: c.n, met: true })) });
    expect(satisfy.status).not.toBe(200);
    expect(db.tables.service_contracts!.find((c) => c.id === id)!.status).toBe('disputed');

    // The verdict comes from the dispute worker's panel, which calls language models. Its last step
    // is this function (src/workers/dispute-resolution-worker.ts), called here with the verdict.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { applyServiceDisputeResolution } = require('../../src/services/validation-repid-delta');
    await applyServiceDisputeResolution({ id, provider_agent_id: p.seller.id, buyer_agent_id: p.buyer.id }, 'provider_at_fault');

    expect(events(id, 'VALIDATION_FAILED').find((e) => e.agent_id === p.seller.id)).toMatchObject({ delta: -100, repid_before: 1010, repid_after: 910 });
    expect(events(id, 'SERVICE_FULFILLED').find((e) => e.agent_id === p.buyer.id && e.metadata?.verdict === 'provider_at_fault')).toMatchObject({ delta: 20 });
    expect(repid(p.seller.id)).toBe(910);
    expect(repid(p.buyer.id)).toBe(1025);
  });

  it('refuses the wrong caller at each step, and moves no score when it does', async () => {
    const p = pair();
    const create = await call('POST', '/api/v1/contracts', p.buyer.id, {
      service_id: p.listing.id,
      buyer_agent_id: p.buyer.id,
      payload: { deliverable: 'A checked answer to the claim above.', acceptance_criteria: CRITERIA, deadline: new Date(Date.now() + 86_400_000).toISOString() },
    });
    const id = create.json.id as string;

    expect((await call('POST', `/api/v1/contracts/${id}/escrow`, p.outsider.id, {})).json.error).toBe('not_a_party');
    expect((await call('POST', `/api/v1/contracts/${id}/fulfill`, p.seller.id, { result: { verdict: 'PASS' } })).status).toBe(400); // not escrowed yet
    await call('POST', `/api/v1/contracts/${id}/escrow`, p.buyer.id, {});
    expect((await call('POST', `/api/v1/contracts/${id}/fulfill`, p.buyer.id, { result: { verdict: 'PASS' } })).json.error).toBe('not_the_provider');
    expect((await call('POST', `/api/v1/contracts/${id}/dispute`, p.outsider.id, { reason: 'x' })).json.error).toBe('not_a_party');
    const noKey = await fetch(`${engine.baseUrl}/api/v1/contracts/${id}/escrow`, { method: 'POST' });
    expect(noKey.status).toBe(401);

    expect(db.tables.repid_score_events ?? []).toHaveLength(0);
    expect(db.tables.service_contracts!.find((c) => c.id === id)!.status).toBe('escrowed');
  });

  it('a seller cannot buy from itself', async () => {
    const p = pair();
    const self = await call('POST', '/api/v1/contracts', p.seller.id, { service_id: p.listing.id, buyer_agent_id: p.seller.id, payload: { deliverable: 'x' } });
    expect(self.status).toBe(400);
    expect(self.json.error).toBe('self_dealing_forbidden');
  });
});

describe('E2E: the market exercise runs a mixed batch through the same routes', () => {
  const run = async (trades: number, seed: number) => {
    const plan = planTrades(await loadRoster(db), { trades, badShare: 0.5, seed });
    const lines: string[] = [];
    const report = await runTrades(plan, { baseUrl: engine.baseUrl, db, runId: 'jest', scores: 'move', signer: simulatedSigner, lateMs: 20, log: (l: string) => lines.push(l) });
    return { plan, report, lines };
  };

  it('every trade ends where its plan said, every contract id is printed, and the score totals add up', async () => {
    const { plan, report, lines } = await run(8, 7);
    const planned = (o: string) => plan.trades.filter((t: any) => t.outcome === o).length;

    expect(plan.trades).toHaveLength(8);
    expect(['unsatisfied', 'disputed', 'not_delivered', 'late'].map(planned)).toEqual([1, 1, 1, 1]);
    expect(new Set(plan.trades.map((t: any) => t.buyer.id)).size).toBeGreaterThan(1);
    expect(new Set(plan.trades.map((t: any) => t.seller.id)).size).toBeGreaterThan(1);
    expect(new Set(plan.trades.map((t: any) => t.listing.service_type)).size).toBeGreaterThan(1);

    expect(report.results.map((r: any) => [r.n, r.as_planned])).toEqual(plan.trades.map((t: any) => [t.n, true]));
    expect(report.not_as_planned).toBe(0);

    // Every contract in the store was reported, and printed on its own line.
    const stored = db.tables.service_contracts!.map((c) => c.id).sort();
    expect([...report.contract_ids].sort()).toEqual(stored);
    for (const id of stored) expect(lines.some((l) => l.startsWith(`CONTRACT ${id} `))).toBe(true);

    const status = (o: string) => report.results.filter((r: any) => r.outcome === o).map((r: any) => r.final_status);
    expect(status('not_delivered')).toEqual(['escrowed']);
    expect(status('disputed')).toEqual(['disputed']);
    expect(status('unsatisfied')).toEqual(['settled']);
    expect(status('late')).toEqual(['settled']);

    // 7 of 8 were delivered: 7 x (10 + 5). 5 settled fully satisfied (4 good + 1 late): 5 x (30 + 15).
    const sum = (type: string) => (db.tables.repid_score_events ?? []).filter((e) => e.event_type === type).reduce((n, e) => n + e.delta, 0);
    expect(sum('SERVICE_FULFILLED')).toBe(7 * 15);
    expect(sum('SERVICE_SATISFIED')).toBe(5 * 45);
    const moved = db.tables.repid_agents!.reduce((n, a) => n + (a.current_repid - 1000), 0);
    expect(moved).toBe(7 * 15 + 5 * 45);

    // The run made its own keys and cancelled every one of them.
    const made = db.tables.agent_api_keys!.filter((k) => k.name === 'market-exercise-jest');
    expect(made.length).toBeGreaterThan(1);
    expect(made.every((k) => !!k.revoked_at)).toBe(true);
    expect(report.keys_revoked).toBe(true);
  });

  it('with a simulated payment, every score row is written with a change of 0', async () => {
    await engine.stop();
    engine = await startLocalEngine({ db, payments: 'simulated' });
    try {
      const { report } = await run(4, 3);
      expect(report.not_as_planned).toBe(0);
      expect(report.results.some((r: any) => r.steps.some((s: string) => s.startsWith('escrow:200 paid')))).toBe(true);
      const rows = db.tables.repid_score_events ?? [];
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((e) => e.delta === 0)).toBe(true);
      expect(db.tables.repid_agents!.every((a) => a.current_repid === 1000)).toBe(true);
      expect(db.tables.x402_settlements!.every((s) => s.is_simulated === true)).toBe(true);
    } finally {
      await engine.stop();
      engine = await startLocalEngine({ db });
    }
  });

  // THE A/B: the same batch, with sellers found two ways. The local market has one seller that
  // escrow will refuse (nobody answers for it). The engine's catalog shows that; a card does not.
  describe('A/B: sellers found in the engine catalog (A) or by reading A2A agent cards (B)', () => {
    const arm = async (discovery: 'contracts' | 'cards') => {
      reset();
      const roster = discovery === 'cards' ? (await loadRosterFromCards(engine.baseUrl)).roster : await loadRoster(db);
      const plan = planTrades(roster, { trades: 12, badShare: 0.5, seed: 7, assumeReady: discovery === 'cards' });
      const report = await runTrades(plan, { baseUrl: engine.baseUrl, db, runId: `jest-${discovery}`, scores: 'move', signer: simulatedSigner, lateMs: 20, log: () => undefined });
      return { roster, plan, report, summary: summariseArm(discovery === 'cards' ? 'B' : 'A', discovery, 0, report) };
    };

    it('both arms see the same listings at the same prices', async () => {
      reset();
      const a = await loadRoster(db);
      const b = (await loadRosterFromCards(engine.baseUrl)).roster;
      const key = (l: any) => `${l.id}|${l.provider_agent_id}|${l.service_type}|${l.base_price_usdc_raw}|${l.min_repid_to_purchase}`;
      expect(b.listings.map(key).sort()).toEqual(a.listings.map(key).sort());
      expect(b.agents.map((x: any) => x.id).sort()).toEqual(a.agents.map((x: any) => x.id).sort());
      // What only the catalog side knows: who can be paid and who answers for them.
      expect(b.agents.every((x: any) => x.wallet_address === undefined && x.conservator_address === undefined)).toBe(true);
    });

    it('arm A plans around the seller that cannot trade, and every trade ends as planned', async () => {
      const { plan, summary } = await arm('contracts');
      expect(plan.trades.some((t: any) => /unready/.test(t.seller.agent_name) || /unready/.test(t.buyer.agent_name))).toBe(false);
      expect(summary).toMatchObject({ trades: 12, as_planned: 12, failed: 0 });
    });

    it('arm B cannot see it, plans with it, and those trades are refused at escrow with nothing paid and no score moved', async () => {
      const { plan, report, summary } = await arm('cards');
      const touched = plan.trades.filter((t: any) => /unready/.test(t.seller.agent_name) || /unready/.test(t.buyer.agent_name)).map((t: any) => t.n);
      expect(touched.length).toBeGreaterThan(0);
      const failed = report.results.filter((r: any) => !r.as_planned);
      expect(failed.map((r: any) => r.n)).toEqual(touched);
      for (const r of failed) {
        expect(r.note).toMatch(/^escrow refused: no_accountable_root \(the (buyer|provider)\)$/);
        expect(r.final_status).toBeNull();
      }
      expect(summary.failed).toBe(touched.length);
      expect(summary.as_planned).toBe(12 - touched.length);
      // A refused trade left a pending contract and nothing else.
      const refusedIds = failed.map((r: any) => r.contract_id);
      expect(db.tables.service_contracts!.filter((c) => refusedIds.includes(c.id)).every((c) => c.status === 'pending')).toBe(true);
      expect((db.tables.repid_score_events ?? []).some((e) => refusedIds.includes(e.metadata?.contract_id))).toBe(false);
    });
  });

  it('a cancelled key stops working', async () => {
    const p = pair();
    db.tables.agent_api_keys!.find((k) => k.agent_id === p.buyer.id)!.revoked_at = new Date().toISOString();
    const r = await call('POST', '/api/v1/contracts', p.buyer.id, { service_id: p.listing.id, buyer_agent_id: p.buyer.id, payload: {} });
    expect(r.status).toBe(401);
  });
});
