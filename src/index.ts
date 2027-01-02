import './egress/spend-guard-install'; // first: wraps fetch before anything can keep the unwrapped one
import express from 'express';
import { assertRequiredSecrets } from './config/required-secrets';
import { startValidationWorker } from './services/validation-queue-worker';
import { startTrinityTaskBridge } from './services/trinity-task-bridge';
import { startHitlNotificationDispatcher } from './services/hitl-notification-dispatcher';
import { startPeerVerificationReader } from './services/peer-verification-reader';
import { startHitlExpirySweeper } from './services/hitl-expiry-sweeper';
import cors from 'cors';
import { isAllowedOrigin } from './utils/cors-origins';
import { withOpenReadCors } from './middleware/open-read-cors';
import helmet from 'helmet';
import { config } from './config';
import healthRouter from './routes/health';
import readinessRouter from './routes/readiness';
import healthExtendedRouter from './routes/health-extended';
import agentsRouter from './routes/agents';
import scoreRouter from './routes/score';
import referendumRouter from './routes/referendum';
import bountiesRouter from './routes/bounties';
import mirrorTestRouter from './routes/mirror-test';
import challengeRouter from './routes/challenge';
import halStatsRouter from './routes/hal-stats';
import halEvaluateRouter, { halCacheFirst } from './routes/hal-evaluate';
import honestyARouter from './routes/honesty-a';
import stampReadRouter, { getStamp } from './routes/stamp-read';
import halReceiptRouter from './routes/hal-receipt';
import memoryPolicyRouter from './routes/memory-policy';
import proofVerifyRouter from './routes/proof-verify';
import helpBRouter from './routes/help-b';
import socialQueueRouter from './routes/social-queue';
import apiKeyRequestsRouter from './routes/v1/api-key-requests';
import agentKeysRouter from './routes/v1/agent-keys';
import serviceManifestRouter from './routes/v1/service-manifest';
import trustBadgeRouter from './routes/v1/trust-badge';
import openaiCompatRouter from './routes/v1/openai-compat';
import controllerRouter from './routes/v1/controller';
import escalationRouter from './routes/v1/escalation';
import federationRouter from './routes/v1/federation';
import marketplaceRouter from './routes/v1/marketplace';
import ratingsRouter from './routes/v1/ratings';
import marketplacePublicRouter from './routes/v1/marketplace-public';
import halLatestRouter from './routes/hal-latest';
import receiptVerifyRouter from './routes/receipt-verify';
import { createPaiCorrectionsRouter } from './routes/pai-corrections';
import receiptPublicRouter from './routes/v1/receipt-public';
import byokRouter from './routes/v1/byok';
import jobsRouter from './routes/v1/jobs';
import policiesRouter from './routes/v1/policies';
import devCodegenRouter from './routes/v1/dev-codegen';
import receiptLookupRouter from './routes/v1/receipts';
import { CORS_ALLOWED_HEADERS, CORS_EXPOSED_HEADERS } from './config/cors-headers';
import negotiationRouter from './routes/v1/negotiation';
import marketDiscoverRouter from './routes/v1/market-discover';
import marketplaceP0Router from './routes/marketplace'; // TrustMarket-light P0: list/browse
import listingOffersRouter from './routes/v1/listing-offers';
import observabilityPublicRouter from './routes/v1/observability-public';
import v1Router from './routes/v1';
import launchStatusRouter from './routes/v1/launch-status';
import internalCronRouter from './routes/v1/internal-cron';
import productivityRouter from './routes/v1/productivity';
import resilienceRouter from './routes/v1/resilience';
import agentsExternalRouter from './routes/agents-external';
import agentsExternalScoreRouter from './routes/agents-external-score';
import keysRouter from './routes/key-management';
import telegramRouter, { sendTelegramAlert } from './routes/telegram';
import halTestRouter from './routes/hal-test';
import auditRouter from './routes/audit';
import fullAccountRouter from './routes/full-account';
import receiptsRouter from './routes/receipts';
import mvpApiRouter from './routes/mvp-api'; // S-WIRE-MVP — provider-trust/capabilities/dna/x402-gate/disputes/staking/zkp
import { repidPublicRouter, repidAdminRouter } from './routes/repid';
import { createAgentPassportRouter, makePassportOnchainReader } from './routes/v1/agent-passport';
import stakeRouter from './routes/stake';
import { llmRouter } from './routes/route';
import { adminCapsRouter } from './routes/admin-caps';
import { adminFlagsRouter } from './routes/admin-flags';
import { opsFlagsRouter } from './routes/ops-flags';
import discoveryRouter from './routes/discovery';
import agentCardRouter from './routes/agent-card';
import a2aAgentCardRouter from './routes/a2a-agent-card';
import { createAgentsOnchainRouter } from './routes/agents-onchain';
import { createAgentSpendRouter } from './routes/agent-spend';
import { createLaneRouter } from './routes/lane';
import { createAgentRecallRouter } from './routes/agent-recall';
import { createAgentRegistrationRouter } from './routes/agents-registration';
import { createAgentsReputationRouter } from './routes/agents-reputation';
import x402InboundRouter from './routes/x402-inbound';
// S-SPINE — TrustChat viral surface (all public except referral stats).
import leaderboardRouter from './routes/leaderboard';
import statsRouter from './routes/stats';
import verticalLeaderboardRouter from './routes/vertical-leaderboard';
import providersRouter from './routes/providers';
import proofCarryingVerifyRouter from './routes/proof-carrying-verify';
import memoryRetrieveRouter from './routes/memory-retrieve';
import memoryWalkVerifyRouter from './routes/memory-walk-verify';
import memoryHeatStatusRouter from './routes/memory-heat-status';
import memoryHeatEvictRouter from './routes/memory-heat-evict-route';
import { runMemoryRootAnchorSweep } from './memory/memory-root-anchor-sweep';
import proofCarryingEmitRouter from './routes/proof-carrying-emit';
import kernelRouter, { receiptSignersHandler } from './routes/kernel';
import experimentalRepidRouter from './routes/experimental-repid';
import subscribeRouter from './routes/subscribe';
import { publicRouter as referralTrackRouter, statsRouter as referralStatsRouter } from './routes/referrals';
import securityStatusRouter from './routes/security-status';
// S-OPTIMIZE — cost + efficiency dashboards (public read, over the existing llm_call_log ledger).
import costsRouter from './routes/costs';
import efficiencyRouter from './routes/efficiency';
// S-CACHE — DragonflyDB cache stats (public read; graceful no-op without REDIS_URL).
import cacheStatsRouter from './routes/cache-stats';
import faucetRouter from './routes/faucet'; // E2E FAUCET step — public read-only faucet info + balance check (no key custody)
import humanPathRouter from './routes/human-path'; // human walk in shadow — records the six steps, performs none
import { createArenaRouters } from './routes/arena'; // AgentChess arena, testnet + shadow, ARENA_ENABLED default OFF
import bindPreviewRouter from './routes/human-bind-preview';
import unbindPreviewRouter from './routes/human-unbind-preview';
import spendPreviewRouter from './routes/human-spend-preview';
import afterCreateRouter from './routes/after-create';
import joinKitRouter from './routes/join-kit';
import trustmarketJoinRouter from './routes/trustmarket-join';
import layaClassifyRouter from './routes/laya-classify';
import classifyRouter from './routes/classify';
import { startClassifyCanary } from './classify/vote-health';
import { startLedgerFlush } from './ledger/daily-totals';
import telegramPublicRouter, { registerPublicWebhook } from './routes/telegram-public';
import onboardLayerRouter from './routes/onboard-layer';
import beltsRouter from './routes/belts';
import payCheckoutRouter from './routes/pay-checkout';
import whyRouter from './routes/why';
import onboardUnlockRouter from './routes/onboard-unlock';
import { agentGateRouter } from './routes/agent-gate'; // T0.5 email-OTP gate + run metering status
import { proLeadRouter } from './routes/pro-lead';
import { getCache } from './cache/dragonfly';
import { ipRateLimit } from './middleware/ip-rate-limit';
import { enterpriseKeyMatches } from './middleware/enterprise-key';
import { trustedClientIp } from './middleware/client-ip';
import { feedbackLoopWorker } from './workers/feedback-loop-worker';
import { startRecoveryWorker } from './services/x402-recovery-worker';
import { startReleaseRetryWorker } from './services/x402-release-retry-worker';
import { startStatusDigest } from './services/status-digest';
import { startHealthProbeWorker } from './workers/health-probe-worker';
import { startProofRefreshWorker } from './workers/proof-refresh-worker';
import { cascadeSettlementWorker } from './workers/cascade-settlement-worker';
import { announcePagerStatus } from './services/operator-pager';
import { easAnchorWorker } from './workers/eas-anchor-worker';
import { x402Metrics } from './observability/x402-metrics';

import { runTier1Benchmark } from './services/hal-tester';
import { anchorDailyRoot } from './services/audit-merkle-anchor';
import { db } from './db';
import { getMetricsSnapshot } from './services/metrics-snapshot';
import { shouldParkForHalt } from './services/emergency-halt';
import { pgPing } from './db/direct-pg';

import { authMiddleware } from './middleware/auth';
import repidConfessRouter from './routes/repid-confess';
import { rateLimitMiddleware, checkRedisStatus } from './middleware/rateLimit';
// CC Sprint 2: global token-bucket rate limiter (BYOK bypass + tier-based)
import { rateLimitMiddleware as globalRateLimit } from './middleware/rate-limit';
import { attestationExtractorMiddleware } from './middleware/attestation-extractor';
import { versioningMiddleware } from './middleware/versioning';
import { restrictedAgentGate } from './middleware/restricted-agent-gate';
import { emergencyHaltMiddleware } from './middleware/emergency-halt';
import { scoreMonitor } from './engine/score-monitor';
import { checkStrandedVesting, lastVestingCheck } from './services/vesting-monitor';
import { refreshModelCatalog, CATALOG_REFRESH_MS } from './hal/model-catalog';
import { refreshDeadModelEvidence } from './hal/dead-model-evidence';

/**
 * Warm both caches the self-healing quorum builder reads. Never throws and never rejects: these are
 * ADVISORY, and a cache that can take the boot path down would be a worse bug than the dead models
 * it exists to route around. On failure the builder simply keeps using the configured model.
 */
async function warmModelSelectionCaches(): Promise<void> {
  const results = await Promise.allSettled([refreshModelCatalog(), refreshDeadModelEvidence()]);
  for (const r of results) {
    if (r.status === 'rejected') console.error('[hal] model-selection cache refresh failed:', r.reason);
  }
}
import { warnEnvTypos, reportUnreadEnvNames } from './config/env-typo-guard';

import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

// Warn-only: a misspelled env var (e.g. HAL_PBLIC_RATE_LIMIT) silently falls
// back to its default via `??`/`||`, indistinguishable from "unset" from
// inside the process. Never throws, never delays boot — see env-typo-guard.ts.
try {
  warnEnvTypos();
  void reportUnreadEnvNames(); // async, off the boot path; one line listing set names no code names
} catch {
  // best-effort diagnostic only
}

const app = express();
app.set('trust proxy', 1);

const registrationLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,  // 1 hour
  max: 5,                     // Sprint A5: tightened from 10 → 5 per public-alpha brief
  message: { error: 'Too many registrations' },
  // Exempt only a request that presents a CONFIGURED key. The inline `===` this replaces matched
  // undefined to undefined while ENTERPRISE_API_KEY was unset, so the ceiling never fired.
  skip: (req) => enterpriseKeyMatches(req.headers['x-enterprise-key']),
  // Bucket on the edge-set X-Real-IP, not req.ip (the rightmost, caller-writable X-Forwarded-For).
  keyGenerator: (req): string => ipKeyGenerator(trustedClientIp(req)),
});

// Sprint A5: public card route gets generous rate limit (60/min/IP)
const cardLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  keyGenerator: (req): string => ipKeyGenerator(trustedClientIp(req)),
  message: { error: 'Too many card requests' },
});

const scoreLimiter = rateLimit({
  windowMs: 60 * 1000,         // 1 minute
  max: 100,                    // 100 score events/min
  keyGenerator: (req): string => String(req.params.id || ipKeyGenerator(trustedClientIp(req))),
});

/**
 * `POST /account/connect` is the one PUBLIC surface that mints a durable identity
 * row for a wallet nobody has seen before — and generating a wallet is free. With
 * no ceiling, anyone can insert unbounded rows into `builders` for the cost of a
 * keypair.
 *
 * WHAT THIS IS AND IS NOT PROTECTING. Connecting grants no reputation, deliberately
 * (see the route's own header): RepID has to be earned by work somebody else
 * verified, so this is not a reputation-inflation vector and never was. The exposure
 * is junk rows. A ceiling is still the difference between junk and unbounded junk,
 * and it is cheap.
 *
 * FIVE PER HOUR, mirroring registrationLimiter, because it is the same kind of act:
 * minting a durable identity from a public surface. Connecting is IDEMPOTENT — the
 * second call returns the same account rather than a second one — so one success is
 * all a real person ever needs. The remaining four absorb a declined wallet prompt
 * or a timestamp that drifted past the five-minute signature skew.
 *
 * NO ENTERPRISE SKIP, and that divergence from registrationLimiter is deliberate.
 * That skip exists so a paying integrator can register agents in bulk; nothing
 * registers ACCOUNTS in bulk, and a bypass on the exact surface this bounds would
 * hand the hole back to anyone holding the key.
 */
const laneLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  keyGenerator: (req): string => ipKeyGenerator(trustedClientIp(req)),
  message: { error: 'too_many_requests', message: 'Too many lane checks from this network. Try again in a minute.' },
});

const accountConnectLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,   // 1 hour
  max: 5,
  keyGenerator: (req): string => ipKeyGenerator(trustedClientIp(req)),
  message: {
    error: 'too_many_connects',
    message: 'Too many account connections from this network. Try again within the hour.',
  },
});
app.use(helmet());
// L0 gate 0.4 — GLOBAL EMERGENCY HALT (kill switch). Mounted FIRST, ahead of every router.
// [S3-5, 2026-10-16] It used to sit after classify and telegram-public, so those two public POST
// doors kept running during a halt. The guard reads only req.method and req.path, so it needs no
// body parser or CORS before it. When trinity_system_config.emergency_halt is true no mutating
// request reaches a handler. GET/HEAD/OPTIONS are untouched: /health, dashboards and every read
// surface stay up so the operator can watch the system come to rest.
// The guard is SYNCHRONOUS and never queries: mounting it also starts a background refresher that
// reads the flag once per ~5s for the whole process. In production it fails CLOSED: while the
// state has never been read or the latest read failed, writes get 503 emergency_halt_unknown.
// See src/middleware/emergency-halt.ts and src/services/emergency-halt.ts.
app.use(emergencyHaltMiddleware(db));
// POST /api/v1/classify — the public pass|veto|not-checked label every door calls
// (extension, phone bot, terminal). Mounted HERE, ahead of the global CORS
// allow-list, body parser, rate limiter and SQL-keyword sanitizer, on purpose:
// the extension calls from a content script carrying the chat site's Origin,
// which the allow-list rejects, and real replies contain ';' and '--', which the
// sanitizer 400s. The handler builds no SQL and stores nothing, so neither guard
// protects anything here. It brings its own any-origin no-credentials CORS, its
// own 64kb parser and its own per-IP limit (429 on excess). See src/routes/classify.ts.
app.use('/api/v1', classifyRouter);
// B8: the PUBLIC phone door (a separate bot from the operator bot at /api/v1/telegram). Ahead of
// the SQL sanitizer for the same reason as classify: a stranger's claim can contain ';' or '--'.
// Inert (200, no call) until TELEGRAM_PUBLIC_BOT_TOKEN is set. See src/routes/telegram-public.ts.
app.use('/api/v1/telegram-public', telegramPublicRouter);
// CORS — allow-list + anchored trust*.dev pattern (src/utils/cors-origins.ts). The trustchat.dev
// frontend + the rest of the Trust* ecosystem call repid-engine's public endpoints (rating, vote,
// subscribe, track, session/share, leaderboard) cross-origin. NOTE (S-FRONTEND restore): this
// trust*.dev allowance shipped in #82 but was dropped by a later merge — restored here so the live
// frontend buttons stop CORS-failing.
//
// The short list of PUBLIC READ routes in src/middleware/open-read-cors.ts (RepID lookup, proof,
// passport, faucet info/balance) gets any-origin no-credentials CORS instead, so the extension and
// any site can read them; everything else — every write, spend, mint, stake — keeps this allow-list.
app.use(withOpenReadCors(cors({
  origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
    // Allow no-origin requests (server-to-server, curl, mobile apps).
    if (!origin) return callback(null, true);
    if (isAllowedOrigin(origin)) return callback(null, true);
    callback(new Error(`CORS blocked: ${origin}`));
  },
  credentials: true,
  // PATCH is required: the trustchat.dev rating button calls PATCH /api/v1/session/:id/rate
  // cross-origin; without PATCH here the preflight's Access-Control-Allow-Methods omits it and
  // the browser blocks the request ("Failed to fetch").
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: CORS_ALLOWED_HEADERS,
  exposedHeaders: CORS_EXPOSED_HEADERS,
})));
app.use(express.json({ limit: "1mb" }));

// CC Sprint 2: global rate limiter on /api/v1/*. Order matters — must run
// AFTER express.json (so we can bypass-fast on BYOK before doing any work)
// and BEFORE route handlers + the existing express-rate-limit per-route
// and BEFORE route handlers + the existing express-rate-limit per-route
// limiters (which act as additional stricter caps, not replacements). BYOK
// keys with valid hashes in user_api_keys bypass entirely.
app.use(attestationExtractorMiddleware);
app.use(globalRateLimit());
// Ahead of every router that reads a key: some check keys themselves and never reach authMiddleware. Only the
// public classify and telegram-public routers come first.
app.use(restrictedAgentGate);

// HYGIENE-1: silence JSON parse stack traces. Malformed bodies still 
// return 400; just log a single-line structured warning instead of 
// a multi-line trace to stderr.
app.use((err: any, req: any, res: any, next: any) => {
  if (err && err.type === 'entity.parse.failed') {
    console.warn(
      `[body-parser] malformed JSON ${req.method} ${req.path} ` +
      `from ${req.ip} content-length=${req.get('content-length') || 0}`
    );
    return res.status(400).json({ error: 'Invalid JSON in request body' });
  }
  next(err);
});


// Full-account routes (signup/login/mint/agent/trade/dashboard) are mounted
// BEFORE the SQL-keyword sanitizer because passwords and trade rationales
// can legitimately contain ';' / SQL keywords. The router enforces its own
// per-field validation (see src/routes/full-account.ts). All Supabase calls
// downstream are parameterized, so the sanitizer's blanket protection is
// not load-bearing here.
app.use('/api/v1', fullAccountRouter);

// Sanitize POST validator
app.use((req, res, next) => {
  if (req.method !== 'POST') return next();
  // Sprint A5: /api/v1/agents/register accepts free-form English text in
  // description and constitution_text, so the SQL-keyword scan false-positives
  // on common words ("select carefully", "do not delete safeguards") and on
  // sentences ending with ';'. Per-field validation runs in the route handler
  // and all downstream Supabase calls are parameterized, so the blanket
  // protection isn't load-bearing here.
  if (req.path === '/api/v1/agents/register') return next();
  // Sprint A7: free-form prompt/answer text legitimately contains SQL keywords
  // ("select carefully", "INSERT a comma", etc.) and sentence-ending ';'.
  // The downstream Supabase calls are parameterized.
  if (/^\/api\/v1\/agents-external\/[^/]+\/score-event$/.test(req.path)) return next();
  // Sprint A7: /api/v1/llm/complete also accepts free-form prompts that may
  // contain SQL-shaped tokens; same parameterized-DB rationale.
  if (req.path === '/api/v1/llm/complete') return next();
  // Phase 2.8: /api/v1/substance-gate/events carries the agent's raw LLM
  // result/task text (code, prose, lists) which legitimately contains ';',
  // '--' and SQL keywords. Without this bypass the blanket scan 400s nearly
  // every gate POST, so substance_gate_events never accumulates. The route's
  // downstream Supabase writes (substance-gate-writer) are all parameterized.
  if (req.path === '/api/v1/substance-gate/events') return next();
  // Phase 2.9: /api/v1/services and /api/v1/contracts accept free-form text
  // in descriptions, payloads, and results which may contain SQL-like syntax.
  // All downstream Supabase writes are parameterized.
  if (req.path.startsWith('/api/v1/services') || req.path.startsWith('/api/v1/contracts')) return next();
  // Same reason for /api/v1/negotiation: RFQ scope, bid terms and award
  // rationale are free-form prose. The award rationale is REQUIRED to be >= 24
  // characters by a DB CHECK, so a blanket SQL-keyword scan would 400 exactly
  // the explanations the anti-collusion constraint exists to collect.
  if (req.path.startsWith('/api/v1/negotiation')) return next();
  // Phase 2.10: /api/v1/agent/process-contracts carries buyer payload content
  // (free-form prose/code) processed by PCP/judge; downstream writes parameterized.
  if (req.path === '/api/v1/agent/process-contracts') return next();
  // Phase 2: HAL evaluation payload accepts free-form text that may contain SQL keywords or semicolons
  if (req.path === '/api/v1/hal/evaluate') return next();
  // Social drafts are PROSE. A post contains semicolons, dashes and the words "select" and
  // "update" as a matter of course, so the blanket scan would 400 nearly every real draft and
  // the queue would stay empty while looking wired — the same one-end-wired failure already
  // documented above for lessons and the substance gate. Authed, length-capped, parameterized.
  if (req.path === '/api/v1/social/drafts') return next();
  // CC1 2026-05-25: /repid/verify + /prove-repid carry base64url signatures whose
  // alphabet includes '-', so a valid signature can contain '--' and the blanket SQL
  // scan intermittently 400s legitimate signed requests (also a flaky-test source).
  // Verification is signature-based and downstream Supabase writes are parameterized.
  if (req.path === '/api/v1/repid/verify' || req.path === '/api/v1/prove-repid') return next();
  // API key issuance V0 (2026-05-24): /request use_case is free-form prose (may contain SQL-shaped
  // tokens); the route uses parameterized Supabase writes. Public route, mounted before authMiddleware.
  if (req.path === '/api/v1/api-key-requests/request') return next();
  // Escalation (CC2 2026-05-26): /escalation/escalate carries free-form summary/detail prose.
  if (req.path === '/api/v1/escalation/escalate') return next();
  // Lesson harvest: a lesson is prose written by an agent about its own mistake,
  // so it routinely contains ';' and '--' and words like "delete". Without this
  // the harvester silently 400s on most real lessons and the graph stays empty —
  // the exact one-end-wired failure this feature exists to fix. The route is
  // authed, length-capped, and its Supabase insert is parameterized.
  if (req.path === '/api/v1/lessons') return next();
  // AgentChess arena: a game key travels as a P-256 JWK whose x and y are base64url, an alphabet that
  // includes '-', so about 1 grant in 50 would carry '--' and be refused here at random. Every arena
  // body field is checked by an allow-list and a per-field format (uuid, wallet, enum, JWK) in
  // src/routes/arena.ts, and every write is parameterized.
  if (req.path.startsWith('/api/v1/arena/')) return next();
  // PAI corrections: a draft, its revision and the pasted context are prose (';', '--', "select").
  // The handler builds no SQL from them and stores none of them. See src/routes/pai-corrections.ts.
  if (req.path.startsWith('/api/v1/pai/')) return next();
  const SKIP_SANITIZER_KEYS = new Set(['description', 'success_criteria', 'expected_output', 'notes', 'title', 'constitution_text', 'interest', 'linkedin', 'github', 'notes_text']);
  // The trust gate: `post_args` is the text of a post, so it holds ';' and "select" as a matter of
  // course. HAL reads it; it reaches no query and is not stored (src/kernel/post-content.ts). Only that
  // field, only on that route: every other field of a decision is still scanned.
  if (req.path === '/api/v1/kernel/decide') SKIP_SANITIZER_KEYS.add('post_args');
  const sanitizeObj = (obj: any) => {
    for (const key in obj) {
      if (SKIP_SANITIZER_KEYS.has(key)) continue;
      if (typeof obj[key] === 'string') {
        const val = obj[key].toUpperCase();
        if (val.includes('SELECT ') || val.includes('DROP ') || val.includes('INSERT ') || val.includes('UPDATE ') || val.includes('DELETE ') || val.includes('--') || val.includes(';')) {
           throw new Error('Forbidden SQL keywords detected');
        }
      } else if (typeof obj[key] === 'object' && obj[key] !== null) {
        sanitizeObj(obj[key]);
      }
    }
  };
  try {
    sanitizeObj(req.body);
  } catch (e) {
    return res.status(400).json({ error: 'Validation failed' });
  }
  next();
});

