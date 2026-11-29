/**
 * The market exercise's own rules: what it plans, what it refuses, and what a dry run touches.
 * Running a plan through the contract routes is tested in tests/e2e/a2a-buy-sell-dispute.test.ts.
 */
import { randomBytes } from 'crypto';
import { ethers } from 'ethers';
import {
  HARD,
  TESTNET,
  canTrade,
  challengeRefusal,
  main,
  parseArgs,
  planTrades,
  testnetSigner,
  type AgentRow,
  type Listing,
  type Roster,
} from '../scripts/a2a/market-exercise';

const addr = (c: string, i: number) => '0x' + c.repeat(39) + i.toString(16);
const agent = (i: number, over: Partial<AgentRow> = {}): AgentRow => ({
  id: `agent-${i}`, agent_name: `a${i}`, current_repid: 1000, wallet_address: addr('a', i), conservator_address: addr('c', 1), ...over,
});
const listing = (i: number, seller: number, type: string, over: Partial<Listing> = {}): Listing => ({
  id: `listing-${i}`, provider_agent_id: `agent-${seller}`, service_type: type, base_price_usdc_raw: 100_000, min_repid_to_purchase: 0, ...over,
});
const roster = (): Roster => ({
  agents: [1, 2, 3, 4, 5].map((i) => agent(i)),
  listings: [listing(1, 1, 'verification'), listing(2, 2, 'verification'), listing(3, 3, 'fact_check'), listing(4, 4, 'cross_validation')],
});

