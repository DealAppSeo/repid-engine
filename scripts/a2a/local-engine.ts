/**
 * local-engine — the REAL contract routes, served on 127.0.0.1 over the in-memory store.
 *
 * What is real: src/routes/v1/contracts.ts and everything it calls (party checks, accountable
 * root, work-statement parsing, the pay-on-delivery code, the score writer).
 * What is a stand-in, and why:
 *   - the database: scripts/a2a/memory-store.ts (see its header for what it models);
 *   - the auth middleware: a shim that turns `Authorization: Bearer <key>` into `req.agent_id` by
 *     looking the key's sha256 up in `agent_api_keys`, which is what a database-issued agent key
 *     does in production. Shared tier keys do not exist here;
 *   - the circuit-breaker read: answers "not tripped", as the production default rows do, unless
 *     something (jest's tests/helpers/offline-circuit-breakers.ts) has already installed a read.
 *     Without it the score writer fails closed and every score row would be missing;
 *   - delivery by a registered handler: not mounted. The handlers call language models. The local
 *     market therefore lists only service types that have no handler, which the real /fulfill
 *     route accepts directly from the seller.
 *
 * NOTHING LEAVES THE MACHINE. While the engine runs, any fetch to a host other than loopback is
 * refused and counted (`egress.blocked`); a run reports that count.
 */
import crypto from 'crypto';
import type { AddressInfo } from 'net';
import type { MemoryDb } from './memory-store';

/**
 * none            no payment is asked for (the engine's legacy escrow). Scores move.
 * simulated       a simulated payment taken at escrow. The engine's own gate then writes every
 *                 score row with a change of 0.
 * simulated-held  a simulated payment held until delivery (X402_SETTLE_ON_DELIVERY). Measured
 *                 2026-11-28: the release step sends a held authorisation to the outside
 *                 facilitator without asking whether it is simulated, so a good trade ends in
 *                 `payment_release_failed`. Here that request is refused before it leaves. Kept as
 *                 a mode so the behaviour can be reproduced; a run in it is expected to exit 1.
 */
export type LocalPayments = 'none' | 'simulated' | 'simulated-held';

export interface LocalEngine {
  baseUrl: string;
  egress: { blocked: string[] };
  stop(): Promise<void>;
}

const ENV_KEYS = ['X402_ENFORCEMENT_ENABLED', 'X402_SETTLE_ON_DELIVERY', 'X402_REAL_RPC', 'X402_GATE_SHADOW', 'ALLOW_DIRECT_FULFILL', 'A2A_AGENT_CARD_ENABLED'] as const;

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const isLoopback = (url: string) => {
  try {
    return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname);
  } catch {
    return false;
  }
};

/**
 * Outside jest: make `import { db } from 'src/db'` resolve to the memory store, before any engine
 * module loads. Under jest use `jest.mock('../../src/db', ...)` instead; this does nothing there.
 */
export function injectDb(db: MemoryDb): void {
  process.env.SUPABASE_URL ||= 'http://127.0.0.1:9';
  process.env.SUPABASE_SECRET_KEY ||= 'local-only';
  const file = require.resolve('../../src/db');
  (require.cache as Record<string, unknown>)[file] = { id: file, filename: file, loaded: true, exports: { db }, children: [], paths: [] };
}

export async function startLocalEngine(opts: { db: MemoryDb; payments?: LocalPayments }): Promise<LocalEngine> {
  const payments = opts.payments ?? 'none';
  const saved: Record<string, string | undefined> = {};
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.X402_GATE_SHADOW = 'false';
  // Agent cards are served here so the exercise can compare discovery by card with discovery by
  // the engine's own catalog. In production they are off unless the flag is set.
  process.env.A2A_AGENT_CARD_ENABLED = 'true';
  if (payments !== 'none') process.env.X402_ENFORCEMENT_ENABLED = 'true';
  if (payments === 'simulated-held') process.env.X402_SETTLE_ON_DELIVERY = 'true';

  /* eslint-disable @typescript-eslint/no-var-requires */
  if (require('../../src/db').db !== opts.db) {
    throw new Error('local-engine: src/db is not the memory store. Call injectDb(db) first (or jest.mock src/db).');
  }
  const express = require('express');
  const contractsRouter = require('../../src/routes/v1/contracts').default;
  const agentCardRouter = require('../../src/routes/a2a-agent-card').default;
  /* eslint-enable @typescript-eslint/no-var-requires */

  const BREAKER_READ = Symbol.for('repid-engine.circuit-breaker.read');
  const hadBreakerRead = (globalThis as any)[BREAKER_READ];
  if (!hadBreakerRead) (globalThis as any)[BREAKER_READ] = async () => ({ data: { value: 'false' }, error: null });

  const egress = { blocked: [] as string[] };
  const realFetch = globalThis.fetch;
  (globalThis as any).fetch = (input: any, init?: any) => {
    const url = typeof input === 'string' ? input : input?.url ?? String(input);
    if (!isLoopback(url)) {
      egress.blocked.push(url);
      return Promise.reject(new Error(`local-engine: refused a request that would leave this machine: ${url}`));
    }
    return (realFetch as any)(input, init);
  };

  const app = express();
  app.use(express.json());
  app.use('/api/v1/a2a', agentCardRouter); // public, as in the engine: mounted before the key check
  app.use(async (req: any, res: any, next: any) => {
    const key = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    const { data } = await opts.db.from('agent_api_keys').select('*').eq('key_hash', sha256(key));
    const row = (data as Array<{ agent_id: string; revoked_at?: string | null }>).find((r) => !r.revoked_at);
    if (!key || !row) return res.status(401).json({ error: 'unauthorized' });
    req.agent_id = row.agent_id;
    next();
  });
  app.use('/api/v1/contracts', contractsRouter);

  const server = await new Promise<import('http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    egress,
    stop: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      (globalThis as any).fetch = realFetch;
      if (!hadBreakerRead) delete (globalThis as any)[BREAKER_READ];
      for (const k of ENV_KEYS) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    },
  };
}