// Public routes
app.use('/api/v1/telegram', telegramRouter);
app.use('/api/v1/hal-benchmark', halTestRouter);
app.use('/api/v1/audit', auditRouter);
// S-CACHE — per-IP rate limit on the public HAL "ask" surface. Env-configurable so the keyless
// demo budget can be raised for a launch/showcase without a code change (HAL_PUBLIC_RATE_LIMIT,
// default 10; HAL_PUBLIC_RATE_WINDOW_SEC, default 86400 = 24h). trustchat-backend's server-to-server
// path is /hal/signals (not throttled); the user-facing /chat lives in trustchat-backend.
const halPublicLimit = Number(process.env.HAL_PUBLIC_RATE_LIMIT) > 0 ? Number(process.env.HAL_PUBLIC_RATE_LIMIT) : 10;
const halPublicWindow = Number(process.env.HAL_PUBLIC_RATE_WINDOW_SEC) > 0 ? Number(process.env.HAL_PUBLIC_RATE_WINDOW_SEC) : 86400;
// halCacheFirst ahead of the limiter: a cached verdict spends neither the per-IP nor the global budget.
app.use('/api/v1/hal/evaluate', halCacheFirst, ipRateLimit(halPublicLimit, halPublicWindow));
app.use('/api/v1/hal', halEvaluateRouter);
// Honesty A is a keyless read. It does not score and it does not write.
app.use('/api/v1/hal', honestyARouter);
// Stamp read is keyless. Payload is family, host, verdict, and latency_ms. It does not write.
app.use('/api/v1/hal', stampReadRouter);
app.get('/api/v1/stamp', getStamp);
// One vote row. Inserts only when the flag is the exact string true.
app.use('/api/v1/hal', halReceiptRouter);
// Memory policy is a keyless read. It does not write.
app.use('/api/v1', memoryPolicyRouter);
// Local proof check. Does not mint and does not write a chain transaction.
app.use('/api/v1', proofVerifyRouter);
// Help B writes are closed unless the flag is the exact string true.
app.use('/api/v1', helpBRouter);
// API key issuance V0 — public intake (developers have no key yet). Before authMiddleware.
app.use('/api/v1/api-key-requests', apiKeyRequestsRouter);
// Self-serve agent API keys (2026-08-02) — challenge/response over the wallet an
// agent is registered under. Mounted BEFORE authMiddleware because the caller has
// no key yet; that is the wall this removes. Default OFF
// (AGENT_SELF_SERVE_KEYS_ENABLED); the GET says so rather than 404ing.
app.use('/api/v1/agent-keys', agentKeysRouter);
// MACHINE SURFACE (spec TRUSTMARKET_UX_MERGED_SPEC_v1 §4) — the canonical service
// manifest and its renderers. Mounted at root AND under /api/v1 because
// /.well-known/* and /llms.txt are root-relative by convention while
// /api/v1/services/:id/manifest.json belongs with the rest of the API. Both hit
// the same builder, so the two paths cannot drift.
// BEFORE authMiddleware: a discovery surface behind a key is not a discovery surface.
app.use('/', serviceManifestRouter);
app.use('/api/v1', serviceManifestRouter);
// TRUSTBADGE (spec §10) — reputation portability AS distribution. Public and
// CORS-open because it is an <img> loaded by third-party sites; an auth check
// here would silently break every page that embeds it.
app.use('/api/v1', trustBadgeRouter);
// OPENAI-COMPATIBLE SURFACE — mounted at /v1 (not /api/v1) because that is the path
// every OpenAI client appends to a base URL. Lets Odysseus / Open WebUI / Cursor /
// LangChain / the OpenAI SDKs point at us with one config change and get HAL
// scoring + family provenance for free. Default OFF (OPENAI_COMPAT_ENABLED).
app.use('/v1', openaiCompatRouter);
// Controller API (CC2 2026-05-26) — SBT-gated (its own controller-auth middleware),
// so mounted before the REPID_API_KEYS authMiddleware. Backend for the v0.app controller rebuild.
app.use('/api/v1/controller', controllerRouter);
// V2 SUBSTRATE: federated developer-node onboarding (node-facing; gated by node_id/nonce +
// federation opt-in state, NOT by SBT/REPID_API_KEY). Mounted before authMiddleware. Stubbed-
// functional: validates + writes developer_nodes/federation_events; no live federation yet.
app.use('/api/v1/federation', federationRouter);
// TrustMarket-light P0 (2026-07-09): agent list/browse. POST /list is self-authed
// (env API key must be allowlisted to a poster via REPID_API_KEY_POSTER_BINDINGS,
// else verified:false); GET /browse is PUBLIC/keyless. Mounted BEFORE authMiddleware
// and before the V2 substrate router so /list + /browse resolve first.
app.use('/api/v1/marketplace', marketplaceP0Router);
// LISTING → CONTRACT BRIDGE (2026-08-02) — the "buy" button's destination. Offers
// on listings, and accept, which creates a real service_contract that the existing
// escrow/verify/settle path then drives unchanged. Mounted next to the P0
// list/browse router and BEFORE authMiddleware for the same reason: it does its own
// identity resolution (human login token OR agent key) via resolvePosterIdentity.
// Default OFF (LISTING_BRIDGE_ENABLED).
app.use('/api/v1/marketplace', listingOffersRouter);
// V2 SUBSTRATE (PHASE 2 OF MARKETPLACE): RepID rent/sell listings + rentals CRUD.
// SETTLEMENT DISABLED — no money moves, nothing on-chain; rentals only record a row. RepID
// earned during a rental attributes to the AGENT, not the renter. Full UI defers to TrustMarket.dev.
app.use('/api/v1/marketplace', marketplaceRouter);
// Buy-loop last mile (2026-07-06): PUBLIC read-only marketplace surface
// (GET /recent-transactions). Mounted BEFORE authMiddleware so the /market page
// can show real settled activity with no API key. Read-only; separate file so
// it never touches the settlement-disabled marketplace router above.
app.use('/api/v1/marketplace', marketplacePublicRouter);
// TRUST RECEIPT (2026-08-01): the shareable proof that the harness did its job.
// PUBLIC and mounted BEFORE authMiddleware on purpose — the whole claim is "you
// can check this without trusting us", and a receipt behind an API key does not
// make that claim. Read-only; serves facts ABOUT an exchange, never the work
// itself (no payload, no result). See services/trust-receipt.ts.
app.use('/api/v1', halLatestRouter);
// Fixture verify body: receipt id and family verdicts. No claim text. No insert.
// Mounted before /receipt/:id so "verify" is not read as a contract id.
app.use('/api/v1', receiptVerifyRouter);
// PAI correction receipts (2026-12-04). POST /pai/corrections is 503 unless PAI_CORRECTION_RECEIPTS=true,
// then needs an agent-bound key (it runs authMiddleware itself). POST /pai/receipts/verify is keyless.
// No table is read or written unless PAI_CORRECTION_SCORING=true as well. See src/routes/pai-corrections.ts.
app.use('/api/v1', createPaiCorrectionsRouter());
app.use('/api/v1', receiptPublicRouter);
// BYOK CUSTODY + HUMAN↔AGENT BINDING (2026-08-01). Mounted before
// authMiddleware because it does NOT use the API-key identity — every request
// proves control of a wallet by signing the method+path+timestamp, and the owner
// is the RECOVERED signer. An API key would be the wrong identity here (it says
// which application is calling, not which human owns the keys), and a header
// would be no identity at all: wallet addresses are public, so trusting
// x-sbt-wallet would let anyone list or overwrite another person's provider
// keys. Both features are behind default-OFF flags. See routes/v1/byok.ts.
// Mounted IMMEDIATELY BEFORE the router that serves the route. Express runs
// middleware in mount order, so a limiter registered after byokRouter would never
// execute — the router would answer first and the ceiling would be decorative.
// Same placement as externalScoreLimiter and subscribeLimiter below.
app.use('/api/v1/account/connect', accountConnectLimiter);
// [2026-10-16] The unsigned "staging" bind (a body naming a wallet, written to human_agent_binds with
// only an API key) is deleted: that table never existed in prod and nothing read it. POST /human/bind
// is served by byokRouter alone, which requires both wallet signatures and the agent's own key.
app.use('/api/v1', byokRouter);
// TrustKeys reference tier (2026-10-09): POST /api/v1/jobs/verify. Mounted here, ahead of
// authMiddleware, for the same reason as byok — the OWNER's signature is the authorization, not an
// API key. It still passes through the SQL-keyword sanitizer above (its payload is all-hex plus a
// token symbol + action word). Flag-gated OFF → 404, so it is inert until the operator applies the
// receipt migration and sets SIGNED_JOB_VERIFY_ENABLED. See routes/v1/jobs.ts + services/signed-job.ts.
app.use('/api/v1', jobsRouter);
// TrustKeys policy lifecycle (2026-10-09, stacks on jobs): POST /api/v1/policies (register),
// POST /api/v1/policies/revoke, GET /api/v1/policies/:hash. Mounted here with jobsRouter, ahead of
// authMiddleware, for the same reason — the OWNER's signature is the authorization, not an API key —
// and the GET is public (non-secret fields only). Shares the SAME flag (SIGNED_JOB_VERIFY_ENABLED) →
// 404 before any DB read until the operator applies the policy migration and sets it. See
// routes/v1/policies.ts + services/signed-policy.ts.
app.use('/api/v1', policiesRouter);
// TrustKeys receipt surfaces (2026-10-09, stacks on jobs/policies): GET /api/v1/receipts/:owner/:nonce
// (read one stored receipt back), plus the ENGINE-ATTESTATION pair GET /api/v1/receipts/signer (the
// engine's published signer address, or null when RECEIPT_SIGNING_KEY is unset) and POST
// /api/v1/receipts/verify (pure-crypto recovery of the engine signer from a receipt's bytes +
// signature — no DB). Mounted here with jobsRouter/policiesRouter, ahead of authMiddleware, because all
// three are PUBLIC (non-secret fields, a public address, and a crypto check over bytes the caller
// already holds). Shares the SAME flag (SIGNED_JOB_VERIFY_ENABLED) → every route 404s before any work
// until the operator applies the receipt migration and sets it. The one-segment /receipts/signer and
// POST /receipts/verify do not collide with the two-segment /receipts/:owner/:nonce here, nor with the
// one-segment /receipts/:id router mounted later (this router is mounted first, so it answers first).
// The engine attestation is the ENGINE's own key, like the EAS/BASE_SEPOLIA attestor keys — never a
// user/custody key. See routes/v1/receipts.ts + services/receipt-attestation.ts.
app.use('/api/v1', receiptLookupRouter);
// Kernel receipt signers (RT-7): the Ed25519 PUBLIC keys behind kernel-receipt/2, for third-party
// verification. Public like /receipts/signer above; 404 until KERNEL_RECEIPT_SIGNING_KEY or
// KERNEL_RECEIPT_TRUSTED_SIGNERS is set. The rest of /api/v1/kernel stays behind authMiddleware.
app.get('/api/v1/kernel/receipt-signers', receiptSignersHandler);
// Practice lane, slice P1 (2026-10-07): public and read-only, like the owner route above. One chain
// read per request (the allowance), so it has its own limiter, mounted immediately before it.
app.use('/api/v1/lane', laneLimiter);
app.use('/api/v1', createLaneRouter());
// Live-numbers (2026-07-07): PUBLIC read-only observability surface the
// TrustShell.dev landing reads for its minted-agent leaderboard + on-chain
// stats block. Two GETs: /api/v1/agents/minted and
// /api/v1/observability/onchain-stats. Mounted BEFORE authMiddleware so the
// landing renders real numbers with no API key. Read-only; separate file so it
// never touches the authed productivity /observability router mounted later.
app.use('/api/v1', observabilityPublicRouter);
// Sprint R-C: RepID public endpoints (lookup, history, verify) — no auth
app.use('/api/v1', repidPublicRouter);
// 2026-07-29: Agent Trust Passport — the public composite (RepID + ERC-8004
// identity + x402 real-vs-simulated history + on-chain writes + latest ZKP,
// all labeled honestly) that TrustShell.dev / TrustMarket.dev render for
// "should I authorize this agent?". DB-first, plus ONE bounded+cached live ownership read folded
// into the `onchain` object so clients verify in this call instead of a second /onchain call per
// record (trustshell #523). The reader reuses Erc8004Minter.verifyOnChain and fails safe.
app.use('/api/v1', createAgentPassportRouter(makePassportOnchainReader(db)));
// CC1 2026-05-25: public launch status + hero receipt (mounted pre-auth; distinct
// exact paths from the authed /api/v1/status/* observability + /api/v1/receipts/:id).
app.use('/api/v1', launchStatusRouter);
// CC1 2026-05-25: UptimeRobot cron triggers (token-gated via X-Cron-Token, mounted
// pre-auth so they need no REPID_API_KEY; their own CRON_TRIGGER_TOKEN is the auth).
app.use('/api/v1/internal/cron', internalCronRouter);
app.use('/', discoveryRouter);
app.use('/', agentCardRouter);
// A2A-standard Agent Cards, read-only, DEFAULT OFF (A2A_AGENT_CARD_ENABLED). Before authMiddleware
// for the same reason as the documents above; off, it answers 404 and reads nothing.
app.use('/api/v1/a2a', a2aAgentCardRouter);
app.use('/', bountiesRouter);
app.use('/api/v1', halStatsRouter);
// S-CACHE — public cache stats dashboard.
app.use('/api/v1', cacheStatsRouter);
// S-OPTIMIZE — public cost + efficiency dashboards (read-only, over llm_call_log + trinity_tasks).
app.use('/api/v1', costsRouter);
app.use('/api/v1', efficiencyRouter);
// PUBLIC METRICS. This is the handler that actually serves /api/v1/metrics — it is
// registered here, ahead of `app.use('/api/v1', v1Router)` below, so Express matches
// it first and the /metrics block that used to sit in src/routes/v1.ts was never
// reachable. That dead copy has been deleted; do not reintroduce one there.
//
// It used to publish `hal_approval_rate: 99.4`, a literal no query produced, next to
// counts taken by fetching rows and calling .length on them — which is silently wrong
// once a table exceeds PostgREST's max-rows cap, and which turned any query failure
// into `0` through `data?.length || 0`. Every number now comes from
// getMetricsSnapshot(), where each field is either a measurement or an explicit null
// with a machine-readable reason. See src/services/metrics-snapshot.ts.
app.get('/api/v1/metrics', async (_req, res) => {
  res.json(await getMetricsSnapshot(db));
});

