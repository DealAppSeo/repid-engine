import { offerPaid, questionBinding, takeDecision } from '../billing/paid-consent';
import { Router, Request, Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { trustedClientIp } from '../middleware/client-ip';
import { routeRequest, RouteRequest, RouteDecision, resolveTier1Key, keylessProviders, resolveAdapterKey, envKeyedTier1, resolvePin, PinRefusedError, tier1ChainNames, tier0aChainNames, slmChainNames } from '../providers/router';
import { spendAs } from '../egress/spend-guard';
import { resolveFamilyOrUnverified } from './v1/openai-compat';
import { hasValidEnvApiKey } from '../middleware/env-api-key';
import { budgetLimitFrom, createSharedBudget } from '../middleware/shared-budget';
import { logToolCall } from '../utils/tool-call-logger';
import { markFailure, markSuccess, markRateLimit, getAllHealthStates } from '../providers/health';
import { RateLimitError, AuthError, defaultModelFor, servedModel } from '../providers/types';
import { ADAPTER_DEFAULT_MODELS, operationalCostClass } from '../providers/cost-class';
import { logLlmCall } from '../billing/log-call';
import { calculateCost } from '../billing/pricing';
import { incrementSpend } from '../billing/caps';
import { runScoreEvent, NotFoundError } from '../scoring/pipeline';
import { persistRoutingRecord } from '../decisioning/routing-record-persist';
import crypto from 'crypto';
import { matchEnvOperatorKey, validateAgentApiKey } from '../auth/api-keys';
import { db } from '../db';
import { gateEnabled, meterRun } from '../services/email-otp';
import { paidFallbackOpen, reservePaidFallback, recordPaidFallback } from '../billing/paid-fallback';
import { mayAttempt, billedToUs, requestChars, notFreeForKeyless, failureIsTheProviders, badSamplingFields, promptTooLong, maxPromptChars } from './routing-attempts';

export const llmRouter = Router();

const llmLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30, // 30 req/min for unauthenticated
  keyGenerator: (req): string => ipKeyGenerator(trustedClientIp(req)),
  message: { error: 'Too many requests' }
});

/**
 * KEYLESS CALLERS OF /llm/complete (2026-10-14: public LLM-cost abuse). auth.ts lets this route through
 * without a key on the stated premise that "anonymous callers only ever reach the free tier0 pool". The
 * code did not hold it: tier_preference came straight from the body (default 'auto'), and the router
 * falls back to OUR env key for every Tier-1 adapter (resolveTier1Key), so a keyless caller could reach
 * paid providers on our account, bounded per IP only (meterRun 5 runs/day, 30/min), i.e. not at all
 * for a crowd of rotating IPs. And `tier1_only` + any `user_paid_keys` skipped the meter entirely, while
 * the router still fell back to our key for the providers the caller did NOT bring.
 *
 * D-216: initial website requests always use the free pool. A caller key,
 * a daily allowance and an Auto preference are not consent. A single-use
 * decision covers the retry. Keep authenticated service-to-service model
 * pins separate from the website (no browser session or provider keys).
 *
 *   LLM_ANON_GLOBAL_PER_MIN  keyless runs per minute, all callers   (default 30; 'off' or 0 disables)
 *   LLM_ANON_GLOBAL_DAILY    keyless runs per UTC day, all callers  (default 500; 'off' or 0 disables)
 *
 * WHY THESE DEFAULTS. A keyless visitor gets 5 runs a day (meterRun), so 500 a day is 100 visitors using
 * the whole taste; 30 a minute equals one visitor's per-IP minute limit, so a single real user is never
 * slowed by it. Tier 0 is free but quota-limited: this keeps one crowd from spending the quota the
 * onboarding flow ("Try it, no code") needs.
 */
const anonLlmBudget = createSharedBudget('llm/complete');
export const LLM_ANON_DEFAULT_PER_MIN = 30;
export const LLM_ANON_DEFAULT_DAILY = 500;
/** Test seam. */
export function __resetAnonLlmBudget(): void {
  anonLlmBudget.reset();
}