/** Service types the local market lists. None has a registered handler, so /fulfill accepts them. */
export const LOCAL_SERVICE_TYPES = ['fact_check', 'summarization', 'translation'] as const;

/**
 * Synthetic agents and listings. Every agent has the two things escrow asks for: a custodian that
 * answers for it and a payout wallet. Names and ids are made up here and match nothing in
 * production.
 *
 * Plus, by default, ONE seller that is not ready to trade: it has a listing and nobody who answers
 * for it, so escrow refuses it. Production has the same thing (2 of 14 sellers on 2026-11-28). The
 * engine's catalog lets a buyer see that before planning; an agent card does not carry it.
 */
export function seedLocalMarket(db: MemoryDb, opts: { agents?: number; sellers?: number; repid?: number; unreadySellers?: number } = {}): void {
  const n = opts.agents ?? 6;
  const sellers = Math.min(opts.sellers ?? 4, n);
  const hex = (i: number, fill: string) => '0x' + fill.repeat(39) + (i + 1).toString(16);
  // Fixed ids, so the same seed gives the same plan in a dry run and in a local run.
  const uuid = (kind: number, i: number) => `00000000-0000-4000-8000-${kind}${String(i + 1).padStart(11, '0')}`;
  for (let i = 0; i < n; i++) {
    const id = uuid(1, i);
    db.tables.repid_agents = db.tables.repid_agents ?? [];
    db.tables.repid_agents.push({
      id,
      agent_id: id,
      agent_name: `sim-agent-${i + 1}`,
      current_repid: opts.repid ?? 1000,
      tier: 'ESTABLISHED',
      activity_30d: 5,
      vesting_cliff_ends_at: null,
      wisdom_score: 1000,
      character_score: 1000,
      last_active_at: null,
      wallet_address: hex(i, 'a'),
      conservator_address: hex(0, 'c'),
    });
    if (i < sellers) {
      db.tables.agent_services = db.tables.agent_services ?? [];
      // Two listings each, of different types, so a small roster still covers every type.
      for (const k of [0, 1]) {
        const type = LOCAL_SERVICE_TYPES[(i + k) % LOCAL_SERVICE_TYPES.length]!;
        db.tables.agent_services.push({
          id: uuid(2, i * 2 + k),
          provider_agent_id: id,
          service_type: type,
          service_name: `sim ${type} by sim-agent-${i + 1}`,
          base_price_usdc_raw: 50_000,
          min_repid_to_purchase: 0,
          active: true,
          total_fulfilled: 0,
        });
      }
    }
  }
  for (let j = 0; j < (opts.unreadySellers ?? 1); j++) {
    const id = uuid(3, j);
    db.tables.repid_agents!.push({
      id, agent_id: id, agent_name: `sim-unready-${j + 1}`, current_repid: opts.repid ?? 1000, tier: 'ESTABLISHED', activity_30d: 0,
      vesting_cliff_ends_at: null, wisdom_score: 1000, character_score: 1000, last_active_at: null,
      wallet_address: hex(n + j, 'a'), conservator_address: null,
    });
    db.tables.agent_services!.push({
      id: uuid(4, j), provider_agent_id: id, service_type: LOCAL_SERVICE_TYPES[0], service_name: `sim ${LOCAL_SERVICE_TYPES[0]} by sim-unready-${j + 1}`,
      base_price_usdc_raw: 50_000, min_repid_to_purchase: 0, active: true, total_fulfilled: 0,
    });
  }
}