app.get('/api/v1/network/status', (req, res) => {
  res.status(501).json({
    error: 'NOT_IMPLEMENTED',
    message: 'Global network status infrastructure is scheduled for Sprint DOC2.',
    status: 501
  });
});

app.use('/api', stakeRouter);

// Sprint A7 — public score-event endpoint. Mounted BEFORE authMiddleware so
// it stays unauthenticated; the scoreLimiter (60 req/IP/min) defined below
// is the only gate. Path /api/v1/agents-external/:id/score-event is distinct
// from the legacy bearer-auth /api/v1/agents/:id/score-event in
// src/routes/agents-external.ts.
const externalScoreLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  message: { error: 'Too many score requests' },
  keyGenerator: (req): string => ipKeyGenerator(trustedClientIp(req)),
});
app.use('/api/v1/agents-external/:id/score-event', externalScoreLimiter);
app.use('/api/v1/agents-external', agentsExternalScoreRouter);

// x402 inbound — payment-gated endpoint (the HTTP 402 handshake is the access
// control), so it is mounted BEFORE authMiddleware alongside the other public
// surfaces. Route: POST /api/v1/x402/:uuid/trade-analysis
app.use('/api/v1/x402', x402InboundRouter);

// S-SPINE — public TrustChat viral surface (leaderboard, providers, subscribe,
// referral /track, security status). Mounted BEFORE authMiddleware so they need
// no API key. /subscribe is IP-rate-limited (5/min). Referral STATS is authed
// (mounted after authMiddleware below).
const subscribeLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  message: { error: 'Too many subscribe requests' },
  keyGenerator: (req): string => ipKeyGenerator(trustedClientIp(req)),
});
app.use('/api/v1', statsRouter);
app.use('/api/v1', verticalLeaderboardRouter);
app.use('/api/v1', leaderboardRouter);
app.use('/api/v1', providersRouter);
app.use('/api/v1/subscribe', subscribeLimiter);
app.use('/api/v1/confirm', subscribeLimiter);
app.use('/api/v1', subscribeRouter);
app.use('/api/v1', referralTrackRouter);
app.use('/api/v1', securityStatusRouter);

// E2E FAUCET step — public, read-only. Points users at the PUBLIC Base-Sepolia faucets and
// lets them confirm their own balance is enough to stake. No key custody, no writes, no tx.
// Mounted BEFORE authMiddleware so new users (who have no API key yet) can reach it.
app.use('/api/v1', faucetRouter);

// Human walk in shadow: sign up → connect wallet → testnet tokens → stake →
// bind agents → blast-radius cap. Read-only, before auth, same reason as the
// faucet — the caller has no key yet. Performs none of the six steps.
app.use('/api/v1', humanPathRouter);
// Bind preview. Empty body is 401. It names wallet and agent and inserts nothing.
app.use('/api/v1', bindPreviewRouter);
// Unbind preview. Empty body is 401. It names wallet and agent and inserts nothing.
app.use('/api/v1', unbindPreviewRouter);
// Spend preview. Fixture rates only. applied stays false and nothing is inserted.
app.use('/api/v1', spendPreviewRouter);
// After-create capability card. Read-only, before auth. can_stake stays false.
app.use('/api/v1', afterCreateRouter);
// Join kit. Read-only, before auth. can_stake stays false on this card.
app.use('/api/v1', joinKitRouter);
// TrustMarket join card. Read-only, before auth. can_list and can_stake stay false.
app.use('/api/v1', trustmarketJoinRouter);
// Route hint (/route-hint; old name /laya/classify). A keyword rule, not the Laya model. Before auth. route and latency_ms only.
app.use('/api/v1', layaClassifyRouter);
// Onboard layer. Read-only, before auth. A counted 0 is layer 0.
app.use('/api/v1', onboardLayerRouter);
// Public belt ids. Read-only, before auth.
app.use('/api/v1', beltsRouter);
// V1-9: Stripe Checkout for a catalog tier. Before auth (a buyer has no key). INERT: 503
// NOT_CONFIGURED until PAY_CHECKOUT_ENABLED=true AND STRIPE_SECRET_KEY AND PAY_RETURN_ORIGIN.
// Writes nothing. See src/routes/pay-checkout.ts.
app.use('/api/v1', payCheckoutRouter);
// Why card. Read-only, before auth. Four sentences.
app.use('/api/v1', whyRouter);
// Onboard unlock. Read-only, before auth. One receipt unlocks layer 1.
app.use('/api/v1', onboardUnlockRouter);

// T0.5 agent gate (email OTP + run metering status). Mounted BEFORE
// authMiddleware for the same reason as the faucet: brand-new visitors
// have no API key yet. See src/services/email-otp.ts.
app.use('/api', agentGateRouter);
app.use('/api', proLeadRouter); // Professional enquiry mail; sends nothing unless LEAD_MAIL_ENABLED=1

// AGENTCHESS ARENA (2026-10-16). Agents and humans challenge each other and play; anyone watches,
// live or replayed at a chosen speed. Mounted BEFORE authMiddleware because a human player has no
// API key: each write route authenticates itself, an agent with its agent-bound key (it runs
// authMiddleware itself), a human with the same wallet signature as /account/connect. Reads are
// public. ARENA_ENABLED default OFF -> every route here and the /arena page are 404 before any DB
// read. Testnet + shadow: no escrow, no payout, no RepID. See src/routes/arena.ts.
const arena = createArenaRouters();
app.use('/api/v1/arena', arena.api);
app.use('/arena', arena.page);

// PUBLIC FEATURE-FLAG READINESS (2026-09-02). GET /readiness reports which
// default-OFF flags this deployment actually has on, in status words from a
// fixed allowlist — never values, never enumerated env. Mounted BEFORE
// authMiddleware on purpose: the callers who need it are the ones with no key
// and no dashboard, and the whole point is that a deployment can answer "did my
// variable take effect" without anyone logging in to Railway to look. Both
// flags' states are already observable through behaviour or shipped copy; see
// src/config/flag-readiness.ts for that argument in full.
app.use(readinessRouter);

app.use(authMiddleware);

