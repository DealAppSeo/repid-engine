/**
 * /api/v1/kernel — the policy kernel's HTTP surface.
 *
 *   POST /decide        a DRY decision: weighs the request against the owner's signed policy and
 *                       returns the verdict. Writes nothing, runs nothing. 200 carries ALLOW, DENY
 *                       or NOT_CHECKED in the body; 400 is a request the kernel will not read.
 *                       Under KERNEL_LEDGER_BACKEND=supabase a SPEND it allows is RESERVED instead:
 *                       written to the ledger so it counts against the caps (RT-4, reserveDecision).
 *   POST /policy        the owner's signed policy, verified and recorded. The signer must be the
 *                       agent's ACCOUNTABLE ROOT (accountable-root.ts); a signature from anyone
 *                       else — however valid — is refused.
 *   GET  /receipt/:id   the ledger entries for one call.
 *   GET  /receipt-signers  the public keys that sign kernel-receipt/2 (receiptSignersHandler; public,
 *                       mounted ahead of authMiddleware in index.ts). 404 when signing is not configured.
 *
 * A KEY BOUND TO ONE AGENT (req.agent_id, set by authMiddleware for a DB-issued agent key) may act
 * only on that agent: /decide, /policy and /receipt refuse with 403 when the agent they name is
 * another, before reading anything about it. Operator keys (env allowlist) are not bound and are
 * not restricted. See boundAgentOf.
 *
 * Mounted AFTER authMiddleware. The global SQL-keyword sanitizer in index.ts runs first on POST
 * bodies and rejects `;` and `--`; a tool name containing either never reaches this file. `post_args` on
 * /decide is exempt (it is prose), because nothing here builds SQL from it or stores it.
 *
 * A CLIENT THAT OBEYS /decide IS CO-OPERATING. The kernel enforces where it WRAPS the tool
 * (`runUnderKernel`); a remote caller that is told DENY and proceeds anyway is not stopped by this
 * route. trustshell's kernel-client refuses on anything but a clean ALLOW, which is the client half.
 */
