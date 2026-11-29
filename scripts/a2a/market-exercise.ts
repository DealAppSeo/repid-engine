#!/usr/bin/env ts-node
/**
 * market-exercise — a batch of trades between existing agents, through the real contract routes.
 *
 * Several buyers, several sellers, several service types, and a set share of trades that go badly
 * on purpose: not delivered, delivered late, buyer unsatisfied, disputed.
 *
 * THREE MODES
 *   dry-run     (default) prints the plan for a synthetic local market. Starts nothing, reads
 *               nothing, writes nothing.
 *   local       runs the plan against the real routes served on 127.0.0.1 over an in-memory store
 *               (scripts/a2a/local-engine.ts). Nothing leaves the machine.
 *   production  OFF unless `--mode production --confirm-testnet` are both passed. Add `--plan-only`
 *               to read the roster and print the plan without creating anything.
 *
 * PRODUCTION RULES, enforced here and not configurable upward:
 *   - at most HARD.maxTrades trades, HARD.maxPriceRaw per trade, HARD.maxTotalRaw per run;
 *   - a payment is signed only for a challenge that names Base Sepolia and its test USDC, for
 *     exactly the listed price. Anything else stops the trade before escrow;
 *   - every contract id is printed the moment it exists (`CONTRACT <id> ...`);
 *   - the agent keys it makes are cancelled at the end, whatever happened.
 *
 * SCORES. By default a production run marks each request `is_simulated`, which the engine's own
 * gate (validation-repid-delta.ts) turns into score rows with a change of 0, and which keeps the
 * on-chain reputation writer away from these trades. `--scores move` leaves the mark off, so RepID
 * moves under the live rules. The ratings in this script are SCRIPTED, not judgments of the work:
 * that is the reason the default moves nothing.
 *
 * Run:  npx ts-node --transpile-only scripts/a2a/market-exercise.ts --help
 * Exit: 0 every trade ended where its plan said; 1 at least one did not; 2 refused to start.
 */
import crypto from 'crypto';
import { isHandledServiceType } from '../../src/services/handled-service-types';

export type Outcome = 'good' | 'unsatisfied' | 'disputed' | 'not_delivered' | 'late';
export const BAD_OUTCOMES: readonly Outcome[] = ['unsatisfied', 'disputed', 'not_delivered', 'late'];

/** Ceilings no flag can raise. Amounts are raw USDC (1_000_000 = 1 USDC). */
export const HARD = { maxTrades: 20, maxPriceRaw: 500_000, maxTotalRaw: 2_000_000 } as const;

/** Base Sepolia and its test USDC. The only network and asset this script will sign for. */
export const TESTNET = { chainId: 84532, network: 'base-sepolia', usdc: '0x036cbd53842c5426634e7929541ec2318f3dcf7e' } as const;

/** Types driven in production unless `--types` says otherwise: the ones that take a text claim. */
export const DEFAULT_PRODUCTION_TYPES = ['verification', 'cross_validation', 'fact_check'] as const;