llmRouter.get('/v1/llm/providers', (req: Request, res: Response) => {
  const healths = getAllHealthStates();
  
  const tier0a = [
    { name: "groq", healthy: healths.groq ? healths.groq.state !== 'down' : true, default_model: getDefaultModelForProvider("groq"), last_success: healths.groq?.lastSuccess || null },
    { name: "cerebras", healthy: healths.cerebras ? healths.cerebras.state !== 'down' : true, default_model: getDefaultModelForProvider("cerebras"), last_success: healths.cerebras?.lastSuccess || null },
    { name: "gemini", healthy: healths.gemini ? healths.gemini.state !== 'down' : true, default_model: getDefaultModelForProvider("gemini"), last_success: healths.gemini?.lastSuccess || null },
    { name: "cohere", healthy: healths.cohere ? healths.cohere.state !== 'down' : true, default_model: getDefaultModelForProvider("cohere"), last_success: healths.cohere?.lastSuccess || null },
    { name: "deepseek", healthy: healths.deepseek ? healths.deepseek.state !== 'down' : true, default_model: getDefaultModelForProvider("deepseek"), last_success: healths.deepseek?.lastSuccess || null }
  ];
  // Idle-live keys wired 2026-07-07: surface sambanova/openrouter in the listing only when routable
  // (env flag on AND key present) so the display matches buildTier0aAdapters() in the router.
  if (process.env.ROUTER_ENABLE_SAMBANOVA !== 'false' && process.env.SAMBANOVA_API_KEY?.trim()) {
    tier0a.push({ name: "sambanova", healthy: healths.sambanova ? healths.sambanova.state !== 'down' : true, default_model: getDefaultModelForProvider("sambanova"), last_success: healths.sambanova?.lastSuccess || null });
  }
  if (process.env.ROUTER_ENABLE_OPENROUTER !== 'false' && process.env.OPENROUTER_API_KEY?.trim()) {
    tier0a.push({ name: "openrouter", healthy: healths.openrouter ? healths.openrouter.state !== 'down' : true, default_model: getDefaultModelForProvider("openrouter"), last_success: healths.openrouter?.lastSuccess || null });
  }

  const tier1 = [
    { name: "anthropic", healthy: healths.anthropic ? healths.anthropic.state !== 'down' : true, requires_user_key: true, default_model: getDefaultModelForProvider("anthropic"), last_success: healths.anthropic?.lastSuccess || null },
    { name: "openai", healthy: healths.openai ? healths.openai.state !== 'down' : true, requires_user_key: true, default_model: getDefaultModelForProvider("openai"), last_success: healths.openai?.lastSuccess || null }
  ];

  res.json({
    tier0a,
    tier1,
    summary: {
      tier0a_healthy: tier0a.filter(p => p.healthy).length,
      tier0a_total: tier0a.length,
      tier1_total: 2
    }
  });
});

