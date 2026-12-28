/**
 * PAYMENT_GATE_MODE — ask the trust gate about a payment, and only write down what it said.
 *
 * WHY. The trust gate (kernel/gate.ts) weighs a call against the owner's signed policy. Before it may decide
 * payments, we need to know what it would say about the real ones. This asks it, next to the escrow step, and
 * logs the answer as one `[payment-gate:shadow]` line. It BLOCKS NOTHING: the payment does not wait for it,
 * and no answer, error or delay here reaches the payment.
 *
 *   unset | 'off'  nothing is asked, nothing is loaded.
 *   'shadow'       asked and logged.
 *   anything else  shadow, and says so loudly. There is no enforcing mode yet, and a word that looks like one
 *                  must not leave an operator believing payments are being held to it.
 *
 * IT ASKS THE DRY WAY (`dryDecision`): nothing is written to the kernel ledger and no budget is reserved. So
 * the per-payment limit, the payee and the expiry are weighed for real, but the daily and total limits are
 * weighed only against what the ledger already holds: payments seen here are never added up. The log line
 * says so (`daily_and_total: "not added up"`), because reading it otherwise would overstate the check.
 */
import { dryDecision } from '../kernel/gate';
import { hashArgs } from '../kernel/receipt';
import type { GateDeps, KernelRequest } from '../kernel/types';

export type PaymentGateMode = 'off' | 'shadow';

export function paymentGateMode(): PaymentGateMode {
  const raw = (process.env['PAYMENT_GATE_MODE'] ?? '').trim().toLowerCase();
  if (raw === '' || raw === 'off') return 'off';
  if (raw !== 'shadow') console.error(`[payment-gate] PAYMENT_GATE_MODE=${JSON.stringify(raw)} is not off|shadow. Payments are only WATCHED; nothing is blocked.`);
  return 'shadow';
}

export interface WatchedPayment {
  contractId: string;
  buyerAgentId: string;
  payTo: string;
  /** USDC in raw units (6 decimals), as the contract states it. */
  amountRaw: string;
  chainId: number;
  simulated: boolean;
}

/** The payment as the gate is asked about it. The contract is what makes two equal payments different calls. */
export function paymentRequest(p: WatchedPayment): KernelRequest {
  return {
    // The contract row holds the buyer's id only. The name is a label in the gate; nothing is decided on it.
    agent: { agent_id: p.buyerAgentId, agent_name: p.buyerAgentId },
    tool: { name: 'x402.pay', class: 'spend' },
    origin: 'contracts/escrow',
    args_hash: hashArgs({ contract_id: p.contractId, pay_to: p.payTo, amount_raw: p.amountRaw, chain_id: p.chainId }),
    amount_raw: p.amountRaw,
    payee: p.payTo,
    asset: 'USDC',
    chain_id: p.chainId,
  };
}

/** The live router's own deps, so a policy signed a second ago is seen here too. Loaded only when watching. */
async function liveDeps(): Promise<GateDeps> {
  return (require('../routes/kernel') as typeof import('../routes/kernel')).liveKernelDeps;
}

/** Ask and log. Exported for tests; callers on a payment path use `watchPayment`, which never waits. */
export async function observePayment(p: WatchedPayment, deps: () => Promise<GateDeps> = liveDeps): Promise<void> {
  try {
    const out = await dryDecision(paymentRequest(p), await deps());
    const [verdict, reasons] = 'malformed' in out ? (['DENY', out.malformed] as const) : ([out.verdict, out.reasons] as const);
    console.log(
      `[payment-gate:shadow] ${JSON.stringify({
        would: verdict === 'ALLOW' ? 'allow' : 'refuse',
        verdict,
        reasons: reasons.map((r) => r.code),
        contract: p.contractId,
        agent: p.buyerAgentId,
        amount_raw: p.amountRaw,
        simulated: p.simulated,
        daily_and_total: 'not added up',
      })} OBSERVED ONLY, the payment proceeds`,
    );
  } catch (e) {
    console.error(`[payment-gate:shadow] could not ask the gate about contract ${p.contractId} (payment unaffected): ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Fire and forget: returns at once, never throws, and does nothing at all unless PAYMENT_GATE_MODE is set. */
export function watchPayment(p: WatchedPayment, deps?: () => Promise<GateDeps>): void {
  if (paymentGateMode() === 'off') return;
  setImmediate(() => void observePayment(p, deps));
}
