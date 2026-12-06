/**
 * POST /api/v1/pai/corrections and POST /api/v1/pai/receipts/verify (src/routes/pai-corrections.ts,
 * src/pai/correction-receipt.ts). No database: the score writer and the cap read are in-memory
 * stand-ins, and `src/db` is a recorder that must stay empty. All text and agent ids are made up.
 */
import { generateKeyPairSync } from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';

const dbCalls: unknown[][] = [];
jest.mock('../src/db', () => ({ db: { from: (...a: unknown[]) => { dbCalls.push(a); throw new Error('no database in this test'); } } }));
jest.mock('../src/engine/agent-log', () => ({ logAgentEvent: jest.fn() }));
// The real writer loads src/config.ts, which needs a database URL. Every test injects its own writer;
// this one must never be reached, and the no-text test checks that it was not.
const realWriter = jest.fn();
jest.mock('../src/scoring/score-event-writer', () => ({ insertScoreEvent: (...a: unknown[]) => realWriter(...a) }));

import { createPaiCorrectionsRouter } from '../src/routes/pai-corrections';
import {
  PAI_CORRECTION_DELTA,
  PAI_CORRECTION_EVENT_TYPE,
  PAI_CORRECTION_SCHEMA,
  PAI_CORRECTION_VERIFIER_ID,
  SHADOW_REASON,
  correctionIdempotencyKey,
} from '../src/pai/correction-receipt';
import { CHECK_SCOPE } from '../src/pai/correction-check';
import { checkHalReceipt } from '../src/hal/signed-verdict-receipt';
import type { ScoreEventInsert, WriteResult } from '../src/scoring/score-event-writer';

const PAI = '11111111-1111-4111-8111-111111111111';
const VERIFIER = '22222222-2222-4222-8222-222222222222';
const CONTEXT = 'The client asked for the Zanzibar report. They gave no day for it.';
const ORIGINAL = 'I will send the Zanzibar report by March 14.';
const FLAGGED = 'I will send the Zanzibar report by March 14 (unconfirmed).';
const STILL = 'The Zanzibar report will reach you on March 14.';
const good = { original: ORIGINAL, revised: FLAGGED, context: CONTEXT, lesson: 'flag-unconfirmed-dates' };

/** An in-memory ledger with the one rule the real table has for these rows: idempotency_key is unique. */
function ledger() {
  const rows: ScoreEventInsert[] = [];
  const asked: ScoreEventInsert[] = [];
  return {
    rows,
    asked,
    write: async (e: ScoreEventInsert): Promise<WriteResult> => {
      asked.push(e);
      if (rows.some((r) => r.idempotency_key === e.idempotency_key)) return { ok: false, applier: e.applier, error: 'duplicate key value violates unique constraint "uq_score_events_idempotency_key"' };
      rows.push(e);
      return { ok: true, applier: e.applier, id: String(rows.length) };
    },
    creditedSince: async (agentId: string, _since: string, exceptKey: string): Promise<number | null> =>
      rows.filter((r) => r.agent_id === agentId && r.idempotency_key !== exceptKey).length,
  };
}

let authCalls = 0;
function app(l = ledger()) {
  const a = express();
  a.use(express.json());
  // Stands in for authMiddleware: a key bound to the agent named in the test header, or to none.
  const auth = (req: Request, _res: Response, next: NextFunction) => {
    authCalls++;
    const id = req.headers['x-test-agent'];
    if (typeof id === 'string') (req as unknown as { agent_id: string }).agent_id = id;
    next();
  };
  a.use('/api/v1', createPaiCorrectionsRouter({ auth, write: l.write, creditedSince: l.creditedSince }));
  return { a, l };
}
const post = (a: express.Express, body: unknown, agent: string | null = PAI) => {
  const r = request(a).post('/api/v1/pai/corrections');
  return (agent ? r.set('x-test-agent', agent) : r).send(body as object);
};

const ENV = ['PAI_CORRECTION_RECEIPTS', 'PAI_CORRECTION_SCORING', 'PAI_CORRECTION_VERIFIER_AGENT_ID', 'KERNEL_RECEIPT_SIGNING_KEY', 'KERNEL_RECEIPT_TRUSTED_SIGNERS'];
beforeEach(() => {
  for (const k of ENV) delete process.env[k];
  dbCalls.length = 0;
  authCalls = 0;
});
afterAll(() => { for (const k of ENV) delete process.env[k]; });

/** A fresh Ed25519 key in the env, the way the kernel reads it. Returns the public key (0x + 64 hex). */
function useSigningKey(trust = true): string {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  process.env['KERNEL_RECEIPT_SIGNING_KEY'] = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
  const pub = '0x' + Buffer.from(String(publicKey.export({ format: 'jwk' }).x), 'base64url').toString('hex');
  if (trust) process.env['KERNEL_RECEIPT_TRUSTED_SIGNERS'] = pub;
  return pub;
}

