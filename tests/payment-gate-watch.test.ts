/**
 * PAYMENT_GATE_MODE=shadow (services/payment-gate-watch.ts): what the trust gate would say about a payment.
 * The gate, the owner's signature and the limits are real; the log is captured. The payment route itself is
 * covered in tests/routes/v1/contracts.test.ts.
 */
import { AGENT_ID, PAYEE, harness, iso, signedPolicy } from '../src/kernel/__tests__/fixtures';
import type { GateDeps, OwnerPolicy } from '../src/kernel/types';
import { observePayment, paymentGateMode, paymentRequest, watchPayment, type WatchedPayment } from '../src/services/payment-gate-watch';

const DOLLAR = 1_000_000;
const payment = (over: Partial<WatchedPayment> = {}): WatchedPayment => ({
  contractId: 'c-1', buyerAgentId: AGENT_ID, payTo: PAYEE, amountRaw: String(DOLLAR), chainId: 84532, simulated: false, ...over,
});

let lines: string[];
let errors: string[];
beforeEach(() => {
  lines = [];
  errors = [];
  jest.spyOn(console, 'log').mockImplementation((...a: unknown[]) => void lines.push(a.join(' ')));
  jest.spyOn(console, 'error').mockImplementation((...a: unknown[]) => void errors.push(a.join(' ')));
});
afterEach(() => {
  jest.restoreAllMocks();
  delete process.env['PAYMENT_GATE_MODE'];
});

async function seen(p: WatchedPayment, policy: Partial<OwnerPolicy> | null) {
  const h = harness();
  if (policy) await h.ledger.appendPolicy(await signedPolicy(h.owner, policy), iso);
  const before = (await h.sink.readAll()).length;
  await observePayment(p, async () => h.deps);
  expect((await h.sink.readAll()).length).toBe(before); // asking writes nothing to the ledger
  expect(lines).toHaveLength(1);
  return JSON.parse(lines[0]!.replace(/^\[payment-gate:shadow\] /, '').replace(/ OBSERVED ONLY.*$/, ''));
}

describe('what it writes down', () => {
  it('a payment inside the limits of a signed policy: would allow', async () => {
    expect(await seen(payment(), {})).toMatchObject({ would: 'allow', verdict: 'ALLOW', amount_raw: '1000000', simulated: false, daily_and_total: 'not added up' });
  });

  it.each([
    ['no signed policy', payment(), null],
    ['over the per-payment limit', payment({ amountRaw: String(DOLLAR + 1) }), {}],
    ['a seller the owner did not list', payment({ payTo: '0x00000000000000000000000000000000000000b2' }), {}],
    ['a policy that does not allow spending', payment(), { actions: ['tool'] }],
    ['an amount that is not a number', payment({ amountRaw: 'undefined' }), {}],
    ['no buyer on the contract', payment({ buyerAgentId: '' }), {}],
  ] as Array<[string, WatchedPayment, Partial<OwnerPolicy> | null]>)('%s: would refuse, with a reason', async (_why, p, policy) => {
    const out = await seen(p, policy);
    expect(out.would).toBe('refuse');
    expect(out.reasons.length).toBeGreaterThan(0);
  });

  it('two equal payments on different contracts are different calls', () => {
    expect(paymentRequest(payment()).args_hash).not.toBe(paymentRequest(payment({ contractId: 'c-2' })).args_hash);
  });
});

describe('it never touches the payment', () => {
  it('off by default: the gate is not even loaded', async () => {
    const deps = jest.fn();
    watchPayment(payment(), deps);
    await new Promise((r) => setTimeout(r, 20));
    expect(deps).not.toHaveBeenCalled();
    expect([...lines, ...errors]).toEqual([]);
  });

  it('returns before the gate is asked, even if the gate never answers', async () => {
    process.env['PAYMENT_GATE_MODE'] = 'shadow';
    const deps = jest.fn(() => new Promise<GateDeps>(() => undefined));
    expect(watchPayment(payment(), deps)).toBeUndefined();
    expect(deps).not.toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, 20));
    expect(deps).toHaveBeenCalledTimes(1);
  });

  it('a gate that fails is logged and goes no further', async () => {
    await expect(observePayment(payment(), async () => { throw new Error('ledger down'); })).resolves.toBeUndefined();
    expect(errors.join(' ')).toContain('payment unaffected');
    expect(errors.join(' ')).toContain('ledger down');
  });

  it("a word like 'enforce' only watches, and says so", () => {
    process.env['PAYMENT_GATE_MODE'] = 'enforce';
    expect(paymentGateMode()).toBe('shadow');
    expect(errors.join(' ')).toContain('nothing is blocked');
  });
});