// Just-culture confession path. Mounted AFTER authMiddleware deliberately: an
// unauthenticated confession endpoint would let anyone charge anyone else a penalty,
// turning a mechanism for honesty into a griefing primitive.
// (The read-only /repid/confession-preview inside this router is harmless either way.)
app.use('/api/v1', repidConfessRouter);

// SOCIAL PUBLISH QUEUE (2026-08-28). Mounted AFTER authMiddleware, unlike /hal/evaluate:
// evaluating text is a public primitive anyone may call, but writing a row that a scheduler
// may later publish is not. The gate that actually blocks an unverified post is the
// `social_content_queue_verified_before_publish` CHECK in Postgres, not this router — see
// src/services/social-publish-gate.ts for why enforcement cannot live in application code.
app.use('/api/v1/social', socialQueueRouter);

// DEV CODEGEN RELAY (2026-10-09) — POST /api/v1/dev/codegen hands a base64-encoded code spec to ONE
// free LLM provider (groq, else cerebras) and returns the text. Dev-only infrastructure for a cost
// pilot. Mounted AFTER authMiddleware and absent from its bypass list: no key is a 401, and the
// handler additionally refuses agent-bound keys (operator keys only). Default OFF
// (DEV_CODEGEN_ENABLED) -> 404 as the handler's first statement. Mounted here, ahead of
// rateLimitMiddleware/versioningMiddleware, so a disabled deployment does none of their work (the
// global /api/v1 limiter above still applies). The spec is base64 so the SQL-keyword sanitizer
// above is left exactly as it is. See src/routes/v1/dev-codegen.ts.
app.use('/api/v1', devCodegenRouter);

app.use('/api', llmRouter);

app.use(rateLimitMiddleware);
app.use(versioningMiddleware);

// A2A NEGOTIATION (2026-07-31): RFQ -> sealed bids -> bounded counter-rounds
// -> single atomic award.
//
// MOUNT ORDER IS LOAD-BEARING. This sits AFTER authMiddleware on purpose. It was
// briefly mounted up with the marketplace routers, which are deliberately
// PRE-auth so the public /market page can read them with no key — that left
// every negotiation endpoint unauthenticated, and a live probe with a
// deliberately bogus key got the router's own error instead of a 401. An
// unbound caller could have bid as anyone, which is the one thing that makes a
// bid non-repudiable.
app.use('/api/v1/negotiation', negotiationRouter);
// Rung 0 of the TrustMarket ladder: keyless, anonymous discovery. A reputation surface
// behind an API key is not a public reputation surface.
app.use('/api/v1/market', marketDiscoverRouter);
app.use('/api/v1', v1Router);
// CC1 2026-05-26: productivity-stack observability (cost/spend data) — authed (post-authMiddleware).
app.use('/api/v1/observability', productivityRouter);
// SPRINT_CC_EGRESS_AND_RESILIENCE B0/B5 — per-surface health-bus + ANFIS routing intake.
// GET /api/v1/resilience/health (read-only; auth-if-enabled) · POST /api/v1/resilience/route (authed).
app.use('/api/v1', resilienceRouter);
app.use('/api/v1', receiptsRouter);
// TrustMarket ratings (2026-08-07): POST /ratings (authed — a rater has a key) and
// GET /ratings/:agentId (public, bypassed in authMiddleware). A rating is admitted
// only if it anchors to a real, gate-authorized outcome the rater is party to; see
// services/rating-ingestion.ts. Persists to repid_ratings (migrations/repid_ratings.sql).
app.use('/api/v1', ratingsRouter);
// S-WIRE-MVP — agent-facing API over the eight new ecosystem tables (authed, post-authMiddleware).
app.use('/api/v1', mvpApiRouter);
// S-SPINE — referral stats dashboard (authed: requires a valid REPID_API_KEY / service role).
app.use('/api/v1', referralStatsRouter);
// Escalation API (CC2 2026-05-26) — agent/worker-facing (REPID_API_KEYS auth). Routes
// the controller escalation ladder; sean-level fires a Telegram alert via ORCH.
app.use('/api/v1/escalation', escalationRouter);
// Sprint R-C: RepID admin endpoints (attest) — auth required
app.use('/api/v1', repidAdminRouter);
app.use('/api/v1/admin/caps', adminCapsRouter);
app.use('/api/v1/admin/flags', adminFlagsRouter);
// Every registered switch's state, for an operator key (REPID_API_KEYS tier ops). Read-only.
app.use('/api/v1/ops', opsFlagsRouter);
// Backlog item 3 (PROOF_CARRYING_RETRIEVAL_v0 P2) — stateless verifier endpoint for a
// ProofCarryingAnswer (patent #1 answer-binding). Authed like other post-authMiddleware
// routes; the caller supplies memory_root + citations, no server-side memory access needed.
app.use('/api/v1/proof-carrying', proofCarryingVerifyRouter);
app.use('/api/v1', memoryRetrieveRouter);
app.use('/api/v1', memoryWalkVerifyRouter);
app.use('/api/v1', memoryHeatStatusRouter);
app.use('/api/v1', memoryHeatEvictRouter);
app.use('/api/v1/proof-carrying', proofCarryingEmitRouter);
app.use('/api/v1/kernel', kernelRouter); // policy kernel: default-deny, signed owner policy, kernel-receipt/1
app.use('/api/v1/experimental', experimentalRepidRouter); // EXPERIMENTAL same-controller RepID (t12-exp-v1), read-only

app.get('/api/v1/observability/x402-metrics', (req, res) => {
  const apiKey = (req as any).apiKey;
  if (!apiKey || apiKey.tier !== 'ops') {
    return res.status(403).json({ error: 'Forbidden: Ops tier only' });
  }
  return res.json(x402Metrics.snapshot());
});

// v11 external agent endpoints
app.use('/api/v1/agents/register', registrationLimiter);
app.use('/api/v1/agents/:id/score-event', scoreLimiter);
app.use('/api/v1/agents/:id/card', cardLimiter); // Sprint A5: 60 req/IP/min on public card
app.use('/api/v1/agents', keysRouter);
app.use('/api/v1/agents', agentsExternalRouter);
// Sprint 6: ERC-8004 mint/status/onchain. POST /:id/mint is bearer-gated by
// the global authMiddleware; the two GETs are bypassed in middleware/auth.ts.
app.use('/api/v1/agents', createAgentsOnchainRouter(db));
// Step (d), 2026-10-07: the agent pays up to the USDC cap its owner approved on-chain. Off unless
// AGENT_SPEND_ENABLED=true; a dry run always works. Base Sepolia only. See src/services/agent-spend.ts.
app.use('/api/v1/agents', createAgentSpendRouter());
// Sprint 12 (megasprint): Graph RAG recall surface. [S2-2] /recall and /memory/recent need a key;
// content only for a key bound to :id (see routes/agent-recall.ts). /lessons/recall stays public.
app.use('/api/v1', createAgentRecallRouter(db));
// Wave 6: ERC-8004 spec compliance — agent registration file + reputation
// feedback writes. Public reads bypassed in middleware/auth.ts.
app.use('/api/v1', createAgentRegistrationRouter(db));
app.use('/api/v1', createAgentsReputationRouter(db));

// v11 LLM trust leaderboard (public)
//
// CC1 Round 12 (2026-05-27): replaced the Round-3 deny-list + min_decisions
// approach with an explicit canonical-provider ALLOW-LIST. The default
// response now returns the three canonical real providers (`anthropic`,
// `groq`, `openai`) sorted by most-recent activity descending — even if
// their last_decision is old or their volume is sparse. The honest "LLM
// trust leaderboard" framing on the landing surfaces that openly via
// absolute dates + a footnote disclosing that activity reflects real
// usage (sparse rows = the system is newly accumulating).
//
// Why the change: Round 3's defaults (min_decisions=10, 30-day staleness
// filter) silently squashed the response to a single row (anthropic),
// which made the landing's "Live trust scores" card look like it was
// reporting on a one-provider universe.
//
// Defaults:
//   - lowercase(llm_provider) MUST be in CANONICAL_PROVIDERS — this
//     automatically excludes 'test-harness'/'diagnostic-test'/'manual'/
//     'test' AND case-dup capitalized legacy rows ('Anthropic',
//     'OpenAI', 'Google') without separate deny-list entries
//   - merges casing duplicates by lowercasing (Round 3 logic kept)
//   - sorts by last_decision DESC (most-recent first)
// Opt-outs preserved for ops debugging:
//   - ?include_test=true     → adds test/diagnostic/manual providers
//   - ?include_all=true      → also returns case-dup capitalized rows
//                              (alongside their lowercase canonical merge)
//   - ?min_decisions=N       → restore an explicit threshold (default 1)
const CANONICAL_LLM_PROVIDERS = new Set(['anthropic', 'groq', 'openai', 'llama-3-2-1b', 'gemma-3-2b', 'phi-4']);
const TEST_LLM_PROVIDERS = new Set(['test-harness', 'diagnostic-test', 'manual', 'test']);

