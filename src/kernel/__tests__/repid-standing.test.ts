/**
 * Earned standing in the trust gate (KERNEL_REPID_ENABLED). The properties that matter: it can only
 * refuse, never permit; a score that cannot be read blocks; and with the switch off nothing changes.
 * Scores and tiers here are synthetic, shaped like public.repid_permissions.
 */
import { NETWORKS } from '../../config/network';
import { defaultDeps } from '../../routes/kernel';
import { REPID_ENFORCED_CHECK } from '../decide';
import { dryDecision, reserveDecision, runUnderKernel } from '../gate';
import { receiptHash, validateReceipt } from '../receipt';
import { isUsdc, makeRepidLookup, standingOf, usdcToRaw } from '../repid-standing';
import type { GateDeps, HalEvidence, KernelReceipt, RepidLookup, RepidState } from '../types';
import { harness, iso, postRequest, signedPolicy, spendRequest } from './fixtures';

const TIERS = [
  { tier_name: 'PROBATIONARY', min_repid: 0, max_repid: 499.99, permissions: { max_autonomous_spend_usdc: 0 } },
  { tier_name: 'EARNING', min_repid: 500, max_repid: 999.99, permissions: { max_autonomous_spend_usdc: 0.5 } },
  { tier_name: 'ESTABLISHED', min_repid: 1000, max_repid: 4999.99, permissions: { max_autonomous_spend_usdc: 5 } },
];
const tierFor = (score: unknown) => TIERS.find((t) => typeof score === 'number' && score >= t.min_repid && score <= t.max_repid)?.tier_name ?? 'ESTABLISHED';
const at = (score: unknown, stored: unknown = tierFor(score)): RepidLookup => async (req) => standingOf(score, stored, TIERS, req);
const codes = (r: { reasons: Array<{ code: string }> }) => r.reasons.map((x) => x.code);
const halPass = async (): Promise<HalEvidence> => ({
  verdict: 'PASS', method: 'hal-fact-check/cross-llm-quorum', settled_by: null, grounded: false, same_domain: false,
  votes: [{ family: 'a', verdict: 'PASS' }, { family: 'b', verdict: 'PASS' }],
});

async function run(request: unknown, over: Partial<GateDeps>, policy = {}) {
  const h = harness(over);
  await h.ledger.appendPolicy(await signedPolicy(h.owner, { per_tx_raw: '100000000', daily_raw: '100000000', total_raw: '100000000', ...policy }), iso);
  const tool = jest.fn(async () => 'ran');
  return { h, tool, out: await runUnderKernel(request, tool, h.deps) };
}

describe('a spend is held to the tier the agent has earned, under the owner limit', () => {
  it.each([
    ['at the allowance', 700, 500_000, 'ALLOW', null],
    ['one unit over it', 700, 500_001, 'DENY', 'repid_spend_limit'],
    ['a higher tier allows the same amount', 1000, 500_001, 'ALLOW', null],
    ['the lowest tier spends nothing unattended', 499, 1, 'DENY', 'repid_too_low'],
  ])('%s', async (_n, score, amount, verdict, code) => {
    const { out, tool } = await run(spendRequest({ amount_raw: amount }), { repidLookup: at(score) });
    expect(out.verdict).toBe(verdict);
    expect(tool).toHaveBeenCalledTimes(verdict === 'ALLOW' ? 1 : 0);
    if (code) expect(codes(out)).toContain(code);
  });

  it('a high score never buys more than the owner signed', async () => {
    const { out, tool } = await run(spendRequest({ amount_raw: 20_000 }), { repidLookup: at(4000) }, { per_tx_raw: '10000' });
    expect(out.verdict).toBe('DENY');
    expect(codes(out)).toEqual(['spend_limit_exceeded']);
    expect(tool).not.toHaveBeenCalled();
  });

  it('the lower of the score and the stored tier decides, in both directions', async () => {
    for (const lookup of [at(4000, 'EARNING'), at(700, 'ESTABLISHED')]) {
      const { out } = await run(spendRequest({ amount_raw: 500_001 }), { repidLookup: lookup });
      expect([out.verdict, codes(out)]).toEqual(['DENY', ['repid_spend_limit']]);
    }
  });

  it.each([null, 'WETH', NETWORKS['base']!.contracts.usdc])('an asset not known to be USDC on this chain (%s) is NOT_CHECKED, not compared', async (asset) => {
    const { out, tool } = await run(spendRequest({ asset }), { repidLookup: at(4000) }); // the request is on Base Sepolia
    expect(out.verdict).toBe('NOT_CHECKED');
    expect(codes(out)).toContain('repid_not_checked');
    expect(tool).not.toHaveBeenCalled();
  });

  it('a reserving /decide holds the same line and writes nothing on a refusal', async () => {
    const h = harness({ repidLookup: at(700) });
    await h.ledger.appendPolicy(await signedPolicy(h.owner), iso);
    const out = await reserveDecision(spendRequest({ amount_raw: 900_000 }), h.deps);
    expect(out).toMatchObject({ verdict: 'DENY', persisted: false });
    expect(h.sink.records.filter((r) => r.kind === 'receipt')).toHaveLength(0);
  });
});

