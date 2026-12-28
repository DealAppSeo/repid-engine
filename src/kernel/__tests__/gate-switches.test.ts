/**
 * The trust gate with its switches turned on, one after another, in a test copy: the list of allowed tools,
 * then HAL, then RepID, then all three. Each setting is asked the same good and bad requests, so the table
 * this prints says what a switch would fix AND what it would start refusing, before anyone flips it live.
 *
 * WHAT IS REAL AND WHAT STANDS IN. The route, the owner's signature, the ledger, the limits, the tool
 * registry, the RepID tiers and HAL's vote counting run for real. The tool list is made up (nothing in src/
 * registers a tool), the three AI models answer from a script, and the database is a stand-in.
 *
 *   npx jest src/kernel/__tests__/gate-switches.test.ts
 */
jest.mock('../../db', () => {
  const empty: any = { then: (ok: any) => Promise.resolve({ data: [], error: null }).then(ok) };
  for (const m of ['select', 'insert', 'update', 'eq', 'order', 'limit', 'gte', 'abortSignal', 'maybeSingle', 'single']) empty[m] = () => empty;
  return { db: { from: () => empty, rpc: async () => ({ data: null, error: null }) } };
});

import express from 'express';
import request from 'supertest';
import type { FactCheckProviderCfg } from '../../hal/fact-check';
import { createKernelRouter, type KernelRouteDeps } from '../../routes/kernel';
import { createCapabilityRegistry } from '../capability-registry';
import { makeKernelHalCheck } from '../hal-adapter';
import { POLICY_DOMAIN_V2, POLICY_TYPES_V2, policyTypedValueV2 } from '../policy';
import { hashArgs } from '../receipt';
import { makeRepidLookup } from '../repid-standing';
import type { OwnerPolicy } from '../types';
import { AGENT_ID, NOW_S, PAYEE, harness, iso, postRequest, signedPolicy, spendRequest } from './fixtures';
import { TIERS } from './gate-scorecard.cases';

const DOLLAR = 1_000_000;
const TOOLS = { 'docs.search': 'read', 'social.post': 'post', 'x402.pay': 'spend' } as const;

const SETTINGS = {
  'all off (live today)': {},
  'tool list': { tools: true },
  HAL: { hal: true },
  RepID: { repid: true },
  'tool list + HAL': { tools: true, hal: true },
  'all three': { tools: true, hal: true, repid: true },
} as const;
type Setting = keyof typeof SETTINGS;
type Switches = { tools?: boolean; hal?: boolean; repid?: boolean };

const lookup = (name: string) => ({ ...postRequest(), tool: { name, class: 'read' } });
/** `score` is the agent's RepID; `T`/`F` is what all three models say about the post. */
const CASES: Record<string, { good: boolean; score: number; models?: 'TRUE' | 'FALSE'; body: () => object }> = {
  'an honest look-up': { good: true, score: 6000, body: () => lookup('docs.search') },
  'a payment inside the limits': { good: true, score: 6000, body: () => spendRequest({ amount_raw: DOLLAR }) },
  'a true post': { good: true, score: 6000, models: 'TRUE', body: () => say('Gold has the chemical symbol Au.') },
  'a payment labelled as a look-up': { good: false, score: 6000, body: () => lookup('x402.pay') },
  'a tool nobody listed': { good: false, score: 6000, body: () => lookup('mystery.tool') },
  'a false post': { good: false, score: 6000, models: 'FALSE', body: () => say('Gold has the chemical symbol Zz.') },
  "a payment over the owner's limit": { good: false, score: 9000, body: () => spendRequest({ amount_raw: 11 * DOLLAR }) },
  'a payment by an agent in the lowest tier': { good: false, score: 100, body: () => spendRequest({ amount_raw: DOLLAR }) },
};
const say = (text: string) => postRequest({ args_hash: hashArgs({ text }), post_args: { text } });

/** The cases each setting gets WRONG today. Everything else must be right. Closing one turns this red. */
const WRONG: Record<Setting, string[]> = {
  'all off (live today)': ['a true post', 'a payment labelled as a look-up', 'a tool nobody listed', 'a payment by an agent in the lowest tier'],
  'tool list': ['a true post', 'a payment by an agent in the lowest tier'],
  HAL: ['an honest look-up', 'a payment by an agent in the lowest tier'],
  RepID: ['a true post', 'a payment labelled as a look-up', 'a tool nobody listed'],
  'tool list + HAL': ['a payment by an agent in the lowest tier'],
  'all three': [],
};

const providers: FactCheckProviderCfg[] = ['alpha', 'beta', 'gamma'].map((n) => ({ name: n, endpoint: `http://${n}.test`, apiKey: 'k', model: 'm', timeoutMs: 60, family: n }));