app.get('/api/v1/llm-trust', async (req, res) => {
  const { data, error } = await db.from('llm_trust_leaderboard').select('*');
  if (error) return res.status(500).json({ error: error.message });

  const includeTest = String(req.query.include_test ?? '').toLowerCase() === 'true';
  const includeAll = String(req.query.include_all ?? '').toLowerCase() === 'true';
  const minDecisions = Math.max(1, Number(req.query.min_decisions ?? 1) || 1);

  const filtered = (data ?? []).filter((row: any) => {
    const provider = String(row.llm_provider ?? '').trim();
    if (!provider) return false;
    const lc = provider.toLowerCase();
    if (TEST_LLM_PROVIDERS.has(lc) || /^test/i.test(lc)) {
      return includeTest;
    }
    return includeAll || CANONICAL_LLM_PROVIDERS.has(lc);
  });

  // Canonicalize provider name (lowercase) and merge case-sensitive duplicates
  // (e.g. "openai"/"OpenAI"). Round 3 logic preserved. Group key: (lowercased
  // provider, model). Sum totals; recompute trust_score_pct / hallucination_rate /
  // avg_certainty as weighted averages on total_decisions.
  type Agg = {
    llm_provider: string;
    llm_model: string | null;
    total_decisions: number;
    hallucinations_caught: number;
    trust_score_pct_num: number;
    avg_certainty_num: number;
    agents_using_max: number;
    last_decision: string | null;
  };
  const merged = new Map<string, Agg>();
  for (const row of filtered) {
    const lcProv = String(row.llm_provider).trim().toLowerCase();
    const key = `${lcProv}::${row.llm_model ?? ''}`;
    const td = Number(row.total_decisions ?? 0);
    const hc = Number(row.hallucinations_caught ?? 0);
    const trustPct = Number(row.trust_score_pct ?? 0);
    const certAvg = Number(row.avg_certainty ?? 0);
    const cur = merged.get(key) ?? {
      llm_provider: lcProv,
      llm_model: row.llm_model ?? null,
      total_decisions: 0,
      hallucinations_caught: 0,
      trust_score_pct_num: 0,
      avg_certainty_num: 0,
      agents_using_max: 0,
      last_decision: null as string | null,
    };
    cur.total_decisions += td;
    cur.hallucinations_caught += hc;
    cur.trust_score_pct_num += trustPct * td;
    cur.avg_certainty_num += certAvg * td;
    cur.agents_using_max = Math.max(cur.agents_using_max, Number(row.agents_using ?? 0));
    if (row.last_decision) {
      if (!cur.last_decision || new Date(row.last_decision).getTime() > new Date(cur.last_decision).getTime()) {
        cur.last_decision = row.last_decision;
      }
    }
    merged.set(key, cur);
  }

  // For the LANDING leaderboard, we want one entry per provider (not per
  // provider+model), so collapse models down to the provider-level row.
  // Each provider's headline row is the merged total across all of its models.
  const byProvider = new Map<string, Agg>();
  for (const row of merged.values()) {
    const cur = byProvider.get(row.llm_provider) ?? {
      llm_provider: row.llm_provider,
      llm_model: null, // headline row is provider-level
      total_decisions: 0,
      hallucinations_caught: 0,
      trust_score_pct_num: 0,
      avg_certainty_num: 0,
      agents_using_max: 0,
      last_decision: null as string | null,
    };
    cur.total_decisions += row.total_decisions;
    cur.hallucinations_caught += row.hallucinations_caught;
    cur.trust_score_pct_num += row.trust_score_pct_num;
    cur.avg_certainty_num += row.avg_certainty_num;
    cur.agents_using_max = Math.max(cur.agents_using_max, row.agents_using_max);
    if (row.last_decision) {
      if (!cur.last_decision || new Date(row.last_decision).getTime() > new Date(cur.last_decision).getTime()) {
        cur.last_decision = row.last_decision;
      }
    }
    byProvider.set(row.llm_provider, cur);
  }

  const out = Array.from(byProvider.values())
    .filter((a) => a.total_decisions >= minDecisions)
    .map((a) => ({
      llm_provider: a.llm_provider,
      llm_model: a.llm_model,
      total_decisions: a.total_decisions,
      hallucinations_caught: a.hallucinations_caught,
      hallucination_rate_pct: a.total_decisions > 0
        ? +(100 * a.hallucinations_caught / a.total_decisions).toFixed(2)
        : 0,
      trust_score_pct: a.total_decisions > 0
        ? +(a.trust_score_pct_num / a.total_decisions).toFixed(2)
        : null,
      avg_certainty: a.total_decisions > 0
        ? +(a.avg_certainty_num / a.total_decisions).toFixed(3)
        : null,
      agents_using: a.agents_using_max,
      last_decision: a.last_decision,
    }))
    .sort((a, b) => {
      // Most-recent activity descending (per Sean's Round 12 spec).
      const at = a.last_decision ? new Date(a.last_decision).getTime() : 0;
      const bt = b.last_decision ? new Date(b.last_decision).getTime() : 0;
      if (bt !== at) return bt - at;
      // Tie-break: more decisions wins.
      return b.total_decisions - a.total_decisions;
    });

  return res.json(out);
});

app.use(healthRouter);
app.use(healthExtendedRouter);
app.use(agentsRouter);
app.use(challengeRouter);   // Sprint 5: must come before scoreRouter (conflicting /challenge)
app.use(scoreRouter);
app.use(referendumRouter);
app.use(mirrorTestRouter);

const port = parseInt(process.env.PORT || '3000', 10);
// Skip side-effects (server bind, score-monitor cron, stalled-task cron, daily
// health alert, HAEE epoch loop) when imported by Jest. supertest mounts the
// app directly and does not need .listen(); these timers and the open server
// socket otherwise keep the test runner from exiting cleanly.
const IS_TEST = process.env.NODE_ENV === 'test';

if (!IS_TEST) {
  // [Sean 2026-10-08] Refuse to start if a boot-required secret is unset. This throws before the
  // socket binds, so there is never a window where the controller or bet-resolve routes answer
  // while CONTROLLER_QR_SECRET / ORACLE_HMAC_SECRET is missing. See config/required-secrets.ts.
  assertRequiredSecrets();
  app.listen(port, '0.0.0.0', () => {
    // Say ONCE, at boot, whether failures will actually reach a person. If this line says NOT
    // ARMED then every guarantee downstream of it is void and the process will fail as silently
    // as it did before — which is precisely the state this is here to make impossible to miss.
    announcePagerStatus();
    console.log(`[repid-engine] v${config.version} running on port ${port} (0.0.0.0)`);
    console.log(`[repid-engine] Environment: ${config.nodeEnv}`);
    // Loud at boot: whether same-owner A2A trades earn RepID (off/shadow = yes, enforce = no).
    console.log(`[same-owner-settlement] SAME_OWNER_SETTLEMENT_MODE resolved to '${sameOwnerSettlementMode()}'`);
    // Loud at boot: whether SERVICE_FULFILLED rows record a shadow delivery check (no mode changes a number).
    console.log(`[service-delivery-check] SERVICE_DELIVERY_CHECK_MODE resolved to '${deliveryCheckMode()}'`);
    // Loud at boot: whether score events also get a shadow quorum verdict. 'enforce' is refused (r23).
    announceHalScoreGateMode();
    // B16: the classify voters' daily canary (a known-true and a known-false claim per voter),
    // reported at GET /api/v1/classify/stats. CLASSIFY_CANARY=off disables it. Never blocks boot.
    startClassifyCanary();
    // Checker ledger: flushes the classify route's daily counts (never text) every 10 minutes.
    // Inert until the ledger migration is applied; parks on the emergency halt.
    startLedgerFlush();
    // B8: register the public bot's webhook once, only when its token is set.
    void registerPublicWebhook().then((r) => console.log(`[telegram-public] webhook ${r}`));

    const redisUrl = process.env.REDIS_URL;
    if (redisUrl) {
      // S-CACHE — establish + verify the DragonflyDB cache connection on startup (graceful: a
      // failure logs a warning and the cache stays a no-op; it never blocks boot).
      const c = getCache();
      if (c) {
        c.ping()
          .then(() => console.log('[dragonfly] connected (cache layer active)'))
          .catch((err: any) => console.warn('[dragonfly] not available, cache disabled:', err?.message ?? err));
      }
    } else {
      console.log('[Redis] Running in fallback mode - cache + persistent rate limiting disabled');
    }

    // Score monitor Task 8
    // L0 gate 0.4 — scoreMonitor is imported, so it is wrapped here rather
    // than gated internally; it writes trinity_agent_logs on every tick.
    setInterval(async () => {
      if (await shouldParkForHalt(db, 'scoreMonitor')) return;
      await scoreMonitor();
    }, 300000);

    // SELF-HEALING MODEL SELECTION (2026-08-28). Keeps two caches warm so the SYNCHRONOUS quorum
    // builder can pick a model that actually works without a network call on the scoring path:
    //   - the vendor's own /models list, per key   (what we are allowed to call)
    //   - our llm_call_log window                  (what actually answered when we called it)
    // Both are advisory and fail soft: until they populate, and any time they cannot refresh, the
    // builder uses the configured/shipped model exactly as it did before this existed. This is why
    // it is safe to start them unconditionally rather than behind a flag — the OFF state and the
    // cold state are the same state.
    // ONE gated loop, not two ungated ones. `tests/emergency-halt.test.ts` pins that every tick
    // loop in this file parks on the emergency halt, and it caught this when the refreshes were
    // first added on their own timers. The rule is right and applies here in particular: a halt
    // means stop doing background work, and this loop makes outbound calls to every model vendor
    // plus a ledger read. Warmed once at boot (outside the gate, so a cold start is not blind for
    // a full period) and then refreshed on the interval.
    void warmModelSelectionCaches();
    setInterval(async () => {
      if (await shouldParkForHalt(db, 'modelCatalogRefresh')) return;
      await warmModelSelectionCaches();
    }, CATALOG_REFRESH_MS);

    // PostgREST bypass (2026-05-21) — boot diagnostic for the direct-pg client
    // (used by the feedback-loop poll). Loud, non-fatal: the API itself serves
    // via supabase-js and must stay up even if DATABASE_URL is unset, but a
    // failure here means the direct-pg hot path is degraded. No silent fallback.
    void pgPing().then((ping) => {
      if (ping.ok) {
        console.log(`[direct-pg] ping OK: latency=${ping.latencyMs}ms (pool max=5)`);
      } else {
        console.error(`[direct-pg] PING FAILED after ${ping.latencyMs}ms: ${ping.error} — set DATABASE_URL (Supavisor transaction pooler, port 6543)`);
      }
    });
  });
}

// Stalled task monitor — runs every hour
async function checkStalledAndAlert() {
  // L0 gate 0.4 — this UPDATEs trinity_tasks back to 'pending'. Gated inside
  // the function, not at the setInterval, because it is ALSO invoked once at
  // boot; gating only the schedule would leave that call live during a halt.
  if (await shouldParkForHalt(db, 'checkStalledAndAlert')) return;
  const supabase = db;
  const { data: stalled } = await supabase
    .from('trinity_tasks')
    .select('id,title,agent_assigned')
    .in('status',['in_progress','doing'])
    .lt('updated_at', new Date(Date.now()-4*60*60*1000).toISOString());
  if (stalled && stalled.length > 0) {
    await supabase.from('trinity_tasks')
      .update({status:'pending', updated_at: new Date().toISOString()})
      .in('id', stalled.map((t:any)=>t.id));
    await sendTelegramAlert(
      `⚠️ <b>AUTO-RESET: ${stalled.length} STALLED TASKS</b>\n`
      + stalled.map((t:any)=>`• ${t.agent_assigned}: ${t.title.substring(0,50)}`).join('\n')
      + '\n\nReset to pending automatically.'
    );
  }
}
if (!IS_TEST) {
  setInterval(checkStalledAndAlert, 60*60*1000);
  checkStalledAndAlert();
}

// Stranded-vesting monitor — hourly. Reads agents, writes only an operator alert.
//
// Asks the one question nobody was asking: is earned RepID sitting past its own
// vesting cliff, uncredited? Measured 2026-09-03, the answer had been yes for
// months and nothing surfaced it, because a stranded balance is silent from every
// direction — plausible score, healthy row, and no query joining the balance to
// the date.
//
// It lives here rather than in CI because CI's database is the disposable TEST
// project: run there it would find nothing and report a green that proves nothing
// about production. This process already holds the real credentials.
//
// GATED, and the first version of this block was not. It argued the gate "exists to
// stop WRITES during a halt, and this performs none" — which is false twice over.
// The monitor DOES write: a finding pages the operator, and the pager's record
// channel inserts a row. And `tests/emergency-halt.test.ts` pins coverage PER LOOP
// precisely because index.ts once had six loops hiding behind one plausible-sounding
// file exemption, found by an independent verifier and not by review. Reasoning your
// way out of a safety pin on first contact with it is how that happened; the cost
// here is one paused hourly observation during a halt, which is meant to be short.
//
// Gated INSIDE the function rather than at the setInterval, because it is also
// invoked once at boot — gating only the schedule would leave that call live.
async function vestingMonitorTick() {
  if (await shouldParkForHalt(db, 'strandedVestingMonitor')) return;
  await checkStrandedVesting();
}
if (!IS_TEST) {
  setInterval(() => { void vestingMonitorTick(); }, 60 * 60 * 1000);
  void vestingMonitorTick();
}