llmRouter.post('/v1/llm/route-debug', llmLimiter, async (req: Request, res: Response): Promise<void> => {
  try {
    const { prompt, tier_preference = 'auto', task_hint, user_paid_keys } = req.body;
    
    if (!prompt || typeof prompt !== 'string') {
      res.status(400).json({ error: 'Missing or invalid prompt string' });
      return;
    }

    const routeReq: RouteRequest = {
      prompt,
      tier_preference,
      task_hint,
      user_paid_keys
    };

    const { adapter, decision } = await routeRequest(routeReq, []);
    
    res.json({
      chosen_provider: decision.chosen_provider,
      chosen_tier: decision.chosen_tier,
      reason: decision.reason,
      candidates_tried: decision.tried,
      current_health: getAllHealthStates()
    });

  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * Provider names that ARE their own model id — the locally-served SLMs. There is no
 * adapter table entry for these because there is no vendor catalogue to drift from.
 */
const LOCAL_SLM_PROVIDERS = new Set(['llama-3-2-1b', 'gemma-3-2b', 'phi-4']);

/**
 * The model a provider will ACTUALLY use on a default request.
 *
 * This was a hand-maintained `switch`, and it was the third of four copies of the same
 * table. Three of them disagreed [MEASURED 2026-08-21]:
 *
 *   provider     ADAPTER_DEFAULT_MODELS      this switch / the /providers listing
 *   gemini       gemini-1.5-flash            gemini-2.0-flash
 *   anthropic    claude-3-5-haiku-20241022   claude-haiku-4-5
 *   openrouter   qwen/qwen-2.5-72b-instruct  meta-llama/llama-3.3-70b-instruct:free
 *
 * `ADAPTER_DEFAULT_MODELS` wins because it is the only copy anything CHECKS:
 * `tests/routing-cost-class.test.ts` reads the adapter sources and fails when the table
 * drifts from the literal an adapter actually sends. The other copies were asserted once
 * and never re-examined, which is how they came to describe models the router does not use.
 *
 * Routed through `defaultModelFor` so a `<PROVIDER>_MODEL` override is reflected here too.
 * Without that, setting an override would fix the ROUTING and leave `/api/v1/llm/providers`
 * publicly advertising the model we stopped using — a new copy of the same bug, one layer out.
 *
 * This matters concretely today: Groq shut down `llama-3.1-8b-instant` on 2026-08-16, so
 * every copy still naming it is advertising a model that 404s.
 */
export function getDefaultModelForProvider(provider: string): string {
  if (LOCAL_SLM_PROVIDERS.has(provider)) return provider;
  const fallback = ADAPTER_DEFAULT_MODELS[provider];
  // 'unknown', not the old 'default'. An unrecognised provider must read as an ABSENCE
  // of knowledge, and 'default' reads like a value — it sorts, it looks deliberate, and
  // in a log column it is indistinguishable from a model actually named "default".
  // The failure-log path already spelled this 'unknown'; two words for one absence is
  // the same duplication this function exists to remove, one layer down.
  if (!fallback) return 'unknown';
  return defaultModelFor(provider, fallback);
}

// CodeQL #4 (js/polynomial-redos): `/generate.*tale/` on the prompt backtracked O(n²) on a prompt
// of repeated "generate". Same match, linear: "tale" after the first "generate" on the same line
// (`.` never crosses a line terminator, so this doesn't either).
function generateThenTale(s: string): boolean {
  return s.split(/[\n\r\u2028\u2029]/).some((line) => {
    const i = line.indexOf('generate');
    return i >= 0 && line.includes('tale', i + 'generate'.length);
  });
}

export function inferCategory(prompt: string, taskHint?: string): string {
  const s = (prompt + ' ' + (taskHint || '')).toLowerCase();
  if (/classif|yes\/no|true\/false|fact check|is this|simple fact/.test(s)) return 'factual';
  if (/code|bug|fix|function|typescript|python|implement/.test(s)) return 'code';
  if (/creative|story|poem|imagine|write a/.test(s) || generateThenTale(s)) return 'creative';
  if (/math|calculate|equation|prove/.test(s)) return 'math';
  return 'general';
}

/**
 * The four fields every routed response carries (F1, F2): the model asked for (the pin, or
 * the adapter's own id), the model the vendor says served, that model's registry family
 * ('unverified' when unregistered), and whether a pin was honoured. `model_served_source`
 * says whether the vendor named the model or we fell back to the requested id. `served` is
 * null when nothing answered.
 */
function modelFields(
  decision: RouteDecision | null,
  requested: string | null,
  served: { model: string; source: 'vendor' | 'requested' } | null,
) {
  return {
    model_requested: decision?.pin?.model_requested ?? requested,
    model_served: served?.model ?? null,
    model_served_source: served?.source ?? null,
    family: served ? resolveFamilyOrUnverified(served.model) : null,
    decision: !decision?.pin ? 'routed' : decision.pin.outcome === 'honoured' ? 'pinned' : 'pin_fallback',
  };
}

/**
 * The router decision as the CLIENT sees it. `pin.fallback_reason` names the providers this
 * deployment has wired and their gate state (unhealthy, cap_hit, no key), so it stays in the
 * logs and tool-call rows. The client gets `decision: 'pin_fallback'`. An unpinned decision
 * is returned untouched.
 */
function forClient(decision: RouteDecision | null): RouteDecision | null {
  if (!decision?.pin?.fallback_reason) return decision;
  const { fallback_reason: _logOnly, ...pin } = decision.pin;
  return { ...decision, pin };
}

/** One generic refusal for every reason, so a 400 cannot be used to map our wiring. */
function refusePin(res: Response, e: Error): void {
  console.warn(`[llm/complete] pin refused: ${e.message}`);
  res.status(400).json({ error: 'model_not_pinnable', message: 'model not pinnable here' });
}

llmRouter.post('/v1/llm/complete', llmLimiter, async (req: Request, res: Response): Promise<void> => {
  const call_id = crypto.randomUUID();
  try {
    const { prompt, tier_preference = 'auto', task_hint, max_tokens, temperature, agent_id,
      idempotency_key, model, paid_provider, paid_consent, consent_session } = req.body;
    const suppliedKeys = req.body.user_paid_keys;
    delete req.body.user_paid_keys;
    delete req.body.consent_session;
    delete req.body.paid_consent;
    const binding = questionBinding(consent_session, [
      req.headers.authorization, req.headers['x-agent-gate-token'], agent_id, prompt,
      task_hint, tier_preference, model, max_tokens, temperature, idempotency_key, paid_provider,
    ]);
    const approval = takeDecision(binding, paid_consent);
    if (paid_consent !== undefined && !approval) {
      res.status(403).json({ error: 'paid_consent_invalid' });
      return;
    }
    if (approval === 'declined') {
      res.status(403).json({ error: 'paid_declined' });
      return;
    }
    // Old Auto clients may send every vault key up front. Discard them.
    // Only the approved provider's own key can enter a paid BYOK retry.
    const bringsOwnKeys = approval?.payer === 'user';
    const key = bringsOwnKeys ? suppliedKeys?.[approval.provider] : undefined;
    if (bringsOwnKeys && (typeof key !== 'string' || !key.trim())) {
      res.status(403).json({ error: 'approved_provider_key_required' });
      return;
    }
    const user_paid_keys = bringsOwnKeys ? { [approval.provider]: key } : undefined;
    const badField = badSamplingFields(max_tokens, temperature);
    if (badField) { res.status(400).json({ error: 'invalid_request', message: badField }); return; }
    // Only our own operator key may spend our paid provider keys. An agent key is not "funded":
    // POST /api/v1/agents/register issues one to anyone who asks.
    const operatorKeyed = hasValidEnvApiKey(req.headers);
    const operatorPin = operatorKeyed && model != null && consent_session === undefined && !suppliedKeys;
    // A prompt no free provider will take draws a size or rate refusal from each one in turn.
    // Refuse it here, once, instead of spending eight attempts and the shared limits on it.
    if (!operatorKeyed && promptTooLong(prompt)) {
      res.status(413).json({ error: 'prompt_too_large', message: `prompt must be at most ${maxPromptChars()} characters` });
      return;
    }

    // F1 family pin. Checked before the gate meters a run, so a refused pin costs the caller
    // nothing. An unknown, unroutable or unpriced model is refused here, never silently
    // ignored. (The keyless free-only check needs `keyed`, so it runs below.)
    if (model != null) {
      try {
        if (typeof model !== 'string') throw new PinRefusedError('model must be a string naming a registered model');
        resolvePin(model, { freeOnly: !operatorPin });
      } catch (e) {
        if (!(e instanceof PinRefusedError)) throw e;
        refusePin(res, e);
        return;
      }
    }

    // The original, free-first request was already metered.
    // A restricted agent was already charged to its own budget (middleware/restricted-agent-gate.ts).
    const restrictedAgent = Boolean((req as any).restrictedAgent);
    if (gateEnabled() && !approval && !restrictedAgent) {
      const gateIp = trustedClientIp(req);
      const meter = meterRun(gateIp, req.headers['x-agent-gate-token']);
      res.setHeader('x-taste-remaining', String(meter.remaining));
      if (!meter.allowed) {
        res.status(429).json(
          meter.verified
            ? {
                error: 'daily_cap',
                message: `You've reached today's ${meter.limit}-run limit. It resets tomorrow — or bring your own key on /connect for unmetered runs.`,
              }
            : {
                error: 'verification_required',
                message: `You've used your ${meter.limit} free runs today. Save your progress and keep going free — all it takes is an email.`,
              }
        );
        return;
      }
    }

    if (!prompt || typeof prompt !== 'string') {
      res.status(400).json({ error: 'Missing or invalid prompt string' });
      return;
    }

    let resolvedAgentId = agent_id;
    const isUuid = (val: any): boolean => {
      if (typeof val !== 'string') return false;
      return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
    };

    if (agent_id && typeof agent_id === 'string' && !isUuid(agent_id)) {
      // The trinity- form first (canonical name of the 12 originals), then the exact name, so a
      // row holding only the bare slug can never outrank an original.
      const lcName = agent_id.toLowerCase();
      const canonical = lcName.startsWith('trinity-') ? lcName : `trinity-${lcName}`;
      const lookup = (name: string) => db.from('repid_agents').select('id').eq('agent_name', name).maybeSingle();
      try {
        let { data } = await lookup(canonical);
        if (!data && lcName !== canonical) ({ data } = await lookup(lcName));
        if (data && data.id) {
          resolvedAgentId = data.id;
        }
      } catch (err: any) {
        // Constant format string (CodeQL #111): `%` in a caller's agent_id is printed, not interpreted.
        console.warn('[route] Failed to resolve agent_id UUID for name "%s":', agent_id, err.message);
      }
    }

    if (resolvedAgentId) {
      const header = req.headers['authorization'];
      const token = typeof header === 'string' ? header.replace(/^Bearer\s+/i, '').trim() : '';
      if (!token) {
        res.status(401).json({ error: 'Missing API key for agent_id' });
        return;
      }
      const isEnvKey = Boolean(matchEnvOperatorKey(token));

      // Agent-scoped keys are validated for existence + scope; shared env keys carry no agent binding.
      const validKey = isEnvKey ? null : await validateAgentApiKey(token);
      if (!isEnvKey) {
        if (!validKey) {
          res.status(401).json({ error: 'Invalid or revoked API key' });
          return;
        }
        if (!validKey.scopes.includes('llm_complete')) {
          res.status(403).json({ error: 'Insufficient scopes (missing llm_complete)' });
          return;
        }
      }

      // F2 spoofing fix (2026-06-01): enforce the agent_id binding on EVERY auth path. This check
      // previously lived inside `if (!isEnvKey)`, so any holder of a shared REPID_API_KEYS env key
      // could set agent_id to ANY agent and write score-events/cost/logs under it (impersonation).
      // Now: an agent-scoped key must match its bound agent; a shared env key may NOT target a
      // specific agent_id (it has no agent binding to verify). Callers that don't target a specific
      // agent never enter this block (resolvedAgentId is falsy → unauthenticated service call, unchanged).
      if (validKey) {
        if (validKey.agent_id !== resolvedAgentId) {
          res.status(403).json({ error: 'API key agent_id mismatch' });
          return;
        }
      } else {
        // isEnvKey === true here: a shared env key cannot impersonate a specific agent_id.
        res.status(403).json({ error: 'Shared env key cannot target a specific agent_id' });
        return;
      }
    }

    // KEYLESS CALLERS (see anonLlmBudget above). Keyed = an agent key validated in the block above
    // (resolvedAgentId), or a shared env key. Anything else is anonymous.
    const keyed = Boolean(resolvedAgentId) || restrictedAgent || hasValidEnvApiKey(req.headers);
    const effectiveTier = operatorPin ? tier_preference : bringsOwnKeys ? 'tier1_only' : 'tier0_only';
    // An agent-keyed caller reaches a tier-1 provider only on a key it sent, never on ours.
    const anonExclusions = operatorPin ? [] : envKeyedTier1(user_paid_keys);
    if (!keyed && !approval) {
      const refused = anonLlmBudget.take(
        budgetLimitFrom(process.env['LLM_ANON_GLOBAL_PER_MIN'], LLM_ANON_DEFAULT_PER_MIN),
        budgetLimitFrom(process.env['LLM_ANON_GLOBAL_DAILY'], LLM_ANON_DEFAULT_DAILY),
      );
      if (refused) {
        res.status(429).json({
          error: refused === 'global_daily_budget_spent' ? 'free_tier_exhausted' : 'free_tier_busy',
          reason: refused,
          message: 'The shared free budget is spent. Try again later.',
        });
        return;
      }
    }

    const routeReq: RouteRequest = {
      prompt,
      tier_preference: effectiveTier,
      task_hint,
      user_paid_keys,
      maxTokens: max_tokens,
      temperature,
      // Only when pinned, so an unpinned RouteRequest is exactly what it was. The router
      // re-applies free-only to the keyless pin, so the rule does not rest on the check above.
      ...(model != null ? { model_override: model, pin_free_only: !operatorPin } : {})
    };

    let attempts = 0;
    const routingStartedAt = Date.now();
    // PRE-FILTER: never spend a routing attempt on a provider that has no key.
    // Previously the loop selected a keyless provider, excluded it, and burned
    // one of three attempts — a live smoke call 503'd having made exactly ONE
    // real provider call. Seeding the exclusion list makes every attempt a real
    // provider call. The bound itself is in routing-attempts.ts.
    // A tier alone doesn't distinguish a free adapter from a paid tier-0
    // provider. Only an already approved retry may start on a paid adapter.
    const chain = [...tier0aChainNames(), ...slmChainNames()];
    const paidProviders = notFreeForKeyless(chain, operationalCostClass);
    const unavailable = [...keylessProviders(user_paid_keys), ...anonExclusions];
    const excludedByConsent = approval
      ? [...chain, ...tier1ChainNames()].filter(name => name !== approval.provider)
      : operatorPin ? [] : paidProviders;
    const excludeProviders = [...new Set([...unavailable, ...excludedByConsent])];
    let paidHeld = false;
    if (excludeProviders.length) {
      console.warn(
        `[llm/complete] ${excludeProviders.length} provider(s) have NO key and were excluded before selection: ` +
          excludeProviders.join(', ')
      );
    }
    let lastDecision: any = null;

    while (mayAttempt(attempts, routingStartedAt, Date.now())) {
      attempts++;
      
      const {
        adapter,
        decision,
        staticProvider,
        staticTier,
        anfisProvider,
        anfisTier,
        anfisConfidence,
        routingRecord,
        model: pinnedModel
      } = await routeRequest(routeReq, excludeProviders);
      lastDecision = decision;

      // CLOSE THE LOOP: persist the decision-time feature set so it can be joined to the
      // outcome this same `call_id` will write to `llm_call_log`, on (call_id, provider).
      //
      // This is the ONLY site where both halves are in scope. `buildRoutingRecord` runs
      // inside `routeRequest` and knows nothing about `call_id`; `logLlmCall` knows
      // `call_id` and nothing about the candidate chain. Without this line the two are
      // never joinable and no (features -> outcome) corpus can exist.
      //
      // INERT: fire-and-forget, after selection, cannot move a decision. Gated by
      // ROUTING_RECORD_PERSIST, DEFAULT OFF — see src/decisioning/routing-record-persist.ts
      // for why the default is off (this system shed ~8.6M writes/day for that reason).
      if (routingRecord) {
        void persistRoutingRecord({
          callId: call_id,
          attempt: attempts,
          record: routingRecord,
          taskHint: typeof task_hint === 'string' ? task_hint : undefined,
        });
      }
      // S-HARDEN Phase 3 — audit the ANFIS routing decision (gated by TOOL_CALL_LOGGING; no-op default; never throws).
      void logToolCall({
        agentName: 'anfis-router',
        toolName: 'provider-selection',
        // tool_input is the stored column (output is only hashed), so the pin record goes here.
        toolInput: { tier_preference, ...(decision.pin ? { pin: decision.pin } : {}) },
        toolOutput: { chosen_provider: decision.chosen_provider, chosen_tier: decision.chosen_tier, reason: decision.reason },
        repidAtCall: 0,
        confidenceAtCall: 0.9,
        autonomyTier: 'just_do_it',
      });

      if (!adapter || decision.reason === 'all_exhausted') {
        // Exhaustion can produce an offer, never an automatic paid call.
        if (!approval && tier_preference !== 'tier0_only' && !model && binding) {
          const own = paid_provider === 'openai' || paid_provider === 'anthropic';
          const candidates = own ? [paid_provider] : paid_provider == null && paidFallbackOpen()
            ? paidProviders.filter(name => !unavailable.includes(name)) : [];
          for (const provider of candidates) {
            const offer = offerPaid(binding, provider, getDefaultModelForProvider(provider),
              own ? 'user' : 'host', prompt, max_tokens);
            if (offer) {
              res.setHeader('Cache-Control', 'no-store');
              res.status(402).json({ error: 'paid_consent_required', offer });
              return;
            }
          }
        }
        res.status(503).json({ error: 'All available providers exhausted', router_decision: forClient(decision), ...modelFields(decision, null, null) });
        return;
      }

      // Final boundary, even if the router ignored exclusions or changed its mind.
      const billable = adapter.tier === 1 || billedToUs(adapter.name);
      const authorized = approval
        ? approval.provider === adapter.name && (adapter.tier === 1) === bringsOwnKeys &&
          approval.expires_at > Date.now() && (!pinnedModel || pinnedModel === approval.model)
        : !billable || (operatorPin && decision.reason === 'pinned');
      if (!authorized) {
        res.status(403).json({ error: 'provider_not_authorized' });
        return;
      }

      // Same resolver the pre-filter uses — one definition, so they cannot drift.
      const apiKey = resolveAdapterKey(adapter.name, adapter.tier, user_paid_keys as Record<string, string> | undefined);

      if (!apiKey) {
        // Not recorded as provider sickness: a missing key says nothing about the provider.
        excludeProviders.push(adapter.name);
        // LOG IT. This branch previously `continue`d silently, so a provider with
        // no key burned one of the three routing attempts and left NO trace in
        // llm_call_log. A live smoke test returned 503 "Max routing attempts
        // reached" having written exactly ONE log row for three attempts, which
        // made the cause invisible — the two silent no-key skips looked like
        // they never happened. An unroutable provider must be as visible as a
        // failing one.
        logLlmCall({
          call_id,
          provider: adapter.name,
          tier: adapter.tier === 0 ? '0a' : '1',
          model: 'unknown',
          prompt_tokens: 0,
          completion_tokens: 0,
          cost_usd: 0,
          latency_ms: 0,
          status: 'failed',
          error_message: `no API key configured for ${adapter.name} — provider skipped, routing attempt consumed`,
          task_hint,
          agent_id: (resolvedAgentId && isUuid(resolvedAgentId)) ? resolvedAgentId : undefined
        });
        continue;
      }

      if (approval?.payer === 'host') {
        if (!reservePaidFallback()) {
          res.status(503).json({ error: 'paid_allowance_unavailable' });
          return;
        }
        paidHeld = true;
      }
      const startTime = Date.now();
      try {
        const result = await spendAs(typeof resolvedAgentId === 'string' ? resolvedAgentId : 'AI requests to the engine', () => adapter.complete({
          prompt,
          maxTokens: approval?.max_tokens ?? max_tokens,
          temperature,
          apiKey,
          // Only when a pin was honoured, so an unpinned adapter call is exactly what it was.
          ...(approval ? { model: approval.model } : pinnedModel ? { model: pinnedModel } : {})
        }), adapter.tier !== 0 && Boolean((user_paid_keys as Record<string, string> | undefined)?.[adapter.name]));

        // Cost stays on the REQUESTED id (`result.model`), as before: a served dated snapshot
        // (gpt-4o-mini-2024-07-18) has no pricing row and would price at 0, and caps read this.
        const cost_usd = calculateCost(adapter.name, result.model || 'default', result.tokensIn, result.tokensOut);
        // F2: every "model used" record below names what the vendor says served, which can
        // differ from what we asked for. Until 2026-10-16 they all recorded the requested id.
        const served = servedModel(result);
        const modelServed = served.model || 'unknown';
        const routed = modelFields(decision, result.model || 'unknown', { model: modelServed, source: served.source });

        markSuccess(adapter.name);
        incrementSpend(adapter.name, cost_usd).catch(console.error);
        // Counted only when this request holds a reservation and the call ran on our key, not one the caller sent.
        if (paidHeld) recordPaidFallback(cost_usd);

        void logToolCall({
          agentName: 'llm-broker',
          toolName: 'provider-call',
          toolInput: {
            provider: adapter.name,
            ...routed,
            ...(decision.pin?.fallback_reason ? { fallback_reason: decision.pin.fallback_reason } : {}),
          },
          toolOutput: routed,
          repidAtCall: 0,
          confidenceAtCall: 0.9,
          autonomyTier: 'just_do_it',
        });

        logLlmCall({
          call_id,
          provider: adapter.name,
          tier: adapter.tier === 0 ? '0a' : '1', // Or chosen_tier
          model: modelServed,
          prompt_tokens: result.tokensIn,
          completion_tokens: result.tokensOut,
          cost_usd,
          latency_ms: result.latencyMs,
          status: 'success',
          task_hint,
          agent_id: (resolvedAgentId && isUuid(resolvedAgentId)) ? resolvedAgentId : undefined
        });

        // Write routing decision to anfis_routing_logs (PHASE1 fix: both picks + REAL delta from ledger+tokens on success path; full schema for mig+types+ DONE-CHECK cost_saved<>0 + array_length(verified_by)>=2)
        // Cite: migrations/2026-06-05-anfis-routing-logs.sql (CREATE+ALTER cost_saved/verified_by), src/types/database.types.ts:9912, src/providers/router.ts:121 (anfisRec), calculateCost, inferCategory.
        try {
          const staticModel = getDefaultModelForProvider(staticProvider);
          const anfisModel = getDefaultModelForProvider(anfisProvider);
          const staticCost = calculateCost(staticProvider, staticModel, result.tokensIn, result.tokensOut);
          const anfisCost = calculateCost(anfisProvider, anfisModel, result.tokensIn, result.tokensOut);
          const cost_saved = staticCost - anfisCost;
          const cat = inferCategory(prompt, task_hint);

          await db.from('anfis_routing_logs').insert({
            category: cat,
            // selected_model is NOT NULL in the table; omitting it silently failed every insert
            // (the success-path logger had written 0 rows). Record the model actually used.
            selected_model: modelServed,
            static_provider: staticProvider,
            static_tier: staticTier,
            static_reason: 'static',
            anfis_provider: anfisProvider,
            anfis_tier: anfisTier,
            anfis_conf: anfisConfidence,
            cost_usdc: cost_saved,
            cost_saved,
            latency_ms: result.latencyMs,
            success: true,
            verified_by: [`static:${staticProvider}:${staticTier}`, `anfis:${anfisProvider}:${anfisTier}`],
            request_text: '' // NOT NULL column. The caller's words are not kept; `category` is what the analysis needs.
          });
        } catch (e: any) {
          console.error('[anfis_routing] complete log failure:', e?.message ?? e);
        }

        // Sprint A7 — HAL evaluation + RepID scoring. Only runs when caller
        // supplies agent_id. Score-event failures are logged but never block
        // the LLM response (preserves backward compat for callers that don't
        // care about scoring).
        let hal_evaluation: Record<string, unknown> | null = null;
        if (typeof resolvedAgentId === 'string' && resolvedAgentId.length > 0) {
          try {
            const scoreResult = await runScoreEvent({
              agent_id: resolvedAgentId,
              prompt,
              answer: result.answer,
              provider_used: adapter.name,
              tier_used: String(decision.chosen_tier),
              model_used: modelServed,
              llm_call_id: call_id,
              idempotency_key: typeof idempotency_key === 'string' ? idempotency_key : undefined,
            });
            hal_evaluation = {
              score_event_id: scoreResult.score_event_id,
              hal_score: scoreResult.hal_score,
              hal_decision: scoreResult.hal_decision,
              repid_delta: scoreResult.repid_delta_applied,
              new_repid: scoreResult.new_repid,
              zk_proof_triggered: scoreResult.zk_proof_triggered,
            };
          } catch (scoreErr: any) {
            const status = scoreErr instanceof NotFoundError ? 'agent_not_found' : 'score_event_failed';
            console.error(`[llm/complete] ${status}:`, scoreErr?.message ?? scoreErr);
            hal_evaluation = { error: status, message: scoreErr?.message ?? 'unknown' };
          }
        }

        res.json({
          answer: result.answer,
          provider: result.provider,
          tier: adapter.tier,
          tier_used: decision.chosen_tier,
          tokens_in: result.tokensIn,
          tokens_out: result.tokensOut,
          latency_ms: result.latencyMs,
          cost_estimate_usd: cost_usd,
          router_decision: forClient(decision),
          hal_evaluation,
          ...routed
        });
        return;

      } catch (error: any) {
        const latencyMs = Date.now() - startTime;
        let status: 'failed' | 'rate_limited' | 'cap_hit' = 'failed';
        // The health map is shared by every caller, so a failure on a key the CALLER supplied
        // (a junk or exhausted key) must not mark the provider unhealthy for everyone else.
        const ours = failureIsTheProviders(adapter.name, adapter.tier, user_paid_keys as Record<string, string> | undefined, error, requestChars(prompt, max_tokens));
        if (error instanceof RateLimitError) {
          if (ours) markRateLimit(adapter.name, error.retryAfterMs || 10000);
          status = 'rate_limited';
        } else if (ours) {
          markFailure(adapter.name, error);
        }
        excludeProviders.push(adapter.name);

        try {
          // PHASE1 fix: compute real counterfactual delta even on failure (est tokens from prompt len for differential; was 0,0). Both picks in verified_by always. Full schema.
          // Cite: same as success block + SPRINT_XC_2026-06-05.md PHASE1.
          const estIn = Math.max(8, Math.floor(prompt.length / 3.5));
          const estOut = 48;
          const staticModel = getDefaultModelForProvider(staticProvider);
          const anfisModel = getDefaultModelForProvider(anfisProvider);
          const staticCost = calculateCost(staticProvider, staticModel, estIn, estOut);
          const anfisCost = calculateCost(anfisProvider, anfisModel, estIn, estOut);
          const cost_saved = staticCost - anfisCost;
          const cat = inferCategory(prompt, task_hint);
          await db.from('anfis_routing_logs').insert({
            category: cat,
            // selected_model is NOT NULL; on the failure path use the model attempted (the pin, else the default).
            selected_model: pinnedModel ?? getDefaultModelForProvider(adapter.name),
            static_provider: staticProvider,
            static_tier: staticTier,
            static_reason: 'static',
            anfis_provider: anfisProvider,
            anfis_tier: anfisTier,
            anfis_conf: anfisConfidence,
            cost_usdc: cost_saved,
            cost_saved,
            latency_ms: latencyMs,
            success: false,
            verified_by: [`static:${staticProvider}:${staticTier}`, `anfis:${anfisProvider}:${anfisTier}`],
            request_text: '' // NOT NULL column. The caller's words are not kept; `category` is what the analysis needs.
          });
        } catch (e: any) {
          console.error('[anfis_routing] failure log failure:', e?.message ?? e);
        }

        logLlmCall({
          call_id,
          provider: adapter.name,
          tier: adapter.tier === 0 ? '0a' : '1',
          // WAS `'unknown'`. A real call had just been made to a known provider, so
          // the model was never actually unknown — the log simply declined to say.
          // On 2026-08-21 that cost a live diagnosis: a user's failing row read
          // `model: 'unknown'` next to a 404, and "is our configured model stale?"
          // — which was the answer — could not be asked of the log at all.
          //
          // Resolved through `defaultModelFor` rather than a literal so the value
          // reflects a `<PROVIDER>_MODEL` override. Logging the built-in default
          // while the deployment overrides it would restore the same lie in a new
          // shape. The fallback is `ADAPTER_DEFAULT_MODELS`, which is drift-tested
          // against the adapter sources by tests/routing-cost-class.test.ts.
          //
          // The model the adapter was asked for: the pin when one was honoured, else
          // the default. (This used to say a caller's explicit model was invisible
          // here; a pin now arrives as `pinnedModel`, so it is not.) A failed call has
          // no vendor body, so there is no served id to record.
          model: pinnedModel ?? getDefaultModelForProvider(adapter.name),
          prompt_tokens: 0,
          completion_tokens: 0,
          cost_usd: 0,
          latency_ms: latencyMs,
          status,
          error_message: approval ? 'paid_attempt_failed' : error.message,
          task_hint,
          agent_id: (resolvedAgentId && isUuid(resolvedAgentId)) ? resolvedAgentId : undefined
        });
        if (approval) {
          // A timeout can still cost money. Record it but never retry it.
          res.status(503).json({ error: 'paid_attempt_failed' });
          return;
        }
        if (restrictedAgent) {
          // Its budget was charged for one provider call. A retry comes back through the gate and pays again.
          res.status(503).json({ error: 'provider_failed' });
          return;
        }
      }
    }

    res.status(503).json({ error: 'Max routing attempts reached', router_decision: forClient(lastDecision), ...modelFields(lastDecision, null, null) });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});