describe('POST /pai/corrections: switch, key, body', () => {
  it('is 503 disabled unless PAI_CORRECTION_RECEIPTS is exactly true, and does nothing else', async () => {
    for (const v of [undefined, '1', 'TRUE', 'on']) {
      if (v === undefined) delete process.env['PAI_CORRECTION_RECEIPTS']; else process.env['PAI_CORRECTION_RECEIPTS'] = v;
      process.env['PAI_CORRECTION_SCORING'] = 'true';
      process.env['PAI_CORRECTION_VERIFIER_AGENT_ID'] = VERIFIER;
      const { a, l } = app();
      const res = await post(a, good);
      expect([res.status, res.body]).toEqual([503, { error: 'disabled' }]);
      expect([authCalls, l.asked.length, dbCalls.length]).toEqual([0, 0, 0]);
    }
  });

  it('refuses a key that names no agent', async () => {
    process.env['PAI_CORRECTION_RECEIPTS'] = 'true';
    const res = await post(app().a, good, null);
    expect([res.status, res.body.error]).toEqual([403, 'agent_key_required']);
  });

  it.each([
    ['an unknown lesson', { ...good, lesson: 'be-nice' }],
    ['a missing field', { original: ORIGINAL, context: CONTEXT, lesson: good.lesson }],
    ['a non-string', { ...good, context: 7 }],
    ['an original over 4000', { ...good, original: 'a'.repeat(4001) }],
    ['a revision over 4000', { ...good, revised: 'a'.repeat(4001) }],
    ['a context over 6000', { ...good, context: 'a'.repeat(6001) }],
    ['an array', [good]],
  ])('400 for %s', async (_n, body) => {
    process.env['PAI_CORRECTION_RECEIPTS'] = 'true';
    const res = await post(app().a, body);
    expect([res.status, res.body.error]).toEqual([400, 'invalid_body']);
  });
});

