/**
 * The payment kill switch stops a payment at the facilitator call itself.
 *
 * Until 2026-12-27 `cb_disable_x402_settlements` was read by two files only, so a release on delivery, an
 * escrow settlement and the paid inbound route went on paying with the switch tripped. Every one of them
 * calls x402Facilitator.settlePayment, so that is where the switch is checked now.
 *
 * No network: fetch is replaced, and the test counts what would have been sent.
 */
jest.mock('../../src/services/x402-outbound-client', () => ({
  resolveAndVerifyDomain: jest.fn(async (asset: string, chainId: number) => ({
    name: 'USDC', version: '2', chainId, verifyingContract: asset, domainSeparator: '0x'.padEnd(66, '0'), verifiedAt: 0,
  })),
}));

import { __setBreakerRead, type BreakerRead } from '../../src/middleware/circuit-breaker';
import { x402Facilitator, type PaymentRequirements } from '../../src/services/x402-facilitator';

const requirements: PaymentRequirements = {
  scheme: 'exact',
  network: 'base-sepolia',
  maxAmountRequired: '1000000',
  asset: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
  payTo: '0x000000000000000000000000000000000000dEaD',
  resource: '/api/v1/test',
  mimeType: 'application/json',
  maxTimeoutSeconds: 3600,
};
const header = Buffer.from(JSON.stringify({
  signature: '0x' + '11'.repeat(65),
  authorization: { from: '0x000000000000000000000000000000000000bEEF', to: requirements.payTo, value: '1000000', validAfter: '0', validBefore: '9999999999', nonce: '0x' + '00'.repeat(32) },
})).toString('base64');

const CLOSED: BreakerRead = async () => ({ data: { value: 'false' }, error: null });
const TRIPPED: BreakerRead = async (k) => ({ data: { value: String(k === 'cb_disable_x402_settlements') }, error: null });
const UNREADABLE: BreakerRead = async () => ({ data: null, error: { message: 'mock: db down' } });

const realFetch = global.fetch;
let sent: string[];
beforeEach(() => {
  sent = [];
  global.fetch = (async (url: unknown) => {
    sent.push(String(url));
    const body = { success: true, transaction: '0x' + 'ab'.repeat(32), txHash: '0x' + 'ab'.repeat(32), network: 'base-sepolia' };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  }) as never;
  for (const m of ['log', 'warn', 'error'] as const) jest.spyOn(console, m).mockImplementation(() => undefined);
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
  __setBreakerRead(CLOSED);
});

it('switch closed: the payment is sent, once', async () => {
  __setBreakerRead(CLOSED);
  const r = await x402Facilitator.settlePayment(header, requirements);
  expect(r.txHash).toMatch(/^0x/);
  expect(sent.filter((u) => u.endsWith('/settle'))).toHaveLength(1);
});

it('switch tripped: refused, and nothing is sent', async () => {
  __setBreakerRead(TRIPPED);
  await expect(x402Facilitator.settlePayment(header, requirements)).rejects.toThrow(/circuit_breaker_open: cb_disable_x402_settlements/);
  expect(sent).toEqual([]);
});

it('switch unreadable: refused, and nothing is sent', async () => {
  __setBreakerRead(UNREADABLE);
  await expect(x402Facilitator.settlePayment(header, requirements)).rejects.toThrow(/circuit_breaker_unreadable/);
  expect(sent).toEqual([]);
});
