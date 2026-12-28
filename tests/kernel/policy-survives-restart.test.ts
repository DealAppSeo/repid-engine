/**
 * An owner signs once (TrustShell's /agent-policy page) and the engine restarts. What is left?
 *
 * Over HTTP, start to finish: POST /policy, a new process over the same table, POST /decide. With the durable
 * ledger (KERNEL_LEDGER_BACKEND=supabase) the signed terms are still in force and an older one cannot come back;
 * with the default temp-file ledger the new process holds no policy and refuses. No database is reached:
 * fakeLedgerTable stands in for the Supabase client. Keys are made in memory for one test.
 */
import express from 'express';
import type { Wallet } from 'ethers';
import request from 'supertest';
import { createKernelRouter } from '../../src/routes/kernel';
import { POLICY_DOMAIN, POLICY_DOMAIN_V2, POLICY_TYPES, POLICY_TYPES_V2, policyHash, policyTypedValue, policyTypedValueV2 } from '../../src/kernel/policy';
import { hashArgs } from '../../src/kernel/receipt';
import { StoreLedger, createMemoryStore, createSupabaseStore } from '../../src/kernel/store';
import type { GateDeps, OwnerPolicy } from '../../src/kernel/types';
import { AGENT_ID, NOW_MS, NOW_S, PAYEE, fakeLedgerTable, harness, spendRequest } from '../../src/kernel/__tests__/fixtures';

/** The policy as the page builds it: version 2 when it names tools, version 1 for "Stop this agent". */
const limits = (owner: Wallet, at: number): OwnerPolicy => ({
  subject: AGENT_ID, owner: owner.address, actions: ['tool:repid.read', 'spend'], payees: [PAYEE],
  per_tx_raw: '1000000', daily_raw: '2500000', total_raw: '20000000', expires_at: NOW_S + 30 * 86_400, nonce: String(at),
  authorized_impl_hashes: ['repid.read', 'x402.pay'],
});
const stop = (owner: Wallet, at: number): OwnerPolicy => ({
  subject: AGENT_ID, owner: owner.address, actions: [], payees: [], per_tx_raw: '0', daily_raw: '0', total_raw: '0', expires_at: NOW_S + 365 * 86_400, nonce: String(at),
});
const sign = async (owner: Wallet, policy: OwnerPolicy) => ({
  policy,
  signature: policy.authorized_impl_hashes
    ? await owner.signTypedData(POLICY_DOMAIN_V2, POLICY_TYPES_V2, policyTypedValueV2(policy))
    : await owner.signTypedData(POLICY_DOMAIN, POLICY_TYPES, policyTypedValue(policy)),
});

function app(deps: GateDeps, durable = true) {
  const a = express();
  a.use(express.json());
  a.use('/api/v1/kernel', createKernelRouter({ ...deps, ...(durable ? { decideReserves: true } : {}) }));
  return a;
}
const pay = (a: express.Express, i: number, over: Record<string, unknown> = {}) =>
  request(a).post('/api/v1/kernel/decide').send(spendRequest({ amount_raw: '1000000', args_hash: hashArgs({ i }), ...over }));
const post = (a: express.Express, body: object) => request(a).post('/api/v1/kernel/policy').send(body);

function setup() {
  const h = harness();
  const owner = h.owner;
  const table = fakeLedgerTable();
  const boot = () => app({ ...h.deps, ledger: new StoreLedger(createSupabaseStore(table.client)) });
  const bootOnTempFile = () => app({ ...h.deps, ledger: new StoreLedger(createMemoryStore()) }, false);
  return { owner, table, boot, bootOnTempFile };
}

describe('the durable ledger: a signed policy outlives the process that recorded it', () => {
  it('after a restart it still allows what the owner signed, refuses what they did not, and remembers what was spent', async () => {
    const s = setup();
    const signed = await sign(s.owner, limits(s.owner, NOW_MS));
    const before = s.boot();
    const res = await post(before, signed);
    expect([res.status, res.body.policy_hash]).toEqual([201, policyHash(signed.policy)]);
    expect((await pay(before, 1)).body.verdict).toBe('ALLOW'); // 1 of 2.5 a day

    const after = s.boot();
    expect((await pay(after, 2)).body.verdict).toBe('ALLOW'); // 2 of 2.5
    expect((await pay(after, 3)).body.verdict).toBe('DENY'); // would be 3 of 2.5: the spend before the restart counts
    expect((await pay(after, 4, { amount_raw: '1000001' })).body.verdict).toBe('DENY');
    expect((await pay(after, 5, { amount_raw: '1', payee: `0x${'22'.repeat(20)}` })).body.verdict).toBe('DENY');
  });

  it('"Stop this agent" stays stopped after a restart, and the older policy cannot be sent again', async () => {
    const s = setup();
    const old = await sign(s.owner, limits(s.owner, NOW_MS));
    const first = s.boot();
    expect((await post(first, old)).status).toBe(201);
    expect((await post(first, await sign(s.owner, stop(s.owner, NOW_MS + 1)))).status).toBe(201);

    const after = s.boot();
    expect((await pay(after, 1)).body.verdict).toBe('DENY');
    const replay = await post(after, old);
    expect([replay.status, replay.body.error]).toEqual([409, 'nonce_not_higher']);
    expect((await pay(after, 2)).body.verdict).toBe('DENY');
  });
});

describe('the default temp-file ledger, for comparison', () => {
  it('a restart leaves no policy, and the gate refuses', async () => {
    const s = setup();
    const first = s.bootOnTempFile();
    expect((await post(first, await sign(s.owner, limits(s.owner, NOW_MS)))).status).toBe(201);
    expect((await pay(first, 1)).body.verdict).toBe('ALLOW');
    const after = await pay(s.bootOnTempFile(), 2);
    expect(after.body.verdict).toBe('DENY');
  });
});

describe('the page and the engine agree on what is signed', () => {
  // SHARED VECTOR: trustshell tests/agent-policy.test.ts pins the same two policies and hashes, which were also worked
  // out without ethers. If either side changes the signed shape, one of the two suites goes red.
  const base = { subject: 'aaaaaaaa-1111-4222-8333-444444444444', owner: `0x${'11'.repeat(20)}`, nonce: '1800000000000' };
  it('both versions hash to the values the page is held to', () => {
    expect(policyHash({
      ...base, actions: ['tool:repid.read', 'spend'], payees: [`0x${'22'.repeat(20)}`, `0x${'33'.repeat(20)}`], per_tx_raw: '1000000', daily_raw: '2500000',
      total_raw: '20000000', expires_at: 1_802_592_000, authorized_impl_hashes: ['repid.read', 'x402.pay'],
    })).toBe('0x7b786debf8912983db790bec07d558e0dd4dc47fca7e0bc4fd8004b940b5f7d2');
    expect(policyHash({ ...base, actions: [], payees: [], per_tx_raw: '0', daily_raw: '0', total_raw: '0', expires_at: 1_831_536_000 }))
      .toBe('0x3538ea54efd8727ea7b0332ac543d83f2a2a11582a5eec3012186ef0aae2bfc3');
  });
});