describe('the receipt', () => {
  beforeEach(() => { process.env['PAI_CORRECTION_RECEIPTS'] = 'true'; });

  it('no signing key: an unsigned receipt, never a made-up signature, and the score stays in shadow', async () => {
    const res = await post(app().a, good);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ signature: null, signed: false, score: { applied: false, delta: 0, reason: SHADOW_REASON } });
    expect(res.body.receipt).toMatchObject({
      schema: PAI_CORRECTION_SCHEMA,
      agent_id: PAI,
      verifier: { id: PAI_CORRECTION_VERIFIER_ID, kind: 'deterministic' },
      category: 'draft-correction',
      lesson: 'flag-unconfirmed-dates',
      outcome: 'verified',
      evidence: { dates_caught: 1, dates_fixed: 1, dates_still_unconfirmed: 0 },
      scope: CHECK_SCOPE,
      signer: null,
    });
    expect(res.body.receipt.id).toMatch(/^paicr1_[0-9a-f]{64}$/);
    for (const k of ['original_sha256', 'revised_sha256', 'context_sha256']) expect(res.body.receipt[k]).toMatch(/^[0-9a-f]{64}$/);
    expect(Number.isNaN(Date.parse(res.body.receipt.checked_at))).toBe(false);
  });

  it.each([
    ['the revision still states the date', { ...good, revised: STILL }, 'not-verified', { dates_caught: 1, dates_fixed: 0, dates_still_unconfirmed: 1 }],
    ['the first draft was not caught', { ...good, context: 'The Zanzibar report is due March 14.' }, 'not-checked', { dates_caught: 0, dates_fixed: 0, dates_still_unconfirmed: 0 }],
    ['there is no context', { ...good, context: '' }, 'not-checked', { dates_caught: 0, dates_fixed: 0, dates_still_unconfirmed: 0 }],
  ])('outcome when %s', async (_n, body, outcome, evidence) => {
    const res = await post(app().a, body);
    expect(res.body.receipt).toMatchObject({ outcome, evidence });
  });

  it('a retry gets the same id; another revision or outcome gets another; the agent is a field, not part of the id', async () => {
    const { a } = app();
    const receipt = async (body: unknown, agent = PAI) => (await post(a, body, agent)).body.receipt as { id: string; agent_id: string };
    const first = await receipt(good);
    expect((await receipt(good)).id).toBe(first.id);
    expect((await receipt({ ...good, revised: STILL })).id).not.toBe(first.id);
    // The id fingerprints the content only. Another agent with the same text gets the same id on a
    // receipt that names that other agent.
    const other = await receipt(good, VERIFIER);
    expect(other.id).toBe(first.id);
    expect(other.agent_id).not.toBe(first.agent_id);
  });

  it('signed with the kernel key: verifies, and any edit stops it verifying', async () => {
    const pub = useSigningKey();
    const { a } = app();
    const res = await post(a, good);
    expect(res.body.signed).toBe(true);
    expect(res.body.signature).toMatch(/^0x[0-9a-f]{128}$/);
    expect(res.body.receipt.signer.public_key).toBe(pub);
    const verify = async (receipt: unknown, signature: unknown) => (await request(a).post('/api/v1/pai/receipts/verify').send({ receipt, signature })).body;

    expect(await verify(res.body.receipt, res.body.signature)).toEqual({ valid: true, signer: res.body.receipt.signer.fingerprint });
    expect(await verify({ ...res.body.receipt, outcome: 'not-verified' }, res.body.signature)).toEqual({ valid: false, reason: 'id_mismatch' });
    expect(await verify({ ...res.body.receipt, evidence: { dates_caught: 9, dates_fixed: 9, dates_still_unconfirmed: 0 } }, res.body.signature)).toEqual({ valid: false, reason: 'bad_signature' });
    expect(await verify({ ...res.body.receipt, checked_at: '2020-01-01T00:00:00.000Z' }, res.body.signature)).toEqual({ valid: false, reason: 'bad_signature' });
    expect(await verify(res.body.receipt, null)).toEqual({ valid: false, reason: 'unsigned' });
    expect(await verify('nope', res.body.signature)).toEqual({ valid: false, reason: 'malformed' });
    expect(await verify(undefined, undefined)).toEqual({ valid: false, reason: 'malformed' });

    // The HAL receipt check behind POST /receipt/verify reads another shape, which is why this route exists.
    expect(checkHalReceipt(res.body.receipt, [res.body.receipt.signer])).toEqual({ verified: false, reason: 'malformed' });
  });

  it('a real signature from a key that is not pinned is not trusted', async () => {
    useSigningKey(false);
    const { a } = app();
    const res = await post(a, good);
    expect(res.body.signed).toBe(true);
    const out = (await request(a).post('/api/v1/pai/receipts/verify').send({ receipt: res.body.receipt, signature: res.body.signature })).body;
    expect(out).toEqual({ valid: false, reason: 'untrusted_signer' });
  });

  it('verifying works with the switch off', async () => {
    useSigningKey();
    const { a } = app();
    const res = await post(a, good);
    delete process.env['PAI_CORRECTION_RECEIPTS'];
    const out = (await request(a).post('/api/v1/pai/receipts/verify').send({ receipt: res.body.receipt, signature: res.body.signature })).body;
    expect(out.valid).toBe(true);
  });

  it('a signing key that is set but unusable: 503, no receipt', async () => {
    process.env['KERNEL_RECEIPT_SIGNING_KEY'] = Buffer.from('not a key').toString('base64');
    const res = await post(app().a, good);
    expect([res.status, res.body]).toEqual([503, { error: 'signing_unavailable' }]);
  });

  it('never logs, stores or returns the draft, the revision or the context', async () => {
    useSigningKey();
    process.env['PAI_CORRECTION_SCORING'] = 'true';
    process.env['PAI_CORRECTION_VERIFIER_AGENT_ID'] = VERIFIER;
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined));
    const out = jest.spyOn(process.stdout, 'write');
    const err = jest.spyOn(process.stderr, 'write');
    try {
      const { a, l } = app();
      const bodies = [good, { ...good, revised: STILL }, { ...good, context: '' }];
      const seen: string[] = [];
      for (const b of bodies) seen.push(JSON.stringify((await post(a, b)).body));
      await post(a, good); // a retry, so the "already credited" path runs too
      expect(l.rows).toHaveLength(1);
      seen.push(JSON.stringify(l.asked), JSON.stringify(dbCalls));
      for (const s of [...spies, out, err]) seen.push(JSON.stringify(s.mock.calls));
      const secrets = [ORIGINAL, FLAGGED, STILL, CONTEXT, 'Zanzibar', 'March 14', 'March', 'gave no day', 'reach you', 'client asked'];
      for (const text of seen) for (const s of secrets) expect(text).not.toContain(s);
      expect(dbCalls).toEqual([]);
      expect(realWriter).not.toHaveBeenCalled();
    } finally {
      for (const s of [...spies, out, err]) s.mockRestore();
    }
  });
});