describe('a post needs standing as well as HAL', () => {
  it('HAL passes it, the lowest tier still may not post unattended', async () => {
    const low = await run(postRequest(), { halCheck: halPass, repidLookup: at(100) });
    expect([low.out.verdict, codes(low.out)]).toEqual(['DENY', ['repid_too_low']]);
    expect(low.tool).not.toHaveBeenCalled();
    const ok = await run(postRequest(), { halCheck: halPass, repidLookup: at(500) });
    expect(ok.out.verdict).toBe('ALLOW');
  });
  it('a good score does not stand in for HAL', async () => {
    const { out } = await run(postRequest(), { repidLookup: at(4000) });
    expect([out.verdict, codes(out)]).toEqual(['NOT_CHECKED', ['hal_not_checked']]);
  });
});

describe('a score that cannot be read blocks', () => {
  const broken: Array<[string, RepidLookup]> = [
    ['the lookup throws', async () => { throw new Error('down'); }],
    ['no score', at(null)], ['a text score', at('4000')], ['NaN', at(NaN)], ['a negative score', at(-1)],
    ['above every tier', at(5000)], ['no stored tier', at(4000, null)], ['a stored tier nobody defined', at(4000, 'GOLD')],
    ['no tier table', async (r) => standingOf(4000, 'ESTABLISHED', null, r)],
    ['two tiers claim it', async (r) => standingOf(4000, 'ESTABLISHED', [...TIERS, TIERS[2]], r)],
    ['the tier has no allowance', async (r) => standingOf(4000, 'ESTABLISHED', [{ ...TIERS[2], permissions: {} }], r)],
    ['the lookup tries to switch itself off', async () => ({ state: 'not_enforced' }) as RepidState],
  ];
  it.each(broken)('%s', async (_n, repidLookup) => {
    const { out, tool } = await run(spendRequest(), { repidLookup });
    expect(out.verdict).toBe('NOT_CHECKED');
    expect(codes(out)).toContain('repid_not_checked');
    expect(tool).not.toHaveBeenCalled();
  });
});

describe('the switch', () => {
  const saved = process.env['KERNEL_REPID_ENABLED'];
  afterEach(() => { if (saved === undefined) delete process.env['KERNEL_REPID_ENABLED']; else process.env['KERNEL_REPID_ENABLED'] = saved; });

  it('off (unset, or anything but "true") wires nothing; "true" wires the lookup', () => {
    for (const v of [undefined, '', '1', 'on', 'false']) {
      if (v === undefined) delete process.env['KERNEL_REPID_ENABLED']; else process.env['KERNEL_REPID_ENABLED'] = v;
      expect(defaultDeps().repidLookup).toBeUndefined();
    }
    process.env['KERNEL_REPID_ENABLED'] = 'true';
    expect(typeof defaultDeps().repidLookup).toBe('function');
  });

  it('off, no receipt mentions RepID', async () => {
    const { out } = await run(spendRequest(), {});
    expect(out.verdict).toBe('ALLOW');
    expect(JSON.stringify(out.final_receipt)).not.toMatch(/repid/i);
  });
});