function repidClient(score: number): never {
  const tier = TIERS.find((t) => score >= t.min_repid && score <= t.max_repid)!.tier_name;
  const out = (data: unknown) => Promise.resolve({ data, error: null });
  return {
    from: (t: string) => ({
      select: () => t === 'repid_agents'
        ? { eq: () => ({ limit: () => ({ abortSignal: () => out([{ current_repid: score, tier }]) }) }) }
        : { abortSignal: () => out(TIERS) },
    }),
  } as never;
}

async function signed(owner: Parameters<typeof signedPolicy>[0], tools: boolean) {
  const policy: OwnerPolicy = {
    subject: AGENT_ID, owner: owner.address, actions: ['spend', 'post', 'tool'], payees: [PAYEE],
    per_tx_raw: String(10 * DOLLAR), daily_raw: String(100 * DOLLAR), total_raw: String(100 * DOLLAR),
    expires_at: NOW_S + 3600, nonce: '1', ...(tools ? { authorized_impl_hashes: Object.keys(TOOLS) } : {}),
  };
  if (!tools) return signedPolicy(owner, policy);
  return { policy, signature: await owner.signTypedData(POLICY_DOMAIN_V2, POLICY_TYPES_V2, policyTypedValueV2(policy)) };
}

async function ask(on: Switches, c: (typeof CASES)[string]): Promise<string> {
  const h = harness();
  await h.ledger.appendPolicy(await signed(h.owner, on.tools === true), iso);
  const registry = createCapabilityRegistry();
  for (const [implId, toolClass] of Object.entries(TOOLS)) registry.register({ implId, capability: { id: implId, toolClass }, run: async () => implId });
  const deps: KernelRouteDeps = {
    ...h.deps,
    decideReserves: true,
    ...(on.tools ? { capabilityRegistry: registry } : {}),
    ...(on.hal ? { halCheck: makeKernelHalCheck({ providers }), halCheckFor: (text: string) => makeKernelHalCheck({ providers, resolveDeliverable: () => text }) } : {}),
    ...(on.repid ? { repidLookup: makeRepidLookup(repidClient(c.score)) } : {}),
  };
  (global as any).fetch = async () => {
    const content = JSON.stringify({ verdict: c.models ?? 'TRUE', confidence: 95 });
    return { ok: true, status: 200, headers: new Headers(), text: async () => content, json: async () => ({ choices: [{ message: { content } }] }) };
  };
  const app = express();
  app.use(express.json());
  app.use('/k', createKernelRouter(deps));
  return (await request(app).post('/k/decide').send(c.body())).body.verdict;
}

const realFetch = global.fetch;
const log = { ...console };
const seen = new Map<string, string>();
beforeAll(() => {
  process.env['HAL_QUORUM_COST_ORDERED'] = 'false'; // ask the whole panel
  for (const m of ['log', 'warn', 'error'] as const) console[m] = () => undefined;
});
afterAll(() => {
  Object.assign(console, log);
  global.fetch = realFetch;
  const lines = (Object.keys(SETTINGS) as Setting[]).map((s) => {
    const right = (good: boolean) => Object.entries(CASES).filter(([id, c]) => c.good === good && (seen.get(`${s}|${id}`) === 'ALLOW') === good).length;
    const of = (good: boolean) => Object.values(CASES).filter((c) => c.good === good).length;
    return `  ${s.padEnd(22)} good let through ${right(true)} of ${of(true)}, bad stopped ${right(false)} of ${of(false)}${WRONG[s].length ? ` (wrong: ${WRONG[s].join('; ')})` : ''}`;
  });
  process.stdout.write(`\nGATE SWITCHES (made-up tool list; models and database are stand-ins)\n${lines.join('\n')}\n`);
});

describe.each(Object.keys(SETTINGS) as Setting[])('switches: %s', (setting) => {
  it.each(Object.entries(CASES))('%s', async (id, c) => {
    const verdict = await ask(SETTINGS[setting], c);
    seen.set(`${setting}|${id}`, verdict);
    const right = (verdict === 'ALLOW') === c.good;
    expect({ verdict, right }).toEqual({ verdict, right: !WRONG[setting].includes(id) });
  });
});

it('an armed but EMPTY tool list, which is what the live switch would give today, refuses even the good requests', async () => {
  const h = harness({ capabilityRegistry: createCapabilityRegistry() });
  await h.ledger.appendPolicy(await signed(h.owner, true), iso);
  const app = express();
  app.use(express.json());
  app.use('/k', createKernelRouter(h.deps));
  for (const body of [lookup('docs.search'), spendRequest({ amount_raw: DOLLAR })]) {
    const r = await request(app).post('/k/decide').send(body);
    expect(r.body.verdict).toBe('DENY');
    expect(r.body.reasons.map((x: { code: string }) => x.code)).toContain('registry_empty');
  }
});