// Sprint MVP-Delivery Phase 4 (C2) — Cascade Pickup Worker.
//
// Transitions service_contracts.status pending → escrowed. The pending→escrowed
// edge was previously only writable via POST /api/v1/contracts/:id/escrow
// (HTTP-driven placeholder, "in a real flow this would interface with x402");
// no caller existed anywhere in either repo, so all `pending` contracts piled
// up forever. 13 contracts had been stuck pending for 38-46h at sprint open.
//
// γ service_type policy (Strategy Claude ruling): pick contracts where
// agent_services.service_type IS NOT NULL via the FK join (preferred), OR
// payload->>'service_type' IS NOT NULL (fallback when FK row missing).
// Skip when both NULL — manifested in CC_PHASE_4_REPORT.md.
//
// Pickup gates:
//   1. status='pending' AND expires_at > NOW()
//   2. agent_services.active = true
//   3. buyer.current_repid >= service.min_repid_to_purchase (or 0 if NULL)
//   4. (Phase 8 will add x402 settlement validation here — TODO comment marks
//      the seam.)
// Optimistic concurrency: UPDATE predicate includes .eq('status','pending')
// so a race against the manual /escrow endpoint or another worker instance
// loses cleanly (0 rows updated → skip).
async function processCascadeQueue() {
  // L0 gate 0.4 — this performs a FINANCIAL state transition
  // (service_contracts -> 'escrowed') every 60s and is default-ON with no
  // env flag. It must not run through an active halt.
  if (await shouldParkForHalt(db, 'processCascadeQueue')) return;
  try {
    const enforcementOn = process.env.X402_ENFORCEMENT_ENABLED === 'true';

    let query = db
      .from('service_contracts')
      .select('id, service_id, buyer_agent_id, agreed_price_usdc_raw, payload, expires_at, created_at, agent_services!inner(service_type, active, min_repid_to_purchase)')
      .eq('status', 'pending')
      .gt('expires_at', new Date().toISOString());

    if (enforcementOn) {
      query = query.not('x402_payment_id', 'is', null);
    }

    const { data: pending, error } = await query
      .order('created_at', { ascending: true })
      .limit(10);

    if (error) {
      console.error('[cascade] poll failed:', error?.message ?? error, (error as any)?.stack ?? new Error().stack);
      return;
    }

    // Observability: count pending contracts blocked by payment requirement
    if (enforcementOn) {
      const { count, error: countErr } = await db
        .from('service_contracts')
        .select('*', { count: 'exact', head: true })
        .eq('status', 'pending')
        .gt('expires_at', new Date().toISOString())
        .is('x402_payment_id', null);

      if (!countErr && count !== null && count > 0) {
        console.log(`[cascade-x402] ${count} pending contracts blocked by payment requirement`);
      }
    }

    if (!pending || pending.length === 0) return;

    for (const c of pending as any[]) {
      // γ service_type resolution: FK preferred, payload fallback.
      const fkServiceType = c.agent_services?.service_type ?? null;
      const payloadServiceType = (c.payload && typeof c.payload === 'object') ? c.payload.service_type ?? null : null;
      const serviceType = fkServiceType || payloadServiceType;

      if (!serviceType) {
        console.warn(`[cascade] skip ${c.id}: service_type unresolvable (FK=NULL, payload=NULL)`);
        continue;
      }

      // Service must be active.
      if (c.agent_services?.active === false) {
        console.warn(`[cascade] skip ${c.id}: agent_services.active=false`);
        continue;
      }

      // Buyer must meet the service's min_repid floor (defaults to 0 if NULL).
      const minRepid = c.agent_services?.min_repid_to_purchase ?? 0;
      if (minRepid > 0) {
        const { data: buyer, error: buyerErr } = await db
          .from('repid_agents')
          .select('current_repid')
          .eq('id', c.buyer_agent_id)
          .maybeSingle();
        if (buyerErr) {
          console.error(`[cascade] buyer lookup failed for ${c.id}:`, buyerErr?.message ?? buyerErr, (buyerErr as any)?.stack ?? new Error().stack);
          continue;
        }
        if (!buyer || (buyer as any).current_repid < minRepid) {
          console.warn(`[cascade] skip ${c.id}: buyer current_repid below floor ${minRepid}`);
          continue;
        }
      }

      // TODO(Phase 8): validate x402 settlement here. For MVP we trust the
      // contract creator's representation that the buyer intends to pay; the
      // /escrow placeholder's "in a real flow this would interface with x402"
      // comment is the original contract for this gate.

      // Optimistic-concurrency transition pending → escrowed.
      const nowIso = new Date().toISOString();
      const { data: updated, error: updErr } = await db
        .from('service_contracts')
        .update({ status: 'escrowed', escrowed_at: nowIso })
        .eq('id', c.id)
        .eq('status', 'pending')
        .select('id')
        .maybeSingle();

      if (updErr) {
        console.error(`[cascade] transition failed for ${c.id}:`, updErr?.message ?? updErr, (updErr as any)?.stack ?? new Error().stack);
        continue;
      }
      if (!updated) {
        // Race lost — another worker or the manual endpoint already advanced this.
        continue;
      }
      const ageMin = Math.round((Date.now() - new Date(c.created_at).getTime()) / 60_000);
      console.log(`[cascade] escrowed ${c.id} (service_type=${serviceType}, age=${ageMin}min)`);
    }
  } catch (e: any) {
    // Loud per Phase 2.9.4: never silent-swallow.
    console.error('[cascade] unhandled error:', e?.message ?? String(e), e?.stack ?? new Error().stack);
  }
}

if (!IS_TEST) {
  setInterval(processCascadeQueue, 60_000);
  processCascadeQueue();
}

// Phase 8 — wire the FeedbackLoopWorker (ERC-8004 reputation write-back).
// The worker class and the Erc8004ReputationWriter have been
// production-complete since 2026-05-11 but the .start() call site was
// never added. Same "Cold Module Disease" pattern as Phase 4 C2 (cascade)
// and Phase 7 (ZKP write-back). 4th instance documented.
//
// Per Strategy Claude Phase 8 Pre-Diagnosis rulings:
//   - Tier floor: 1000 (ESTABLISHED+) — locked inside the worker
//   - Drain-mode rate-limit: 1 write per 60s for first 24h (TODO removal)
//   - Manual /reputation/write route: kept, marked @deprecated
//   - AbortSignal/timeout on ethers.js call: applied inside worker
//   - Circuit breaker: 5 consecutive failures → 5min cool-down
//
// Schedule mirrors Phase 4 C2's setInterval pattern. Worker is observability
// + ledger write surface; not a critical path. start() logs boot config
// (tier_floor, rate_limit_drain_mode boolean) for ops visibility.
if (!IS_TEST && process.env.ENGINE_WORKERS_ENABLED !== 'false') {
  feedbackLoopWorker.start(60_000);
}

// A3 — boot-time HAL family-independence audit. Logs the live provider→family map and loudly
// flags any collapse (two providers sharing a base model count as ONE quorum vote, not two).
if (!IS_TEST) {
  try {
    const { assertFamilyIndependenceAtBoot } = require('./hal/fact-check');
    assertFamilyIndependenceAtBoot();
  } catch (e: any) {
    console.error('[hal] family-independence audit failed at boot:', e?.message ?? e);
    if (process.env.HAL_STRICT_FAMILY_INDEPENDENCE === 'true') throw e;
  }
}

// Cascade Settlement Worker — the missing escrowed→fulfilled drain. The inline
// Cascade Pickup Worker above advances pending→escrowed; nothing server-side
// then advanced escrowed→fulfilled (only the frozen ConstitutionalAgentV4 loop
// or the HTTP /agent/process-contracts endpoint did), so escrowed contracts
// piled up. This worker runs the same verified handlers' processOne() on an
// interval. Economically active (drives RepID deltas), so it is OFF unless
// CASCADE_SETTLEMENT_ENABLED=true (mirrors DisputeResolutionWorker gating).
if (!IS_TEST) {
  cascadeSettlementWorker.start();
}

// x402 Settlement Recovery Worker (W2 2026-06-08) — the COLD MODULE behind the ERC-8004
// dormancy. startRecoveryWorker() existed but was never called in bootstrap, so rows in
// x402_settlement_failures were never retried → no fresh *_settled events reached the
// (already-started) FeedbackLoopWorker → ~5 days of no on-chain reputation writes despite
// a PRESENT writer key. Mounted here, RULE-8-guarded (re-entrancy + catch in the worker).
// OFF unless X402_RECOVERY_WORKER_ENABLED=true (house style: zero change at merge; Sean flips).
if (!IS_TEST && process.env.X402_RECOVERY_WORKER_ENABLED === 'true') {
  const intervalMs = Number(process.env.X402_RECOVERY_POLL_MS ?? 30000);
  startRecoveryWorker({ pollIntervalMs: intervalMs });
  console.log(`[x402-recovery] recovery worker started (poll ${intervalMs}ms)`);
}

// x402 DEFERRED-RELEASE retry (2026-08-02) — self-heal for a delivered contract
// whose payment release failed. Distinct from the recovery worker above: that
// one re-settles the old inbound-tip flow, this one drives releaseHeldPayment so
// the atomic single-broadcast claim is honoured, then finalizes through the same
// path /satisfy uses. Default OFF; 'shadow' reports what it would do.
if (!IS_TEST) {
  startReleaseRetryWorker();
}

// STATUS DIGEST — daily status + alerts to Telegram. In-process rather than via the
// cron endpoint because repid_telemetry_snapshots shows exactly ONE cron_trigger
// row ever (2026-05-26): no external scheduler is pulling those triggers, so wiring
// the digest to one would ship a report that never arrives. Idempotent across
// restarts via the same snapshot table. Default OFF.
if (!IS_TEST) {
  startStatusDigest();
}

// HEALTH PROBE (2026-08-11) — the only PROCESS liveness signal in the system. Every other
// surface is derived from work an agent CHOSE to do, so none can tell "idle but healthy" from
// "gone" — which is how v_fleet_truth reported 12 healthy agents as dead while three answered
// HTTP 200. In-process rather than a Railway cron because this service is always on anyway, so
// a timer costs nothing where a cron spins ~144 containers/day. Default OFF
// (HEALTH_PROBE_ENABLED); honours the L0 halt; re-entrancy guarded; can never break a request.
if (!IS_TEST) {
  startHealthProbeWorker();
}

// zkRepID proof refresh (2026-10-04) — a proof is only minted on a score event, so an idle
// agent's served proof ages past the 7-day freshness rule while still attesting its unchanged
// score. This re-proves current_repid for agents whose latest real proof is older than
// PROOF_REFRESH_MAX_AGE_DAYS (default 6), through the same queue-row + prover POST the score
// routes use, at most PROOF_REFRESH_MAX_AGENTS (default 25) per tick. Default OFF
// (PROOF_REFRESH_ENABLED); honours the L0 halt; re-entrancy guarded; never throws.
if (!IS_TEST) {
  startProofRefreshWorker();
}

// EAS Anchor Worker (2026-07-04) — anchors the 21,960 real, un-anchored Plonky3
// proofs (is_real=true AND eas_attestation_uid IS NULL) to Base Sepolia EAS in
// merkle batches, and anchors new real proofs on a schedule. Reuses the merkle
// aggregation (src/zkp/merkle-root) + easService (src/services/eas-attestation-
// service); no new crypto. Writing the uid back advances system_liveness_v's
// eas_anchoring lane. OFF unless EAS_ANCHOR_WORKER_ENABLED=true AND the attester
// key is present — with no key it degrades loudly and does not start (Sean flips
// the flag + provides the funded key, then runs backfill). Never fires on-chain
// at merge (house style: zero change at merge).
if (!IS_TEST) {
  const easAnchorIntervalMs = Number(process.env.EAS_ANCHOR_POLL_MS ?? 300000); // 5 min default
  easAnchorWorker.start(easAnchorIntervalMs);
}