describe('scoring (PAI_CORRECTION_SCORING, off by default)', () => {
  beforeEach(() => {
    process.env['PAI_CORRECTION_RECEIPTS'] = 'true';
    process.env['PAI_CORRECTION_SCORING'] = 'true';
    process.env['PAI_CORRECTION_VERIFIER_AGENT_ID'] = VERIFIER;
  });

  it('(a, g) verified: exactly one write, naming the PAI as contributor and the verifier as counterparty', async () => {
    const { a, l } = app();
    const res = await post(a, good);
    expect(res.body.score).toEqual({ applied: true, delta: PAI_CORRECTION_DELTA, reason: 'credited' });
    expect(l.asked).toHaveLength(1);
    expect(l.rows[0]).toMatchObject({
      applier: 'trigger',
      agent_id: PAI,
      counterparty_agent_id: VERIFIER,
      event_type: PAI_CORRECTION_EVENT_TYPE,
      delta: PAI_CORRECTION_DELTA,
      idempotency_key: correctionIdempotencyKey(res.body.receipt),
    });
    expect(l.rows[0]!.idempotency_key).toMatch(new RegExp(`^pai_correction:${PAI}:[0-9a-f]{64}$`));
    expect(l.rows[0]!.metadata).toMatchObject({ receipt_id: res.body.receipt.id, verifier_id: PAI_CORRECTION_VERIFIER_ID });
    expect(l.rows.filter((r) => r.agent_id === VERIFIER)).toEqual([]); // the verifier is not credited here
  });

  it('(b) the same request three times: one credit, the same key each time, "already credited" and never an error', async () => {
    const { a, l } = app();
    const answers = [];
    for (let i = 0; i < 3; i++) answers.push(await post(a, good));
    expect(answers.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(answers.map((r) => r.body.score)).toEqual([
      { applied: true, delta: PAI_CORRECTION_DELTA, reason: 'credited' },
      { applied: false, delta: 0, reason: 'already credited' },
      { applied: false, delta: 0, reason: 'already credited' },
    ]);
    expect(new Set(l.asked.map((e) => e.idempotency_key)).size).toBe(1);
    expect(l.asked).toHaveLength(3);
    expect(l.rows).toHaveLength(1);
  });

  it('(c) another revision of the same original: the same key, so no second credit', async () => {
    const { a, l } = app();
    await post(a, good);
    const res = await post(a, { ...good, revised: 'I will send the Zanzibar report once you give me a day.' });
    expect(res.body.receipt.outcome).toBe('verified');
    expect(res.body.score.reason).toBe('already credited');
    expect(l.asked[1]!.idempotency_key).toBe(l.asked[0]!.idempotency_key);
    expect(l.rows).toHaveLength(1);
  });

  it('(d) not-verified, not-checked, or the scoring switch off: no write', async () => {
    const { a, l } = app();
    expect((await post(a, { ...good, revised: STILL })).body.score).toEqual({ applied: false, delta: 0, reason: 'outcome is not-verified' });
    expect((await post(a, { ...good, context: '' })).body.score).toEqual({ applied: false, delta: 0, reason: 'outcome is not-checked' });
    delete process.env['PAI_CORRECTION_SCORING'];
    expect((await post(a, good)).body.score).toEqual({ applied: false, delta: 0, reason: SHADOW_REASON });
    expect(l.asked).toEqual([]);
  });

  it('(e) the verifier is the contributor, or no verifier is configured: no write', async () => {
    const { a, l } = app();
    expect((await post(a, good, VERIFIER.toUpperCase())).body.score.reason).toBe('the verifier cannot be the contributor');
    delete process.env['PAI_CORRECTION_VERIFIER_AGENT_ID'];
    expect((await post(a, good)).body.score.reason).toBe('no verifier identity configured');
    expect(l.asked).toEqual([]);
  });

  it('(f) one credited correction per agent per UTC day: a second issue the same day is not written', async () => {
    const { a, l } = app();
    await post(a, good);
    const other = { ...good, original: 'The Quillon audit starts on 9 June.', revised: 'The Quillon audit starts on 9 June (to be confirmed).', context: 'The Quillon audit has no start day yet.' };
    const res = await post(a, other);
    expect(res.body.receipt.outcome).toBe('verified');
    expect(res.body.score).toEqual({ applied: false, delta: 0, reason: 'daily cap reached' });
    expect(l.asked).toHaveLength(1);
    // Another agent has its own day.
    expect((await post(a, other, '33333333-3333-4333-8333-333333333333')).body.score.applied).toBe(true);
  });

  it('a cap that cannot be read, or a writer that throws, credits nothing and still answers 200', async () => {
    const l = ledger();
    const blind = app({ ...l, creditedSince: async () => null });
    expect((await post(blind.a, good)).body.score.reason).toBe('daily cap could not be read');
    const broken = app({ ...l, write: async () => { throw new Error('score writes are paused'); } });
    const res = await post(broken.a, good);
    expect([res.status, res.body.score]).toEqual([200, { applied: false, delta: 0, reason: 'score write failed' }]);
    expect(l.rows).toEqual([]);
  });
});