describe('planTrades', () => {
  it('gives the same plan for the same seed, and a different one for another seed', () => {
    const a = planTrades(roster(), { trades: 12, badShare: 0.5, seed: 4 });
    const b = planTrades(roster(), { trades: 12, badShare: 0.5, seed: 4 });
    const c = planTrades(roster(), { trades: 12, badShare: 0.5, seed: 5 });
    const shape = (p: typeof a) => p.trades.map((t) => `${t.buyer.id}>${t.seller.id}:${t.listing.id}:${t.outcome}`);
    expect(shape(a)).toEqual(shape(b));
    expect(shape(a)).not.toEqual(shape(c));
  });

  it('uses several buyers, sellers and service types, and never sells an agent its own listing', () => {
    const p = planTrades(roster(), { trades: 12, badShare: 0.5, seed: 1 });
    expect(p.trades).toHaveLength(12);
    expect(new Set(p.trades.map((t) => t.buyer.id)).size).toBeGreaterThanOrEqual(3);
    expect(new Set(p.trades.map((t) => t.seller.id)).size).toBe(4);
    expect(new Set(p.trades.map((t) => t.listing.service_type)).size).toBe(3);
    for (const t of p.trades) {
      expect(t.buyer.id).not.toBe(t.seller.id);
      expect(t.seller.id).toBe(t.listing.provider_agent_id);
    }
  });

  it('makes the asked share of trades go badly, spread over the four kinds', () => {
    const p = planTrades(roster(), { trades: 12, badShare: 0.5, seed: 1 });
    const count = (o: string) => p.trades.filter((t) => t.outcome === o).length;
    expect(count('good')).toBe(6);
    expect(['unsatisfied', 'disputed', 'not_delivered', 'late'].map(count)).toEqual([2, 2, 1, 1]);
    expect(planTrades(roster(), { trades: 6, badShare: 0, seed: 1 }).trades.every((t) => t.outcome === 'good')).toBe(true);
  });

  it('never plans more trades than the ceiling, whatever is asked', () => {
    const p = planTrades(roster(), { trades: 500, badShare: 0.5, seed: 1 });
    expect(p.trades.length).toBeLessThanOrEqual(HARD.maxTrades);
    expect(p.notes.join(' ')).toContain(`the ceiling is ${HARD.maxTrades}`);
  });

  it('never plans more money than the run ceiling', () => {
    const r = roster();
    for (const l of r.listings) l.base_price_usdc_raw = HARD.maxPriceRaw;
    const p = planTrades(r, { trades: HARD.maxTrades, badShare: 0, seed: 1 });
    expect(p.totalRaw).toBeLessThanOrEqual(HARD.maxTotalRaw);
    expect(p.trades.length).toBe(HARD.maxTotalRaw / HARD.maxPriceRaw);
    expect(p.notes.join(' ')).toContain('run ceiling');
  });

  it('leaves out a listing priced above the per-trade ceiling, and a flag cannot raise that ceiling', () => {
    const r = roster();
    r.listings[0]!.base_price_usdc_raw = HARD.maxPriceRaw + 1;
    const p = planTrades(r, { trades: 12, badShare: 0, seed: 1, maxPriceRaw: HARD.maxPriceRaw * 100 });
    expect(p.trades.some((t) => t.listing.id === 'listing-1')).toBe(false);
    expect(p.trades.every((t) => t.listing.base_price_usdc_raw <= HARD.maxPriceRaw)).toBe(true);
  });

  it('leaves out an agent with no payout wallet or nobody who answers for it, as buyer and as seller', () => {
    const r = roster();
    r.agents[0] = agent(1, { wallet_address: null });
    r.agents[4] = agent(5, { conservator_address: null });
    const p = planTrades(r, { trades: 12, badShare: 0, seed: 1 });
    const used = new Set(p.trades.flatMap((t) => [t.buyer.id, t.seller.id]));
    expect(used.has('agent-1')).toBe(false);
    expect(used.has('agent-5')).toBe(false);
    expect(p.trades.length).toBeGreaterThan(0);
  });

  it('does not let an agent buy a listing whose minimum RepID it is under', () => {
    const r = roster();
    for (const l of r.listings) l.min_repid_to_purchase = 1500;
    r.agents[4] = agent(5, { current_repid: 2000 });
    const p = planTrades(r, { trades: 8, badShare: 0, seed: 1 });
    expect(p.trades.length).toBeGreaterThan(0);
    expect(p.trades.every((t) => t.buyer.id === 'agent-5')).toBe(true);
  });

  it('assumeReady plans with agents whose readiness is unknown, which is all a card-built roster can do', () => {
    const r = roster();
    r.agents[0] = agent(1, { wallet_address: undefined, conservator_address: undefined });
    expect(planTrades(r, { trades: 12, badShare: 0, seed: 1 }).trades.some((t) => t.seller.id === 'agent-1' || t.buyer.id === 'agent-1')).toBe(false);
    const p = planTrades(r, { trades: 12, badShare: 0, seed: 1, assumeReady: true });
    expect(p.trades.some((t) => t.seller.id === 'agent-1')).toBe(true);
    expect(p.trades.every((t) => t.buyer.id !== t.seller.id)).toBe(true);
    expect(p.totalRaw).toBeLessThanOrEqual(HARD.maxTotalRaw);
  });

  it('plans nothing, and says why, when there is nobody to trade with', () => {
    const p = planTrades({ agents: [agent(1)], listings: [listing(1, 1, 'verification')] }, { trades: 4, badShare: 0, seed: 1 });
    expect(p.trades).toEqual([]);
    expect(p.notes.join(' ')).toContain('nothing to trade');
  });
});

describe('canTrade', () => {
  it('needs a payout wallet and a custodian that is not the agent itself', () => {
    expect(canTrade(agent(1))).toBe(true);
    expect(canTrade(agent(1, { wallet_address: '0x' + '0'.repeat(40) }))).toBe(false);
    expect(canTrade(agent(1, { conservator_address: addr('a', 1) }))).toBe(false);
    expect(canTrade(agent(1, { wallet_address: 'not-an-address' }))).toBe(false);
  });
});

