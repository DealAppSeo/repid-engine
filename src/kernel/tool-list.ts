/**
 * kernel/tool-list.ts — the tools an agent may name at the gate, and the one class each is held to.
 *
 * WHAT A ROW DOES. With KERNEL_CAPABILITY_REGISTRY_ENABLED on, a call passes the tool check only if its name
 * is here, its class is the class written here, and the owner's signed policy lists the name in
 * `authorized_impl_hashes`. So a row grants nothing alone: it is what an owner is ABLE to sign for. A name
 * that is not here is refused whatever the owner signed. With the switch off this file is never read.
 *
 * NOTHING HERE RUNS A TOOL. These tools run in the caller's process (an agent, the TrustShell SDK); this
 * server only answers POST /decide, which runs nothing. Each row's `run` therefore throws, and is not a
 * stand-in that pretends to work: if code in this process passes its own function under one of these names,
 * `runUnderKernel` refuses it, because the function is not the registered one. A tool that is one day run
 * INSIDE this process registers its real function instead of a row here.
 *
 * THE CLASS DECIDES WHICH CHECKS RUN, so a wrong one is the mistake that matters: `spend` gets the owner's
 * limits and payees, `post` gets HAL, `read` and `other` get neither. When it is not clear which a tool is,
 * it goes in AWAITING_OWNER, which the gate refuses, and not in the list under a guess.
 */
import type { CapabilityRegistry } from './capability-registry';
import type { ToolClass } from './types';

export interface ListedTool {
  /** The exact name a caller sends as `tool.name`, and the id an owner signs. */
  name: string;
  toolClass: ToolClass;
  /** What the tool does, for a person choosing what to sign. */
  does: string;
  /** `records`: seen in use. `code`: a caller exists in our code, but no use of it was found (Dec 2026). */
  basis: 'records' | 'code';
}

export const LISTED_TOOLS: readonly ListedTool[] = [
  // Look-ups: they change nothing.
  { name: 'agent.http_get', toolClass: 'read', basis: 'records', does: 'reads a page on the fixed list of hosts an agent may reach' },
  { name: 'agent.read_engine_stats', toolClass: 'read', basis: 'code', does: "reads the engine's public statistics" },
  { name: 'agent.report_unmeasurable', toolClass: 'read', basis: 'records', does: 'says that something asked for could not be measured' },
  { name: 'hal.evaluate', toolClass: 'read', basis: 'records', does: 'asks HAL to check a text' },
  { name: 'repid.read', toolClass: 'read', basis: 'records', does: "reads an agent's RepID" },
  { name: 'market.browse', toolClass: 'read', basis: 'records', does: 'reads the services on offer' },
  { name: 'contract.status', toolClass: 'read', basis: 'code', does: 'reads how far a contract has got' },
  // Own work: written to the task's own record, published nowhere.
  { name: 'agent.save_artifact', toolClass: 'other', basis: 'records', does: "saves the agent's work for review" },
  // Posts: text that could go public. HAL reads it.
  { name: 'social.draft', toolClass: 'post', basis: 'code', does: 'puts a social post in the queue' },
  // Payments: held to the owner's payees and limits.
  { name: 'x402.pay', toolClass: 'spend', basis: 'records', does: 'pays a seller or an escrow over x402' },
  { name: 'agent.spend', toolClass: 'spend', basis: 'records', does: "pays from the owner's wallet or stake" },
];

/**
 * Known tools that are NOT listed, so the gate refuses them. Each waits for an owner decision about what it
 * is, or about whether an agent should do it at all. Moving one up is that decision.
 */
export const AWAITING_OWNER: Readonly<Record<string, string>> = {
  'llm.complete': 'asking an AI model: a look-up on a free model, a cost on a paid one',
  'contract.open': 'opening a contract: it commits to a purchase before any payment is made',
  'contract.release': 'releasing held money to a seller: the owner limits may already have counted it once',
  'social.post': 'publishing directly: no account is connected, and a draft is the reviewed route',
  'agent.register': 'creating another agent',
  'stake.deposit': "moving the owner's own money into stake",
  'stake.withdraw': "moving the owner's own money out of stake",
};

/** Fill a registry with the list. Called once, at boot (routes/kernel.ts); a duplicate or malformed row throws. */
export function registerListedTools(registry: CapabilityRegistry): CapabilityRegistry {
  for (const t of LISTED_TOOLS) {
    registry.register({
      implId: t.name,
      capability: { id: t.name, toolClass: t.toolClass, label: t.does },
      // A new function per row: a function object may back only one name.
      run: () => {
        throw new Error(`${t.name} runs in the caller's process; the kernel does not run it`);
      },
    });
  }
  return registry;
}