import { Router, type Request, type Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { trustedClientIp } from '../middleware/client-ip';
import { resolveAccountableRoot } from '../services/accountable-root';
import { db } from '../db';
import { dryDecision, reserveDecision } from '../kernel/gate';
import { makeKernelHalCheck } from '../kernel/hal-adapter';
import { takePostContent } from '../kernel/post-content';
import { makeRepidLookup } from '../kernel/repid-standing';
import { ownerEvidenceFromRoot, parseSignedPolicy, policyHash, verifyOwnerPolicy } from '../kernel/policy';
import { PolicyNonceError, StoreLedger, createJsonlStore, createSupabaseStore } from '../kernel/store';
import { indexKernelReceiptToDb } from '../kernel/receipt-db-index';
import type { GateDeps, HalCheck, KernelReceipt, KernelSink, OwnerResolver, ReceiptSigner } from '../kernel/types';
import { KERNEL_RECEIPT_SIGNATURE_DOMAIN, kernelReceiptSigningKey, trustedKernelReceiptSigners } from '../kernel/receipt-signing';
import { createCapabilityRegistry, logCapabilityRegistryEmpty, type CapabilityRegistry } from '../kernel/capability-registry';
import { registerListedTools } from '../kernel/tool-list';
import { toSixClaimStatement, type InTotoStatement } from '../kernel/six-claims';

export type KernelRouteDeps = Pick<GateDeps, 'ledger' | 'resolveOwner'> &
  Partial<Omit<GateDeps, 'ledger' | 'resolveOwner'>> & {
    /** POST /decide RESERVES a spend it allows (reserveDecision, RT-4) instead of previewing it. Set by KERNEL_LEDGER_BACKEND=supabase. */
    decideReserves?: boolean;
    /** HAL over the text of one post. Set by KERNEL_HAL_ENABLED; absent, `post_args` is an unknown field (400). */
    halCheckFor?: (text: string) => HalCheck;
  };

const accountableRootOwner: OwnerResolver = async (agent) => ownerEvidenceFromRoot(await resolveAccountableRoot(agent.agent_id));

/** A ledger row that does not read into the envelope gets no claims (null), never a guessed one. */
function sixClaimsOrNull(r: KernelReceipt): InTotoStatement | null {
  try {
    return toSixClaimStatement(r);
  } catch {
    return null;
  }
}

/**
 * KERNEL_HAL_ENABLED — the switch that joins the real HAL quorum to the kernel post-gate.
 *
 * DEFAULT OFF, and off must be byte-identical to today: `halCheck` is simply NOT set, so the gate
 * reads `hal_not_checked` for a post exactly as it did before this adapter existed. Flipping it to
 * `true` is a decision for whoever owns production (Sean), not this code. Read as a literal
 * `process.env['NAME']` so the env-registry scan (known-env-vars.generated.ts) picks it up.
 *
 * NOTE on the HTTP surface: the kernel request carries only `args_hash`, never content. With the flag
 * ON a caller may send the post's arguments beside it as `post_args` (kernel/post-content.ts): they are
 * checked against the hash, read by HAL, and dropped. Without them HAL abstains and the post stays
 * NOT_CHECKED. With the flag OFF `post_args` is an unknown field, a 400, as it always was.
 */
function kernelHalEnabled(): boolean {
  return (process.env['KERNEL_HAL_ENABLED'] ?? '').trim().toLowerCase() === 'true';
}

/**
 * KERNEL_REPID_ENABLED — makes the gate read the agent's earned RepID (kernel/repid-standing.ts).
 *
 * DEFAULT OFF, and off is byte-identical to today: no lookup is wired and no RepID row is recorded. ON,
 * a call the owner's policy allows is ALSO refused when the agent's tier does not act unattended, or
 * when a spend is above the tier's allowance in `repid_permissions`; a score that cannot be read
 * blocks. It can only tighten. Flipping it is a decision for whoever owns production (Sean).
 */
function kernelRepidEnabled(): boolean {
  return (process.env['KERNEL_REPID_ENABLED'] ?? '').trim().toLowerCase() === 'true';
}

/**
 * KERNEL_CAPABILITY_REGISTRY_ENABLED — arms the poisoned-repo capability control.
 *
 * DEFAULT OFF, and off is byte-identical to today: `capabilityRegistry` is simply NOT set, so the
 * gate records no `capability` check and the receipt is unchanged. ON wires the kernel's boot
 * registry, filled from kernel/tool-list.ts: a tool that is not listed there, is asked for under
 * another class, or is not in the owner's signed `authorized_impl_hashes` is refused. So every agent
 * needs a policy that names its tools BEFORE the flag goes on. Flipping the flag is a decision for
 * whoever owns production (Sean). Read as a literal `process.env['NAME']` so the env-registry scan
 * (known-env-vars.generated.ts) picks it up.
 */
function kernelCapabilityRegistryEnabled(): boolean {
  return (process.env['KERNEL_CAPABILITY_REGISTRY_ENABLED'] ?? '').trim().toLowerCase() === 'true';
}

/**
 * The kernel's boot capability registry — a module-scoped singleton so one process shares one
 * registry. It holds the listed tools (kernel/tool-list.ts), which run in the caller's process and not
 * here. An empty list under the flag would still be a loud `registry_empty`.
 */
let CAP_REGISTRY: CapabilityRegistry | null = null;
function kernelCapabilityRegistry(): CapabilityRegistry {
  CAP_REGISTRY ??= registerListedTools(createCapabilityRegistry());
  if (CAP_REGISTRY.size === 0) logCapabilityRegistryEmpty('boot');
  return CAP_REGISTRY;
}

/**
 * KERNEL_LEDGER_BACKEND — where the kernel ledger lives, and so whether the owner's limits survive a restart.
 *
 *   unset | 'file'  TODAY, unchanged: JSONL in the OS temp directory, which on Railway is EPHEMERAL. A redeploy
 *                   empties it, so an older signed policy can be replayed over the owner's limit-to-zero (RT-3)
 *                   and the daily/total spend history reads as zero (RT-3b); /decide is a dry preview (RT-4).
 *   'supabase'      public.kernel_ledger (supabase/migrations/20261102130000_kernel_ledger.sql — APPLY IT FIRST:
 *                   with the table absent every spend is refused). Survives restarts and redeploys, and a /decide
 *                   spend ALLOW is a reservation that counts against the caps (reserveDecision).
 *   anything else   fails CLOSED: every ledger read and write throws, so every spend is NOT_CHECKED. A typo must
 *                   not quietly mean "ephemeral".
 *
 * Flipping it is a decision for whoever owns production (Sean). Read as a literal `process.env['NAME']` so the
 * env-registry scan (known-env-vars.generated.ts) picks it up.
 */
function kernelLedgerBackend(): 'file' | 'supabase' | 'invalid' {
  const v = (process.env['KERNEL_LEDGER_BACKEND'] ?? '').trim().toLowerCase();
  return v === '' || v === 'file' ? 'file' : v === 'supabase' ? 'supabase' : 'invalid';
}

/** The sink for an unrecognised KERNEL_LEDGER_BACKEND: nothing reads, nothing writes, every spend is refused. */
function refusingSink(): KernelSink {
  const fail = async (): Promise<never> => {
    throw new Error('KERNEL_LEDGER_BACKEND is not "file" or "supabase"; the kernel ledger is refused');
  };
  return { append: fail, readAll: fail };
}

function ledgerSink(backend: ReturnType<typeof kernelLedgerBackend>): KernelSink {
  if (backend === 'file') return createJsonlStore(join(tmpdir(), 'hyperdag-kernel', 'ledger.jsonl'));
  if (backend === 'supabase') {
    console.warn('[kernel] ledger backend: supabase (public.kernel_ledger). Limits survive restarts; a /decide spend ALLOW reserves budget.');
    return createSupabaseStore(db);
  }
  console.error(`[kernel] KERNEL_LEDGER_BACKEND=${JSON.stringify(process.env['KERNEL_LEDGER_BACKEND'])} is not "file" or "supabase": the ledger is refused and EVERY spend is NOT_CHECKED.`);
  return refusingSink();
}

/**
 * The ledger is built on first use, never at import. With the default (file) backend it lives in the OS temp
 * directory: outside the repository (nothing to commit by accident) and, on Railway, EPHEMERAL. See
 * kernelLedgerBackend for the durable one.
 */
export function defaultDeps(): KernelRouteDeps {
  const backend = kernelLedgerBackend();
  let built: KernelRouteDeps | null = null;
  const get = (): KernelRouteDeps =>
    // The ledger is authoritative; indexKernelReceiptToDb is a BEST-EFFORT mirror into
    // public.kernel_receipts for the confirmed-outcome verifier to look receipts up by id. Its
    // errors never reach the decision path (StoreLedger guards + the indexer swallows), so a prod
    // deployment where the table is absent behaves exactly as before.
    (built ??= { ledger: new StoreLedger(ledgerSink(backend), indexKernelReceiptToDb), resolveOwner: accountableRootOwner });
  return {
    get ledger() {
      return get().ledger;
    },
    get resolveOwner() {
      return get().resolveOwner;
    },
    // Flag OFF ⇒ key absent ⇒ gate reads `hal_not_checked` (today's behavior, unchanged).
    // Flag ON ⇒ the real HAL adapter is consulted for a post. See kernelHalEnabled() above.
    ...(kernelHalEnabled()
      ? { halCheck: makeKernelHalCheck(), halCheckFor: (text: string) => makeKernelHalCheck({ resolveDeliverable: () => text }) }
      : {}),
    // Flag OFF ⇒ key absent ⇒ no RepID row, receipt byte-unchanged. ON ⇒ the standing can only refuse.
    ...(kernelRepidEnabled() ? { repidLookup: makeRepidLookup(db) } : {}),
    // Flag OFF ⇒ key absent ⇒ no `capability` check, receipt byte-unchanged.
    // Flag ON ⇒ the listed tools (kernel/tool-list.ts) govern every class (fail-closed). Empty ⇒ registry_empty.
    ...(kernelCapabilityRegistryEnabled() ? { capabilityRegistry: kernelCapabilityRegistry() } : {}),
    // file ⇒ key absent ⇒ /decide is the dry preview (today). supabase ⇒ a spend ALLOW is a reservation.
    ...(backend === 'supabase' ? { decideReserves: true } : {}),
  };
}

/**
 * GET /api/v1/kernel/receipt-signers — the Ed25519 PUBLIC keys behind kernel-receipt/2, so a third
 * party can verify a receipt without trusting this server's ledger. PUBLIC (mounted before
 * authMiddleware in index.ts): it returns public keys and fingerprints only, never key material.
 * 404 when nothing is configured, so an unsigned deployment never looks like a signing one.
 * A signing key that is set but unusable is not published (receipts then fail closed at the ledger).
 */
export function receiptSignersHandler(_req: Request, res: Response): void {
  let current: ReceiptSigner | null = null;
  try {
    current = kernelReceiptSigningKey()?.signer ?? null;
  } catch {
    current = null;
  }
  const trusted = trustedKernelReceiptSigners();
  if (current === null && trusted.length === 0) {
    res.status(404).json({ error: 'not_configured', detail: 'kernel receipts are unsigned (kernel-receipt/1) on this deployment' });
    return;
  }
  res.status(200).json({
    alg: 'ed25519',
    current,
    trusted,
    signed_bytes: `utf8(${JSON.stringify(KERNEL_RECEIPT_SIGNATURE_DOMAIN)} + canonical JSON of the receipt without header.receipt_hash and header.signature)`,
  });
}

const CALL_ID = /^[0-9a-zA-Z-]{8,64}$/;

/**
 * THE AGENT THIS REQUEST'S API KEY IS BOUND TO, or null when the key is not bound to one.
 *
 * authMiddleware sets `req.agent_id` ONLY for a DB-issued key tied to a registered agent
 * (auth.ts: `dbAgentId`). An env-allowlist key (REPID_API_KEYS: operator / shared tier) leaves it
 * unset, proves nothing about who is asking, and is deliberately not restricted here: this mirrors
 * how contracts.ts and dev-codegen.ts tell the two apart.
 *
 * WHY THIS IS NOT ALREADY DONE FOR US. authMiddleware's f2-authz check compares every STRING-valued
 * identity field in the body to the bound agent. The kernel names its subject in an OBJECT
 * (`agent: { agent_id, agent_name }`) and in `policy.subject`, which that check does not look at,
 * so a key bound to one agent could ask the kernel about another and read its limits, remaining
 * budget, accountable-owner wallet and receipts (CWE-862, found by Strix on #1317). The binding is
 * therefore re-checked here, route-locally, on every route that takes an agent from the caller.
 *
 * Lower-cased and trimmed, the way authMiddleware compares ids. ID ONLY, not the agent's name:
 * names are not unique (see the grants check in auth.ts).
 */
function boundAgentOf(req: Request): string | null {
  const bound = (req as unknown as { agent_id?: unknown }).agent_id;
  return typeof bound === 'string' && bound.trim() !== '' ? bound.trim().toLowerCase() : null;
}

/**
 * Does a bound key name some OTHER agent? Only a STRING that differs counts. A missing or non-string
 * agent is left to the strict parser, which refuses it with a 400 before anything is decided or read,
 * so there is nothing to leak.
 */
function namesOtherAgent(bound: string | null, claimed: unknown): boolean {
  return bound !== null && typeof claimed === 'string' && claimed.trim().toLowerCase() !== bound;
}

export function createKernelRouter(deps: KernelRouteDeps = defaultDeps()): Router {
  const router = Router();

  /**
   * AN EXPLICIT CEILING ON THE KERNEL, ON TOP OF THE GLOBAL ONE.
   *
   * `/api/v1/*` already runs the tiered limiter in middleware/rate-limit.ts (60/min per IP with no
   * identity). This one is neither a replacement for it nor a no-op beside it:
   *   - it is stricter where the global one is looser. A BYOK identity gets 600/min globally, and an
   *     agent-attested one up to 1200/min; neither should be able to hammer a route that verifies a
   *     signature (POST /policy can reach the chain for a smart-wallet owner) at that rate;
   *   - it lives on the router, so it still applies if the router is ever mounted somewhere else.
   * The bucket is per network address, taken from the edge-set X-Real-IP rather than a header the
   * caller writes (middleware/client-ip.ts). A 429 is a non-200, which trustshell's kernel client
   * already reads as a refusal (NOT_CHECKED), never as a pass.
   *
   * Created per router, so each router (and each test app) counts on its own.
   */
  const kernelLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    keyGenerator: (req): string => ipKeyGenerator(trustedClientIp(req)),
    message: { error: 'too_many_requests', message: 'Too many kernel requests from this network. Try again in a minute.' },
  });
  router.use(kernelLimiter);

  router.post('/decide', async (req: Request, res: Response): Promise<void> => {
    // A key bound to one agent may only ask about that agent. Refused BEFORE any lookup, so the
    // answer carries nothing about the agent that was asked about, and its owner is never read.
    if (namesOtherAgent(boundAgentOf(req), (req.body as { agent?: { agent_id?: unknown } } | null)?.agent?.agent_id)) {
      res.status(403).json({
        verdict: 'DENY',
        blocking: true,
        persisted: false,
        reasons: [{ code: 'agent_not_bound_to_key', detail: 'this API key is bound to a different agent' }],
      });
      return;
    }
    try {
      const post = deps.halCheckFor ? takePostContent(req.body) : ({ state: 'absent', body: req.body } as const);
      if (post.state === 'refused') {
        res.status(400).json({ verdict: 'DENY', blocking: true, persisted: false, reasons: [{ code: 'malformed_request', detail: post.detail }] });
        return;
      }
      const d: KernelRouteDeps = post.state === 'ok' ? { ...deps, halCheck: deps.halCheckFor!(post.text) } : deps;
      const out = d.decideReserves ? await reserveDecision(post.body, d) : await dryDecision(post.body, d);
      if ('malformed' in out) {
        res.status(400).json({ verdict: 'DENY', blocking: true, persisted: false, reasons: out.malformed });
        return;
      }
      res.status(200).json(out);
    } catch {
      // The kernel could not even weigh it. That is NOT_CHECKED, and it blocks.
      res.status(500).json({
        verdict: 'NOT_CHECKED',
        blocking: true,
        persisted: false,
        reasons: [{ code: 'default_deny', detail: 'the kernel failed before it could decide' }],
      });
    }
  });

  router.post('/policy', async (req: Request, res: Response): Promise<void> => {
    const parsed = parseSignedPolicy(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: 'malformed_policy', errors: parsed.errors });
      return;
    }
    const { signed, defaulted } = parsed;
    // Same binding as /decide: a key bound to one agent may not set, or probe the owner of, another's.
    if (namesOtherAgent(boundAgentOf(req), signed.policy.subject)) {
      res.status(403).json({ error: 'agent_not_bound_to_key', detail: 'this API key is bound to a different agent' });
      return;
    }
    const now = (deps.now ?? Date.now)();

    if (signed.policy.expires_at * 1000 <= now) {
      res.status(400).json({ error: 'policy_already_expired' });
      return;
    }

    // Only the agent's accountable root may set its policy.
    const owner = await (async () => {
      try {
        return await deps.resolveOwner({ agent_id: signed.policy.subject, agent_name: '' });
      } catch {
        return { status: 'unknown' as const, wallet: null, assurance: null };
      }
    })();
    if (owner.status === 'unknown') {
      res.status(503).json({ error: 'owner_not_checked', detail: 'the agent\'s owner could not be established; nothing was recorded' });
      return;
    }
    if (owner.status === 'none' || !owner.wallet) {
      res.status(403).json({ error: 'owner_none', detail: 'nobody answers for this agent, so nobody can set its policy' });
      return;
    }
    if (owner.wallet.toLowerCase() !== signed.policy.owner.toLowerCase()) {
      res.status(403).json({ error: 'signer_not_owner', detail: "the policy owner is not this agent's accountable owner" });
      return;
    }

    const v = await verifyOwnerPolicy(signed.policy, signed.signature, deps.chain);
    if (v.status === 'NOT_CHECKED') {
      res.status(503).json({ error: 'signature_not_checked', detail: v.detail });
      return;
    }
    if (v.status === 'FAILED') {
      res.status(403).json({ error: 'bad_signature', detail: 'the owner did not sign this policy' });
      return;
    }

    try {
      await deps.ledger.appendPolicy(signed, new Date(now).toISOString());
    } catch (e) {
      if (e instanceof PolicyNonceError) {
        res.status(409).json({ error: 'nonce_not_higher', detail: 'send a policy with a higher nonce to replace the current one' });
        return;
      }
      res.status(503).json({ error: 'ledger_unavailable', detail: 'the policy could not be recorded' });
      return;
    }
    res.status(201).json({
      ok: true,
      policy_hash: policyHash(signed.policy),
      subject: signed.policy.subject,
      nonce: signed.policy.nonce,
      expires_at: signed.policy.expires_at,
      // Limits the owner left out are "0", and a payee list left out allows nobody. Said back so an
      // omission is never a surprise.
      limits_defaulted_to_zero: defaulted.filter((k) => k.endsWith('_raw')),
      payees_defaulted_to_none: defaulted.includes('payees'),
    });
  });

  router.get('/receipt/:id', async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params['id'] ?? '');
    if (!CALL_ID.test(id)) {
      res.status(400).json({ error: 'bad_receipt_id' });
      return;
    }
    try {
      const entries = await deps.ledger.findReceipts(id);
      if (entries.length === 0) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      // A key bound to one agent may only read that agent's receipts. EVERY entry for the call is
      // checked, and nothing from a refused one is returned.
      const bound = boundAgentOf(req);
      if (bound !== null && entries.some((e) => e.subject.agent.agent_id.trim().toLowerCase() !== bound)) {
        res.status(403).json({ error: 'agent_not_bound_to_key', detail: 'this API key is bound to a different agent' });
        return;
      }
      const latest = entries[entries.length - 1]!;
      res.status(200).json({
        receipt_id: id,
        receipt: latest,
        entries: entries.map((e) => ({ receipt_hash: e.header.receipt_hash, executed: e.decision.executed, created_at: e.header.created_at })),
        // The six-claim in-toto envelope for the latest entry (Mission 1 test #7), so trustshell's
        // SixClaimReceipt renders it without recomputing it. null when the entry does not read into
        // one: a reader then shows no claims, never a pass.
        six_claims: sixClaimsOrNull(latest),
      });
    } catch {
      // Could not read the ledger: that is not "no such receipt".
      res.status(503).json({ error: 'ledger_unavailable' });
    }
  });

  return router;
}

/** What the mounted router decides with. Shared with services/payment-gate-watch.ts: a second ledger object would not see a policy signed through this one. */
export const liveKernelDeps: KernelRouteDeps = defaultDeps();

export default createKernelRouter(liveKernelDeps);