describe('challengeRefusal: what the production signer will and will not sign', () => {
  const ok = { network: TESTNET.network, asset: TESTNET.usdc, maxAmountRequired: '100000', payTo: addr('a', 2) };

  it('signs a Base Sepolia test-USDC challenge for exactly the listed price', () => {
    expect(challengeRefusal(ok, 100_000)).toBeNull();
    expect(challengeRefusal({ ...ok, network: `eip155:${TESTNET.chainId}` }, 100_000)).toBeNull();
  });

  it.each([
    ['another network', { ...ok, network: 'base' }, 100_000, 'not Base Sepolia'],
    ['mainnet by chain id', { ...ok, network: 'eip155:8453' }, 100_000, 'not Base Sepolia'],
    ['another asset', { ...ok, asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' }, 100_000, 'not Base Sepolia test USDC'],
    ['a larger amount than the listing', { ...ok, maxAmountRequired: '100001' }, 100_000, 'the listing price is 100000'],
    ['a price above the ceiling', { ...ok, maxAmountRequired: String(HARD.maxPriceRaw + 1) }, HARD.maxPriceRaw + 1, 'ceiling'],
    ['no payee', { ...ok, payTo: undefined }, 100_000, 'no payee'],
    ['no challenge at all', undefined, 100_000, 'not Base Sepolia'],
  ])('refuses %s', (_name, challenge, price, why) => {
    expect(challengeRefusal(challenge as any, price as number)).toContain(why);
  });
});

describe('testnetSigner', () => {
  // A key made here, for this test only. It holds nothing and is never sent anywhere.
  const bare = randomBytes(32).toString('hex');
  const ok = { network: TESTNET.network, asset: TESTNET.usdc, maxAmountRequired: '100000', payTo: addr('a', 2) };

  it.each([['without', bare], ['with', `0x${bare}`]])('signs for the listed price %s a 0x prefix on the key, and the signature recovers to that wallet', async (_n, key) => {
    const header = await testnetSigner(key).sign(ok, 100_000);
    const auth = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
    expect(auth).toMatchObject({ to: ok.payTo, value: '100000', validAfter: 0 });
    expect(auth.validBefore).toBeGreaterThan(Math.floor(Date.now() / 1000));
    const { signature, ...message } = auth;
    const signer = ethers.verifyTypedData(
      { name: 'USDC', version: '2', chainId: TESTNET.chainId, verifyingContract: TESTNET.usdc },
      { TransferWithAuthorization: [
        { name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' },
        { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' },
      ] },
      message,
      signature,
    );
    expect(signer).toBe(new ethers.Wallet(`0x${bare}`).address);
    expect(signer).toBe(auth.from);
  });

  it('signs nothing for a challenge on another network', async () => {
    await expect(testnetSigner(bare).sign({ ...ok, network: 'base' }, 100_000)).rejects.toThrow(/will not sign: network 'base' is not Base Sepolia/);
  });
});

describe('parseArgs and main', () => {
  it('defaults to a dry run', () => {
    expect(parseArgs([])).toMatchObject({ mode: 'dry-run', scores: 'zero', confirmTestnet: false });
  });

  it('refuses production mode unless both flags are passed', () => {
    expect(() => parseArgs(['--mode', 'production'])).toThrow(/production mode is off/);
    expect(parseArgs(['--confirm-testnet']).mode).toBe('dry-run');
    expect(parseArgs(['--mode', 'production', '--confirm-testnet']).mode).toBe('production');
  });

  it('finds sellers through the engine catalog unless told to read agent cards', () => {
    expect(parseArgs([]).discovery).toBe('contracts');
    expect(parseArgs(['--discovery', 'cards']).discovery).toBe('cards');
    expect(parseArgs(['--mode', 'local', '--discovery', 'both']).discovery).toBe('both');
    expect(() => parseArgs(['--discovery', 'registry'])).toThrow(/--discovery must be/);
    expect(() => parseArgs(['--mode', 'production', '--confirm-testnet', '--discovery', 'both'])).toThrow(/run each arm on its own/);
  });

  it('exits 2 without doing anything when refused', async () => {
    const lines: string[] = [];
    expect(await main(['--mode', 'production'], (l) => lines.push(l))).toBe(2);
    expect(await main(['--trades', '0'], (l) => lines.push(l))).toBe(2);
    expect(await main(['--nonsense'], (l) => lines.push(l))).toBe(2);
    expect(lines.every((l) => l.startsWith('REFUSED'))).toBe(true);
  });

  it('a dry run prints a plan and makes no request at all', async () => {
    const realFetch = globalThis.fetch;
    const calls: unknown[] = [];
    (globalThis as any).fetch = (...a: unknown[]) => {
      calls.push(a);
      return Promise.reject(new Error('a dry run must not make a request'));
    };
    try {
      const lines: string[] = [];
      expect(await main(['--seed', '7'], (l) => lines.push(l))).toBe(0);
      expect(lines.filter((l) => l.startsWith('PLAN ')).length).toBe(9); // 8 trades and the total
      expect(lines[lines.length - 1]).toContain('DRY RUN');
      expect(lines.some((l) => l.startsWith('CONTRACT '))).toBe(false);
      expect(calls).toHaveLength(0);
    } finally {
      (globalThis as any).fetch = realFetch;
    }
  });
});
