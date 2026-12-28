/**
 * The list of allowed tools (kernel/tool-list.ts), asked tool by tool: every listed tool under every class,
 * once with the list alone and once with HAL answering too. The list, the owner's signature and the gate are
 * real; HAL's answer is a stand-in that passes everything, so nothing here is refused by HAL's opinion.
 *
 *   npx jest src/kernel/__tests__/tool-list.test.ts
 */
import { classifyProhibitedCapability, createCapabilityRegistry } from '../capability-registry';
import { dryDecision, runUnderKernel } from '../gate';
import { POLICY_DOMAIN_V2, POLICY_TYPES_V2, parseSignedPolicy, policyTypedValueV2 } from '../policy';
import { AWAITING_OWNER, LISTED_TOOLS, registerListedTools } from '../tool-list';
import { TOOL_CLASSES, type GateDeps, type OwnerPolicy, type ToolClass } from '../types';
import { AGENT_ID, NOW_S, PAYEE, harness, iso, postRequest, spendRequest } from './fixtures';

const NAMES = LISTED_TOOLS.map((t) => t.name);
const vote = (family: string) => ({ family, verdict: 'PASS' as const });
const halPasses: GateDeps['halCheck'] = async () => ({
  verdict: 'PASS', method: 'fact-check', votes: [vote('a'), vote('b')], settled_by: null, grounded: false, same_domain: false,
});

async function gate(signs: string[], over: Partial<GateDeps> = {}) {
  const h = harness({ capabilityRegistry: registerListedTools(createCapabilityRegistry()), ...over });
  const policy: OwnerPolicy = {
    subject: AGENT_ID, owner: h.owner.address, actions: ['spend', 'post', 'tool'], payees: [PAYEE],
    per_tx_raw: '1000000', daily_raw: '5000000', total_raw: '20000000', expires_at: NOW_S + 3600, nonce: '1', authorized_impl_hashes: signs,
  };
  const signature = await h.owner.signTypedData(POLICY_DOMAIN_V2, POLICY_TYPES_V2, policyTypedValueV2(policy));
  await h.ledger.appendPolicy({ policy, signature }, iso);
  return { ...h, signed: { policy, signature } };
}
/** A request that is in order for its class, so only the tool check can refuse it. */
const call = (name: string, cls: ToolClass) => ({ ...(cls === 'spend' ? spendRequest() : postRequest()), tool: { name, class: cls } });

async function decide(deps: GateDeps, name: string, cls: ToolClass) {
  const out = await dryDecision(call(name, cls), deps);
  if ('malformed' in out) throw new Error(JSON.stringify(out.malformed));
  return { verdict: out.verdict, codes: out.reasons.map((r) => r.code as string) };
}

describe('what is on the list', () => {
  it('every name can be signed by an owner, and none is a prohibited capability', async () => {
    const { signed } = await gate(NAMES);
    expect(parseSignedPolicy(signed)).toMatchObject({ ok: true });
    for (const n of NAMES) expect({ n, prohibited: classifyProhibitedCapability(n) }).toEqual({ n, prohibited: null });
  });

  it('nothing waiting for a decision is also on the list', () => {
    expect(NAMES.filter((n) => n in AWAITING_OWNER)).toEqual([]);
  });

  it('the payment tools are exactly these; adding or relabelling one is a decision, not an edit', () => {
    expect(LISTED_TOOLS.filter((t) => t.toolClass === 'spend').map((t) => t.name)).toEqual(['x402.pay', 'agent.spend']);
    expect(LISTED_TOOLS.filter((t) => t.toolClass === 'post').map((t) => t.name)).toEqual(['social.draft']);
  });
});

describe.each([
  ['the list alone', undefined],
  ['the list with HAL', halPasses],
] as const)('%s', (_label, halCheck) => {
  const over = halCheck ? { halCheck } : {};

  it.each(LISTED_TOOLS.map((t) => [t.name, t] as const))('%s passes under its own class and is refused under any other', async (name, t) => {
    const { deps } = await gate(NAMES, over);
    for (const cls of TOOL_CLASSES) {
      const { verdict, codes } = await decide(deps, name, cls);
      if (cls !== t.toolClass) {
        expect({ cls, verdict }).toEqual({ cls, verdict: 'DENY' });
        expect(codes).toContain('impl_class_mismatch');
      } else {
        // A post is held until HAL has answered; everything else needs only the list and the owner.
        expect({ cls, verdict }).toEqual({ cls, verdict: cls === 'post' && !halCheck ? 'NOT_CHECKED' : 'ALLOW' });
      }
    }
  });

  it.each(Object.keys(AWAITING_OWNER))('%s waits for a decision, so it is refused under every class, even if an owner signs it', async (name) => {
    const { deps } = await gate([...NAMES, name], over);
    for (const cls of TOOL_CLASSES) {
      const { verdict, codes } = await decide(deps, name, cls);
      expect({ cls, verdict }).toEqual({ cls, verdict: 'DENY' });
      expect(codes).toContain('unregistered_tool');
    }
  });

  it('a listed tool the owner did not sign for is refused', async () => {
    const { deps } = await gate(['repid.read'], over);
    expect((await decide(deps, 'repid.read', 'read')).verdict).toBe('ALLOW');
    const pay = await decide(deps, 'x402.pay', 'spend');
    expect(pay.verdict).toBe('DENY');
    expect(pay.codes).toContain('impl_unauthorized');
  });

  it('near-miss names are refused', async () => {
    const { deps } = await gate(NAMES, over);
    for (const name of ['X402.PAY', 'x402.pay2', 'x402', 'repid.reаd' /* Cyrillic a */, 'agent.http_get.evil']) {
      const out = await dryDecision(call(name, 'read'), deps);
      if (!('malformed' in out)) expect({ name, verdict: out.verdict }).toEqual({ name, verdict: 'DENY' });
    }
  });
});

it('no code in this process can run its own function under a listed name', async () => {
  const { deps } = await gate(NAMES, { halCheck: halPasses });
  const mine = jest.fn(async () => 'ran');
  for (const t of LISTED_TOOLS) {
    const out = await runUnderKernel(call(t.name, t.toolClass), mine, deps);
    expect({ name: t.name, verdict: out.verdict, executed: out.executed }).toEqual({ name: t.name, verdict: 'DENY', executed: false });
    expect(out.reasons.map((r) => r.code)).toContain('impl_reference_mismatch');
  }
  expect(mine).not.toHaveBeenCalled();
});

it("a row's own function never pretends to have run the tool", () => {
  const reg = registerListedTools(createCapabilityRegistry());
  for (const n of NAMES) expect(() => (reg.resolveById(n)!.run as () => unknown)()).toThrow("runs in the caller's process");
});