describe('the receipt', () => {
  const reseal = (r: KernelReceipt): KernelReceipt => ({ ...r, header: { ...r.header, receipt_hash: receiptHash(r) } });

  it('an ALLOW under enforcement validates, and one with a standing row stripped does not', async () => {
    const { out } = await run(spendRequest(), { repidLookup: at(700) });
    const good = out.decision_receipt!;
    expect(validateReceipt(good)).toEqual({ ok: true });
    for (const name of ['repid_standing', 'repid_spend_limit']) {
      expect(good.decision.checks.map((c) => c.name)).toContain(name);
      const cut = reseal({ ...good, decision: { ...good.decision, checks: good.decision.checks.filter((c) => c.name !== name) } });
      expect(validateReceipt(cut).ok).toBe(false);
    }
    expect(good.decision.checks.map((c) => c.name)).toContain(REPID_ENFORCED_CHECK);
  });

  it('a refusal previews a valid receipt too', async () => {
    const h = harness({ repidLookup: at(100) });
    await h.ledger.appendPolicy(await signedPolicy(h.owner), iso);
    const out = await dryDecision(spendRequest(), h.deps);
    if ('malformed' in out) throw new Error('unexpected');
    expect(out.verdict).toBe('DENY');
    expect(validateReceipt(out.receipt_preview)).toEqual({ ok: true });
  });
});

describe('the lookup over the two tables', () => {
  type Answer = { data: unknown; error: unknown };
  const client = (agents: Answer, tiers: Answer) => {
    const seen: string[] = [];
    const q = (a: Answer) => { const c: any = { select: () => c, eq: (k: string, v: string) => { seen.push(`${k}=${v}`); return c; }, limit: () => c, abortSignal: async () => a }; return c; };
    return { seen, db: { from: (t: string) => q(t === 'repid_agents' ? agents : tiers) } as never };
  };
  const ok = (data: unknown): Answer => ({ data, error: null });
  const req = spendRequest() as never;

  it('reads the score by exact agent id and the allowance from the tier row', async () => {
    const c = client(ok([{ current_repid: 700, tier: 'EARNING' }]), ok(TIERS));
    expect(await makeRepidLookup(c.db)(req)).toEqual({ state: 'ok', score: 700, tier: 'EARNING', may_act: true, max_spend_raw: '500000' });
    expect(c.seen).toEqual([`id=${spendRequest().agent.agent_id}`]);
  });
  it.each([
    ['an unknown agent', ok([]), ok(TIERS)],
    ['a failed score read', { data: null, error: { message: 'x' } }, ok(TIERS)],
    ['a failed tier read', ok([{ current_repid: 700, tier: 'EARNING' }]), { data: null, error: { message: 'x' } }],
  ])('%s is not_checked', async (_n, a, t) => {
    expect((await makeRepidLookup(client(a, t).db)(req)).state).toBe('not_checked');
  });
});

it('amounts and assets', () => {
  expect([usdcToRaw(0), usdcToRaw(0.5), usdcToRaw(250), usdcToRaw(0.0000001), usdcToRaw(-1), usdcToRaw('5'), usdcToRaw(Infinity)]).toEqual(['0', '500000', '250000000', null, null, null, null]);
  expect([isUsdc('usdc', null), isUsdc(NETWORKS['base-sepolia']!.contracts.usdc.toUpperCase().replace('0X', '0x'), 84532), isUsdc(null, 84532)]).toEqual([true, true, false]);
});