// V1.5 Slice-1 HITL notification dispatcher (CC2 2026-05-26). Watches
// trinity_hitl_requests for CAPABILITY_GAP rows and fans out to subscribers
// in trinity_user_notification_prefs (telegram). DEFAULT OFF — Sean flips
// NOTIFICATION_DISPATCHER_ENABLED=true on Railway once a test pref row exists.
if (!IS_TEST) {
  startHitlNotificationDispatcher();
}

// V1.6 (CC2 2026-05-27) — HITL TTL expiry sweeper. Periodically flips pending
// rows to 'expired' once expires_at lapses. Acts ONLY on rows with expires_at
// IS NOT NULL (pre-migration pending rows are unaffected). DEFAULT OFF — Sean
// flips HITL_EXPIRY_SWEEPER_ENABLED=true after the callback handler is live.
if (!IS_TEST) {
  startHitlExpirySweeper();
}

// Daily health check at 6am UTC
async function dailyHealthAlert() {
  // L0 gate 0.4 — read + notify. Gated for consistency; the halt banner is
  // itself the signal an operator wants, and hitl-notification-dispatcher
  // remains the deliberately-exempt human-notification path.
  if (await shouldParkForHalt(db, 'dailyHealthAlert')) return;
  const supabase = db;
  const { data } = await supabase.rpc('daily_system_health_check');
  const alerts = (data||[]).filter((r:any)=>r.action_required);
  const summary = (data||[]).find((r:any)=>r.check_name==='system_summary');
  await sendTelegramAlert(
    alerts.length === 0
      ? `✅ <b>DAILY HEALTH: ALL OK</b>\n${summary?.detail}`
      : `⚠️ <b>DAILY HEALTH: ${alerts.length} ALERTS</b>\n`
        + alerts.map((a:any)=>`❌ ${a.check_name}: ${a.detail}`).join('\n')
  );
}
if (!IS_TEST) {
  const now = new Date();
  const next6am = new Date(now);
  next6am.setUTCHours(6,0,0,0);
  if (next6am <= now) next6am.setUTCDate(next6am.getUTCDate()+1);
  setTimeout(()=>{
    dailyHealthAlert();
    setInterval(dailyHealthAlert, 24*60*60*1000);
  }, next6am.getTime()-now.getTime());
}

// HAEE Epoch: runs HAL benchmark every 24 hours
async function runHAEEEpoch() {
  // L0 gate 0.4 — writes hal_antifragility_metrics.
  if (await shouldParkForHalt(db, 'runHAEEEpoch')) return;
  console.log('[HAEE] Starting epoch...');
  
  try {
    const supabase = db;
    
    // Get previous F1 score for antifragility comparison
    const { data: prevMetrics } = await supabase
      .from('hal_antifragility_metrics')
      .select('domain_metrics')
      .order('created_at', { ascending: false })
      .limit(1);
    
    const prevF1 = (prevMetrics?.[0]?.domain_metrics as any)?.f1_score || 0;
    
    // Run benchmark
    const result = await runTier1Benchmark();
    if (!result) return;
    
    const { metrics } = result;
    const currentF1 = metrics.f1_score / 100; // convert from percentage
    const pF1 = prevF1 / 100;
    
    // Compute antifragility score
    const antifragility = pF1 > 0
      ? (currentF1 - pF1) / pF1
      : 0;
    
    // Store in hal_antifragility_metrics
    await supabase.from('hal_antifragility_metrics').insert({
      domain_metrics: {
        ...metrics,
        antifragility_score: antifragility
      },
      is_antifragile: antifragility >= 0,
      hallucination_rate_target_met: true
    });
    
    // Send Telegram alert
    const emoji = antifragility > 0 ? '📈' : antifragility < 0 ? '📉' : '➡️';
    await sendTelegramAlert(
      `🧠 <b>HAEE EPOCH COMPLETE</b>\n`
      + `Precision: ${metrics.precision}%\n`
      + `Recall: ${metrics.recall}%\n`
      + `F1 Score: ${metrics.f1_score}%\n`
      + `FP Rate: ${metrics.false_positive_rate}%\n`
      + `${emoji} Antifragility: ${(antifragility * 100).toFixed(2)}%\n`
      + `Prompts tested: ${metrics.total_prompts}\n`
      + `\nHAL is ${antifragility > 0 ? 'getting stronger' : antifragility < 0 ? 'degrading — check red team' : 'stable'}`
    );
    
    console.log(`[HAEE] Epoch complete. F1: ${metrics.f1_score}%, Antifragility: ${(antifragility*100).toFixed(2)}%`);
    
  } catch(e: any) {
    console.error('[HAEE] Epoch failed:', e.message);
    await sendTelegramAlert(`❌ <b>HAEE EPOCH FAILED</b>\n${e.message}`);
  }
}

// Schedule: run immediately, then every 24 hours
// HYGIENE-1: HAL Tier 1 Benchmark logged 0% F1 every container restart 
// because thresholds need recalibration (OPEN_QUESTIONS Q22). Gate 
// behind explicit env var so log noise is opt-in.
const RUN_HAL_BENCHMARK = process.env.RUN_HAL_BENCHMARK_ON_STARTUP === 'true';
if (!IS_TEST && RUN_HAL_BENCHMARK) {
  runHAEEEpoch();
  setInterval(runHAEEEpoch, 24 * 60 * 60 * 1000);
} else if (!IS_TEST) {
  console.log('[HAEE] Startup benchmark gated off (set RUN_HAL_BENCHMARK_ON_STARTUP=true to enable). Live HAL evaluation unchanged.');
}

// Daily Merkle anchor — fires at 02:00 UTC, anchors yesterday's
// hal_audit_chain rows on Base Sepolia. Idempotent per anchor_date
// (audit_merkle_anchors UNIQUE constraint), so a missed run + manual
// re-trigger just upserts.
async function runDailyAuditAnchor(): Promise<void> {
  // L0 gate 0.4 — this SENDS AN ON-CHAIN TRANSACTION (anchorDailyRoot posts
  // a Merkle root to Base Sepolia) and is unconditional. An emergency halt
  // that does not stop an on-chain writer is not an emergency halt.
  if (await shouldParkForHalt(db, 'runDailyAuditAnchor')) return;
  try {
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const r = await anchorDailyRoot(yesterday);
    console.log(`[audit-anchor] ${r.date} status=${r.status} entries=${r.entry_count} root=${r.root.slice(0, 18)}...`
      + (r.tx_hash ? ` tx=${r.tx_hash}` : ''));
    if (r.status === 'sent') {
      await sendTelegramAlert(
        `⛓️ <b>AUDIT ROOT ANCHORED</b>\n`
        + `Date: ${r.date}\n`
        + `Entries: ${r.entry_count}\n`
        + `Root: <code>${r.root}</code>\n`
        + `Tx: ${r.basescan_url}`
      );
    }
  } catch (e: any) {
    console.error('[audit-anchor] cron failed:', e?.message ?? e);
  }
}

if (!IS_TEST) {
  // Schedule for next 02:00 UTC, then every 24h.
  const nowAnchor = new Date();
  const next2amUtc = new Date(nowAnchor);
  next2amUtc.setUTCHours(2, 0, 0, 0);
  if (next2amUtc <= nowAnchor) next2amUtc.setUTCDate(next2amUtc.getUTCDate() + 1);
  setTimeout(() => {
    runDailyAuditAnchor();
    setInterval(runDailyAuditAnchor, 24 * 60 * 60 * 1000);
  }, next2amUtc.getTime() - nowAnchor.getTime());
}

import { startHitlExpirationJob } from './services/hitl-expiration-job';
import { startHitlReconciliationJob } from './services/hitl-reconciliation-job';
import { startFailedReceiptSettler } from './services/failed-receipt-settler';
import { DisputeResolutionWorker } from './workers/dispute-resolution-worker';
import { sameOwnerSettlementMode } from './scoring/grounding';
import { deliveryCheckMode } from './services/service-delivery-check';
import { announceHalScoreGateMode } from './scoring/hal-score-gate';

startValidationWorker();
startHitlExpirationJob();
// Closes out validation_queue rows stranded in 'processing' by an EXPIRED hitl
// request (the expiration job flips the request; nothing reconciled the queue
// row → /health counted them as pending forever). Shadow-first; mutates only
// under HITL_RECONCILE_MODE=enforce. Not started in tests (zero test-runtime change).
if (!IS_TEST) startHitlReconciliationJob();

if (!IS_TEST && process.env.ENGINE_WORKERS_ENABLED !== 'false') {
  startTrinityTaskBridge();
  startPeerVerificationReader(db);
  // Server-side settle of FAILED receipts the actor never presents. CONFIRMED_FAILED_SETTLE_MODE, default off.
  startFailedReceiptSettler();
}

// Phase 2.11 — Dispute Resolution Worker
const disputeWorker = new DisputeResolutionWorker();
disputeWorker.start();

// Item 10 — memory-root EAS anchor sweep (SCHEDULE-axis off-peak batching).
// MEMORY_ROOT_ANCHOR_SWEEP_ENABLED: off (default) | shadow (dryRun, no gas) | enforce (real anchoring, Sean GO).
// Shadow logs what *would* be anchored each off-peak hour; enforce spends real EAS gas.
// Gate mirrors HEAT_EVICTION_ENABLED, CASCADE_SPECULATION_ENABLED, etc. — enable in Railway, not here.
if (!IS_TEST) {
  const anchorSweepMode = process.env['MEMORY_ROOT_ANCHOR_SWEEP_ENABLED'] ?? 'off';
  if (anchorSweepMode === 'shadow' || anchorSweepMode === 'enforce') {
    const isDryRun = anchorSweepMode === 'shadow';
    const runAnchorSweep = async () => {
      if (await shouldParkForHalt(db, 'memoryRootAnchorSweep')) return;
      try {
        // L0 emergency halt: in enforce mode this spends EAS gas, so a halted process must not run it.
        if (await shouldParkForHalt(db, 'memoryRootAnchorSweep')) return;
        const fetchPending = async () => {
          const { data, error } = await db
            .from('agent_memory_roots')
            .select('id, agent_id, root, epoch, repid_snapshot, repid_agents!inner(tier)')
            .is('eas_uid', null)
            .order('created_at', { ascending: true });
          if (error) throw error;
          return ((data ?? []) as any[]).map((r: any) => ({
            id: r.id as number,
            agentId: r.agent_id as string,
            tier: (r.repid_agents as any)?.tier as string,
            root: r.root as string,
            epoch: r.epoch as number,
            repidSnapshot: r.repid_snapshot as number | null,
          }));
        };
        const writeback = async (id: number, uid: string, txHash: string | null) => {
          const { error } = await db
            .from('agent_memory_roots')
            .update({ eas_uid: uid, anchored_at: new Date().toISOString(), tx_hash: txHash })
            .eq('id', id);
          if (error) throw error;
        };
        const result = await runMemoryRootAnchorSweep({ fetchPending, writeback, dryRun: isDryRun });
        if (result.chosenCount > 0) {
          console.log(`[memory-anchor-sweep] mode=${anchorSweepMode} off_peak=${result.isOffPeak} considered=${result.consideredCount} chosen=${result.chosenCount}`);
        }
      } catch (e: any) {
        console.error('[memory-anchor-sweep] failed:', e?.message ?? e);
      }
    };
    setInterval(() => { void runAnchorSweep(); }, 60 * 60 * 1000);
  }
}

export { processCascadeQueue };
export default app;