export interface AgentRow {
  id: string;
  agent_name: string;
  current_repid: number;
  wallet_address?: string | null;
  conservator_address?: string | null;
}
export interface Listing {
  id: string;
  provider_agent_id: string;
  service_type: string;
  base_price_usdc_raw: number;
  min_repid_to_purchase?: number | null;
}
export interface Roster {
  agents: AgentRow[];
  listings: Listing[];
}
export interface Trade {
  n: number;
  buyer: AgentRow;
  seller: AgentRow;
  listing: Listing;
  outcome: Outcome;
}
export interface PlanOptions {
  trades: number;
  badShare: number;
  seed: number;
  maxPriceRaw?: number;
  types?: string[];
}
export interface Plan {
  trades: Trade[];
  totalRaw: number;
  notes: string[];
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** What escrow will ask of an agent, checked up front so a refusal is planned around, not hit. */
export function canTrade(a: AgentRow): boolean {
  const wallet = a.wallet_address ?? '';
  const custodian = a.conservator_address ?? '';
  return ADDRESS.test(wallet) && ADDRESS.test(custodian) && wallet.toLowerCase() !== custodian.toLowerCase() && !/^0x0{40}$/.test(wallet);
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pure. Same roster, options and seed give the same plan. */
export function planTrades(roster: Roster, opts: PlanOptions): Plan {
  const notes: string[] = [];
  const maxPrice = Math.min(opts.maxPriceRaw ?? HARD.maxPriceRaw, HARD.maxPriceRaw);
  const want = Math.max(0, Math.min(Math.floor(opts.trades), HARD.maxTrades));
  if (opts.trades > HARD.maxTrades) notes.push(`asked for ${opts.trades} trades; the ceiling is ${HARD.maxTrades}`);

  const byId = new Map(roster.agents.map((a) => [a.id, a]));
  const ready = roster.agents.filter(canTrade);
  const unready = roster.agents.length - ready.length;
  if (unready > 0) notes.push(`${unready} agent(s) left out: no payout wallet or nobody who answers for them`);

  const listings = roster.listings
    .filter((l) => !opts.types || opts.types.includes(l.service_type))
    .filter((l) => Number(l.base_price_usdc_raw) > 0 && Number(l.base_price_usdc_raw) <= maxPrice)
    .filter((l) => {
      const s = byId.get(l.provider_agent_id);
      return !!s && canTrade(s);
    })
    .sort((a, b) => a.id.localeCompare(b.id));
  const overPrice = roster.listings.filter((l) => Number(l.base_price_usdc_raw) > maxPrice).length;
  if (overPrice > 0) notes.push(`${overPrice} listing(s) left out: priced above ${maxPrice} raw USDC`);

  const types = [...new Set(listings.map((l) => l.service_type))].sort();
  if (!types.length || ready.length < 2) {
    return { trades: [], totalRaw: 0, notes: [...notes, 'nothing to trade: need at least one usable listing and two usable agents'] };
  }

  const rand = rng(opts.seed);
  const bad = Math.min(want, Math.round(want * Math.max(0, Math.min(1, opts.badShare))));
  const outcomes: Outcome[] = [];
  for (let i = 0; i < want; i++) outcomes.push(i < bad ? BAD_OUTCOMES[i % BAD_OUTCOMES.length]! : 'good');
  for (let i = outcomes.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [outcomes[i], outcomes[j]] = [outcomes[j]!, outcomes[i]!];
  }

  const perType = new Map<string, number>();
  const trades: Trade[] = [];
  let totalRaw = 0;
  for (let i = 0; i < want; i++) {
    const type = types[i % types.length]!;
    const ofType = listings.filter((l) => l.service_type === type);
    const turn = perType.get(type) ?? 0;
    perType.set(type, turn + 1);
    const listing = ofType[turn % ofType.length]!;
    const seller = byId.get(listing.provider_agent_id)!;
    const buyers = ready.filter((a) => a.id !== seller.id && a.current_repid >= Number(listing.min_repid_to_purchase ?? 0));
    if (!buyers.length) {
      notes.push(`trade ${i + 1} dropped: no agent may buy listing ${listing.id}`);
      continue;
    }
    const price = Number(listing.base_price_usdc_raw);
    if (totalRaw + price > HARD.maxTotalRaw) {
      notes.push(`stopped at ${trades.length} trades: one more would pass the ${HARD.maxTotalRaw} raw USDC run ceiling`);
      break;
    }
    totalRaw += price;
    trades.push({ n: trades.length + 1, buyer: buyers[(i + Math.floor(rand() * buyers.length)) % buyers.length]!, seller, listing, outcome: outcomes[i]! });
  }
  return { trades, totalRaw, notes };
}

// ───────────────────────────── running a plan ─────────────────────────────

/** The supabase-js query shape this script uses, so the memory store and the real client both fit. */
export interface DbLike {
  from(table: string): any;
}

export interface Signer {
  /** Returns the X-PAYMENT header for one challenge, or throws with the reason it will not sign. */
  sign(challenge: Record<string, any>, priceRaw: number): Promise<string>;
}

export interface RunOptions {
  baseUrl: string;
  db: DbLike;
  runId: string;
  scores: 'zero' | 'move';
  signer: Signer;
  /** How long a "late" delivery waits past its deadline. */
  lateMs?: number;
  /** Polling for handler delivery (production). */
  pollMs?: number;
  pollTries?: number;
  log?: (line: string) => void;
}

export interface TradeResult {
  n: number;
  outcome: Outcome;
  contract_id: string | null;
  buyer: string;
  seller: string;
  service_type: string;
  price_raw: number;
  final_status: string | null;
  as_planned: boolean;
  steps: string[];
  note: string;
}

export interface RunReport {
  run_id: string;
  scores: 'zero' | 'move';
  contract_ids: string[];
  results: TradeResult[];
  as_planned: number;
  not_as_planned: number;
  keys_revoked: boolean;
}

const CRITERIA = [
  { n: 1, text: 'The answer states a clear verdict on the request, without hedging.' },
  { n: 2, text: 'The answer names what it checked, so the check can be repeated.' },
];
const CLAIM = `The Base Sepolia chain id is ${TESTNET.chainId}.`;
const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function loadRoster(db: DbLike): Promise<Roster> {
  const { data: listings, error: lErr } = await db
    .from('agent_services')
    .select('id, provider_agent_id, service_type, base_price_usdc_raw, min_repid_to_purchase')
    .eq('active', true);
  if (lErr) throw new Error(`could not read listings: ${lErr.message}`);
  const ids = [...new Set((listings as Listing[]).map((l) => l.provider_agent_id))];
  const { data: agents, error: aErr } = await db
    .from('repid_agents')
    .select('id, agent_name, current_repid, wallet_address, conservator_address')
    .in('id', ids);
  if (aErr) throw new Error(`could not read agents: ${aErr.message}`);
  return { agents: agents as AgentRow[], listings: listings as Listing[] };
}

async function mintKeys(db: DbLike, agentIds: string[], runId: string): Promise<{ raw: Map<string, string>; rowIds: string[] }> {
  const raw = new Map<string, string>();
  const rowIds: string[] = [];
  for (const agentId of agentIds) {
    const key = 'ts_live_' + crypto.randomBytes(16).toString('hex');
    const { data, error } = await db
      .from('agent_api_keys')
      .insert({ agent_id: agentId, key_hash: sha256(key), key_prefix: 'ts_live_ephemeral', name: `market-exercise-${runId}`, scopes: [] })
      .select('id')
      .single();
    if (error) throw new Error(`could not make a key for ${agentId}: ${error.message}`);
    raw.set(agentId, key);
    rowIds.push(data.id);
  }
  return { raw, rowIds };
}

export async function runTrades(plan: Plan, opts: RunOptions): Promise<RunReport> {
  const log = opts.log ?? ((l: string) => console.log(l));
  const lateMs = opts.lateMs ?? 1500;
  const pollMs = opts.pollMs ?? 15_000;
  const pollTries = opts.pollTries ?? 8;

  const api = async (method: string, path: string, key: string, body?: unknown, headers?: Record<string, string>) => {
    const r = await fetch(opts.baseUrl + path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key, ...(headers ?? {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json: any = null;
    try {
      json = await r.json();
    } catch {
      /* an empty or non-JSON body is reported by its status */
    }
    return { status: r.status, json };
  };

  const parties = [...new Set(plan.trades.flatMap((t) => [t.buyer.id, t.seller.id]))];
  const report: RunReport = { run_id: opts.runId, scores: opts.scores, contract_ids: [], results: [], as_planned: 0, not_as_planned: 0, keys_revoked: false };
  let keyRows: string[] = [];

  try {
    const keys = await mintKeys(opts.db, parties, opts.runId);
    keyRows = keys.rowIds;

    for (const t of plan.trades) {
      const buyerKey = keys.raw.get(t.buyer.id)!;
      const sellerKey = keys.raw.get(t.seller.id)!;
      const price = Number(t.listing.base_price_usdc_raw);
      const res: TradeResult = {
        n: t.n, outcome: t.outcome, contract_id: null, buyer: t.buyer.agent_name, seller: t.seller.agent_name,
        service_type: t.listing.service_type, price_raw: price, final_status: null, as_planned: false, steps: [], note: '',
      };
      report.results.push(res);
      const step = (name: string, status: number, extra = '') => res.steps.push(`${name}:${status}${extra ? ' ' + extra : ''}`);

      try {
        // A late trade gets a deadline it will miss; every other trade gets a day.
        const deadline = new Date(Date.now() + (t.outcome === 'late' ? 1000 : 24 * 60 * 60 * 1000)).toISOString();
        const create = await api('POST', '/api/v1/contracts', buyerKey, {
          service_id: t.listing.id,
          buyer_agent_id: t.buyer.id,
          agreed_price_usdc_raw: price,
          payload: {
            title: `market-exercise-${opts.runId}-${t.n}`,
            content: CLAIM,
            service_type: t.listing.service_type,
            deliverable: `A checked answer to the claim: "${CLAIM}"`,
            acceptance_criteria: CRITERIA,
            deadline,
            agreed_price: { amount_usdc_raw: price, currency: 'USDC' },
            market_exercise: { run_id: opts.runId, trade: t.n, planned_outcome: t.outcome },
            ...(opts.scores === 'zero' ? { is_simulated: true } : {}),
          },
        });
        step('create', create.status);
        if (create.status !== 201 || !create.json?.id) throw new Error(`create refused: ${create.json?.error ?? create.status}`);
        const cid = String(create.json.id);
        res.contract_id = cid;
        report.contract_ids.push(cid);
        log(`CONTRACT ${cid} trade=${t.n} buyer=${t.buyer.agent_name} seller=${t.seller.agent_name} type=${t.listing.service_type} price_raw=${price} plan=${t.outcome}`);

        // Create answers 201 even when the request did not parse as a work statement, and such a
        // contract can never be delivered. Stop before any payment (scripts/cron/mint-attestation.mjs).
        if (!create.json.work_statement_hash) throw new Error('created without a work statement hash; stopping before escrow');

        let escrow = await api('POST', `/api/v1/contracts/${cid}/escrow`, buyerKey, {});
        if (escrow.status === 402 && Array.isArray(escrow.json?.accepts)) {
          const header = await opts.signer.sign(escrow.json.accepts[0], price);
          escrow = await api('POST', `/api/v1/contracts/${cid}/escrow`, buyerKey, {}, { 'X-PAYMENT': header });
          step('escrow', escrow.status, 'paid');
        } else {
          step('escrow', escrow.status, 'no-payment-asked');
        }
        if (escrow.status !== 200 || escrow.json?.status !== 'escrowed') throw new Error(`escrow refused: ${escrow.json?.error ?? escrow.status}`);

        const read = async () => (await api('GET', `/api/v1/contracts/${cid}`, buyerKey)).json;

        if (t.outcome === 'not_delivered') {
          // The seller does nothing. An escrowed contract cannot be cancelled, so it is left as it is.
          const now = await read();
          res.final_status = now?.status ?? null;
          res.as_planned = res.final_status === 'escrowed';
          res.note = res.as_planned ? 'left escrowed; nothing delivered' : 'something delivered it anyway';
          continue;
        }

        if (t.outcome === 'late') await sleep(Math.max(0, new Date(deadline).getTime() - Date.now()) + lateMs);

        if (isHandledServiceType(t.listing.service_type)) {
          for (let i = 0; i < pollTries; i++) {
            const p = await api('POST', '/api/v1/agent/process-contracts', sellerKey, { agent_name: t.seller.agent_name });
            step('deliver', p.status, 'handler');
            if ((await read())?.status !== 'escrowed') break;
            await sleep(pollMs);
          }
        } else {
          const f = await api('POST', `/api/v1/contracts/${cid}/fulfill`, sellerKey, {
            result: { verdict: 'PASS', answer: `True. Checked against chain id ${TESTNET.chainId}.`, delivered_at: new Date().toISOString() },
          });
          step('deliver', f.status, 'direct');
        }
        const delivered = await read();
        if (delivered?.status !== 'fulfilled') {
          res.final_status = delivered?.status ?? null;
          throw new Error(`not delivered: contract is '${res.final_status}'`);
        }
        const lateBy = t.outcome === 'late' ? Date.now() - new Date(deadline).getTime() : 0;

        if (t.outcome === 'disputed') {
          const d = await api('POST', `/api/v1/contracts/${cid}/dispute`, buyerKey, { reason: 'market exercise: scripted dispute', evidence: { run_id: opts.runId } });
          step('dispute', d.status);
          res.final_status = (await read())?.status ?? null;
          res.as_planned = d.status === 200 && res.final_status === 'disputed';
          res.note = 'left for the dispute worker to judge';
          continue;
        }

        const met = t.outcome !== 'unsatisfied';
        const s = await api('POST', `/api/v1/contracts/${cid}/satisfy`, buyerKey, { criterion_ratings: CRITERIA.map((c) => ({ n: c.n, met })) });
        step('satisfy', s.status, s.json?.error ?? '');
        res.final_status = (await read())?.status ?? null;

        if (t.outcome === 'unsatisfied') {
          // Two correct endings, depending on how the engine takes payment.
          const refused = s.status === 409 && s.json?.error === 'deliverable_rejected' && res.final_status === 'fulfilled';
          const settledAtZero = s.status === 200 && res.final_status === 'settled' && Number(s.json?.buyer_satisfaction_score) === 0;
          res.as_planned = refused || settledAtZero;
          res.note = refused ? 'rejected; payment authorisation cancelled, no money moved' : settledAtZero ? 'settled with a satisfaction of 0' : 'unexpected ending';
        } else {
          res.as_planned = s.status === 200 && res.final_status === 'settled';
          res.note = !res.as_planned
            ? `did not settle: ${s.json?.error ?? s.status}`
            : t.outcome === 'late'
              ? `delivered ${lateBy} ms after its deadline; settled`
              : 'settled';
        }
      } catch (e: any) {
        res.note = e?.message ?? String(e);
      }
    }

    // A seller's delivery call takes whichever of its escrowed contracts comes first, so a later
    // trade with the same seller can deliver a contract this run meant to leave alone. Read those
    // again at the end, so the report says what is true now and not what was true mid-run.
    for (const res of report.results) {
      if (res.outcome !== 'not_delivered' || !res.contract_id || !res.as_planned) continue;
      const buyer = plan.trades.find((t) => t.n === res.n)!.buyer;
      const now = (await api('GET', `/api/v1/contracts/${res.contract_id}`, keys.raw.get(buyer.id)!)).json;
      if (now?.status !== 'escrowed') {
        res.final_status = now?.status ?? null;
        res.as_planned = false;
        res.note = `was left escrowed, but by the end of the run it was '${res.final_status}': something delivered it`;
      }
    }
  } finally {
    if (keyRows.length) {
      const { error } = await opts.db.from('agent_api_keys').update({ revoked_at: new Date().toISOString() }).in('id', keyRows);
      report.keys_revoked = !error;
      if (error) log(`WARNING: could not cancel the run's keys: ${error.message}`);
    } else {
      report.keys_revoked = true;
    }
  }

  report.as_planned = report.results.filter((r) => r.as_planned).length;
  report.not_as_planned = report.results.length - report.as_planned;
  return report;
}

/** Local payments: a header in the real shape with a made-up signature. No key, no chain. */
export const simulatedSigner: Signer = {
  async sign(challenge, priceRaw) {
    const now = Math.floor(Date.now() / 1000);
    return Buffer.from(JSON.stringify({
      from: '0x' + 'b'.repeat(40), to: challenge?.payTo, value: String(priceRaw), validAfter: 0, validBefore: now + 3600,
      nonce: '0x' + crypto.randomBytes(32).toString('hex'), signature: 'simulated',
    }), 'utf8').toString('base64');
  },
};

/**
 * Why a challenge will not be signed, or null when it may be. Testnet USDC on Base Sepolia, for
 * exactly the listed price, under the ceiling. Exported so the refusals are tested without a key.
 */
export function challengeRefusal(challenge: Record<string, any> | undefined, priceRaw: number): string | null {
  const c = challenge ?? {};
  const network = String(c.network ?? '').toLowerCase();
  if (network !== TESTNET.network && network !== `eip155:${TESTNET.chainId}`) return `network '${c.network}' is not Base Sepolia`;
  if (String(c.asset ?? '').toLowerCase() !== TESTNET.usdc) return `asset '${c.asset}' is not Base Sepolia test USDC`;
  const asked = Number(c.maxAmountRequired ?? c.amount);
  if (!Number.isFinite(asked) || asked !== priceRaw) return `asked for ${c.maxAmountRequired ?? c.amount}, the listing price is ${priceRaw}`;
  if (priceRaw > HARD.maxPriceRaw) return `price ${priceRaw} is above the ${HARD.maxPriceRaw} ceiling`;
  if (!ADDRESS.test(String(c.payTo ?? ''))) return 'no payee address';
  return null;
}

/** Production payments: an EIP-3009 authorisation, signed only for a challenge that passes challengeRefusal. */
export function testnetSigner(privateKey: string): Signer {
  return {
    async sign(challenge, priceRaw) {
      const refusal = challengeRefusal(challenge, priceRaw);
      if (refusal) throw new Error(`will not sign: ${refusal}`);
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { ethers } = require('ethers');
      // The key is stored with or without its 0x prefix; ethers wants it.
      const wallet = new ethers.Wallet(/^0x/i.test(privateKey) ? privateKey : `0x${privateKey}`);
      const message = {
        from: await wallet.getAddress(), to: challenge.payTo, value: String(priceRaw), validAfter: 0,
        validBefore: Math.floor(Date.now() / 1000) + 3600, nonce: '0x' + crypto.randomBytes(32).toString('hex'),
      };
      const signature = await wallet.signTypedData(
        { name: 'USDC', version: '2', chainId: TESTNET.chainId, verifyingContract: TESTNET.usdc },
        { TransferWithAuthorization: [
          { name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' },
          { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' },
        ] },
        message,
      );
      return Buffer.from(JSON.stringify({ ...message, signature }), 'utf8').toString('base64');
    },
  };
}

// ───────────────────────────── command line ─────────────────────────────

export interface Args {
  mode: 'dry-run' | 'local' | 'production';
  confirmTestnet: boolean;
  planOnly: boolean;
  trades: number;
  badShare: number;
  seed: number;
  scores: 'zero' | 'move';
  localPayments: 'none' | 'simulated' | 'simulated-held';
  types?: string[];
  maxPriceRaw?: number;
  env?: string;
  out?: string;
  verbose: boolean;
  help: boolean;
}

export function parseArgs(argv: string[]): Args {
  const a: Args = { mode: 'dry-run', confirmTestnet: false, planOnly: false, trades: 8, badShare: 0.5, seed: 1, scores: 'zero', localPayments: 'none', verbose: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = () => {
      const next = argv[++i];
      if (next === undefined) throw new Error(`${k} needs a value`);
      return next;
    };
    if (k === '--help' || k === '-h') a.help = true;
    else if (k === '--confirm-testnet') a.confirmTestnet = true;
    else if (k === '--plan-only') a.planOnly = true;
    else if (k === '--verbose') a.verbose = true;
    else if (k === '--mode') a.mode = v() as Args['mode'];
    else if (k === '--trades') a.trades = Number(v());
    else if (k === '--bad-share') a.badShare = Number(v());
    else if (k === '--seed') a.seed = Number(v());
    else if (k === '--scores') a.scores = v() as Args['scores'];
    else if (k === '--local-payments') a.localPayments = v() as Args['localPayments'];
    else if (k === '--types') a.types = v().split(',').map((s) => s.trim()).filter(Boolean);
    else if (k === '--max-price-raw') a.maxPriceRaw = Number(v());
    else if (k === '--env') a.env = v();
    else if (k === '--out') a.out = v();
    else throw new Error(`unknown option ${k}`);
  }
  if (!['dry-run', 'local', 'production'].includes(a.mode)) throw new Error(`--mode must be dry-run, local or production`);
  if (!['zero', 'move'].includes(a.scores)) throw new Error(`--scores must be zero or move`);
  if (!['none', 'simulated', 'simulated-held'].includes(a.localPayments)) throw new Error(`--local-payments must be none, simulated or simulated-held`);
  if (!Number.isFinite(a.trades) || a.trades < 1) throw new Error('--trades must be 1 or more');
  if (!Number.isFinite(a.badShare) || a.badShare < 0 || a.badShare > 1) throw new Error('--bad-share must be between 0 and 1');
  if (a.mode === 'production' && !a.confirmTestnet) {
    throw new Error('production mode is off. It needs both --mode production and --confirm-testnet.');
  }
  return a;
}

const HELP = `market-exercise: a batch of trades between agents, through the real contract routes.

  --mode dry-run|local|production   default dry-run (prints a plan, touches nothing)
  --confirm-testnet                 required with --mode production
  --plan-only                       production: read the roster, print the plan, create nothing
  --trades N                        default 8, ceiling ${HARD.maxTrades}
  --bad-share 0..1                  share of trades that go badly on purpose, default 0.5
  --seed N                          same seed, same plan
  --scores zero|move                production: zero (default) writes score rows of 0; move lets RepID move
  --local-payments MODE             local: none (default, scores move), simulated (paid at escrow, scores
                                    stay 0) or simulated-held (held until delivery; see local-engine.ts)
  --types a,b                       only these service types
  --max-price-raw N                 skip listings above this price; ceiling ${HARD.maxPriceRaw}
  --env PATH                        production: read settings from this .env file
  --out PATH                        also write the report as JSON
  --verbose                         local: show the engine's own log lines
`;

function printPlan(plan: Plan, log: (l: string) => void) {
  for (const t of plan.trades) {
    log(`PLAN ${t.n}: ${t.buyer.agent_name} buys ${t.listing.service_type} from ${t.seller.agent_name} at ${t.listing.base_price_usdc_raw} raw USDC -> ${t.outcome}`);
  }
  log(`PLAN total: ${plan.trades.length} trades, ${plan.totalRaw} raw USDC (${plan.totalRaw / 1_000_000} USDC), ` +
    `${new Set(plan.trades.map((t) => t.buyer.id)).size} buyers, ${new Set(plan.trades.map((t) => t.seller.id)).size} sellers, ` +
    `${new Set(plan.trades.map((t) => t.listing.service_type)).size} service types`);
  for (const n of plan.notes) log(`NOTE ${n}`);
}

function printReport(r: RunReport, log: (l: string) => void) {
  for (const x of r.results) {
    log(`RESULT ${x.n} ${x.as_planned ? 'AS PLANNED' : 'NOT AS PLANNED'} plan=${x.outcome} status=${x.final_status ?? 'none'} contract=${x.contract_id ?? 'none'} [${x.steps.join(' ')}] ${x.note}`);
  }
  log(`CONTRACTS CREATED (${r.contract_ids.length}): ${r.contract_ids.join(' ') || 'none'}`);
  log(`SUMMARY run=${r.run_id} as_planned=${r.as_planned} not_as_planned=${r.not_as_planned} keys_cancelled=${r.keys_revoked} scores=${r.scores}`);
}

export async function main(argv: string[], log: (l: string) => void = (l) => console.log(l)): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (e: any) {
    log(`REFUSED: ${e.message}`);
    return 2;
  }
  if (args.help) {
    log(HELP);
    return 0;
  }
  const runId = `${new Date().toISOString().slice(0, 10)}-${crypto.randomBytes(3).toString('hex')}`;
  const planOpts: PlanOptions = { trades: args.trades, badShare: args.badShare, seed: args.seed, maxPriceRaw: args.maxPriceRaw, types: args.types };
  /* eslint-disable @typescript-eslint/no-var-requires */

  if (args.mode !== 'production') {
    const { createMemoryDb } = require('./memory-store');
    const { seedLocalMarket, injectDb, startLocalEngine } = require('./local-engine');
    const db = createMemoryDb();
    seedLocalMarket(db);
    const plan = planTrades(await loadRoster(db), planOpts);
    printPlan(plan, log);
    if (args.mode === 'dry-run') {
      log('DRY RUN: a synthetic local market. Nothing was started, read or written.');
      return 0;
    }
    injectDb(db);
    const engine = await startLocalEngine({ db, payments: args.localPayments });
    // The engine logs every request and every refused outbound call. Hidden unless --verbose.
    const real = { log: console.log, warn: console.warn, error: console.error };
    let hidden = 0;
    if (!args.verbose) console.log = console.warn = console.error = () => { hidden++; };
    try {
      const report = await runTrades(plan, { baseUrl: engine.baseUrl, db, runId, scores: 'move', signer: simulatedSigner, log });
      Object.assign(console, real);
      if (hidden) log(`(${hidden} engine log lines hidden; --verbose shows them)`);
      printReport(report, log);
      const events = (db.tables.repid_score_events ?? []) as Array<{ event_type: string; delta: number }>;
      const sum = (type: string) => events.filter((e) => e.event_type === type).reduce((n, e) => n + Number(e.delta || 0), 0);
      log(`LOCAL score rows: ${events.length} (SERVICE_FULFILLED total ${sum('SERVICE_FULFILLED')}, SERVICE_SATISFIED total ${sum('SERVICE_SATISFIED')}); requests refused from leaving this machine: ${engine.egress.blocked.length}`);
      if (args.out) require('fs').writeFileSync(args.out, JSON.stringify(report, null, 2));
      return report.not_as_planned === 0 && report.keys_revoked ? 0 : 1;
    } finally {
      Object.assign(console, real);
      await engine.stop();
    }
  }

  // Production. Reached only with --mode production --confirm-testnet.
  if (args.env) require('dotenv').config({ path: args.env });
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  const walletKey = (process.env.BASE_SEPOLIA_PRIVATE_KEY || '').trim();
  if (!url || !serviceKey) {
    log('REFUSED: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed to read the roster and make the run\'s keys.');
    return 2;
  }
  const db = require('@supabase/supabase-js').createClient(url, serviceKey);
  const plan = planTrades(await loadRoster(db), { ...planOpts, types: args.types ?? [...DEFAULT_PRODUCTION_TYPES] });
  printPlan(plan, log);
  if (args.planOnly) {
    log('PLAN ONLY: the roster was read. Nothing was created, no key was made, nothing was signed.');
    return 0;
  }
  if (!walletKey) {
    log('REFUSED: BASE_SEPOLIA_PRIVATE_KEY (the funded Base Sepolia test wallet) is needed to pay.');
    return 2;
  }
  if (!plan.trades.length) return 2;
  const baseUrl = (process.env.ENGINE_BASE_URL || 'https://repid-engine-production.up.railway.app').replace(/\/+$/, '');
  log(`RUN ${runId}: ${plan.trades.length} trades against ${baseUrl}, test USDC on Base Sepolia only, scores=${args.scores}`);
  const report = await runTrades(plan, { baseUrl, db, runId, scores: args.scores, signer: testnetSigner(walletKey), log });
  printReport(report, log);
  if (args.out) require('fs').writeFileSync(args.out, JSON.stringify(report, null, 2));
  return report.not_as_planned === 0 && report.keys_revoked ? 0 : 1;
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.error(`FAILED: ${e?.message ?? e}`);
      process.exit(1);
    },
  );
}
