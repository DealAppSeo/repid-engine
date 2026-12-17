/**
 * The validator's backup provider (pcp-validator.ts): Groq first, Cerebras once when Groq fails.
 * Pins the Dec 15 2026 failure: Groq answered 429 (free daily limit) to every validator and the
 * attestation run could not settle. With a backup, the same morning must still produce a verdict.
 */
import { runPCP, validatorAttempts, stripThinking } from '../../src/services/pcp-validator';

jest.mock('../../src/db', () => ({
  db: {
    from: jest.fn().mockReturnThis(),
    select: jest.fn().mockResolvedValue({
      data: [
        { agent_name: 'Alpha', current_repid: 1000, lifecycle_status: 'active' },
        { agent_name: 'Beta', current_repid: 800, lifecycle_status: 'active' },
        { agent_name: 'Gamma', current_repid: 600, lifecycle_status: 'active' },
      ],
      error: null,
    }),
    insert: jest.fn().mockResolvedValue({ error: null }),
  },
}));
jest.mock('../../src/billing/log-call', () => ({ logLlmCall: jest.fn().mockResolvedValue(undefined) }));
import { logLlmCall } from '../../src/billing/log-call';

global.fetch = jest.fn();

const groq429 = { ok: false, status: 429, text: jest.fn().mockResolvedValue('{"error":{"code":"rate_limit_exceeded"}}') };
const verdict = (content: string) => ({ ok: true, json: jest.fn().mockResolvedValue({ choices: [{ message: { content } }] }) });
const urlOf = (call: any[]) => String(call[0]);
const task = { claimed_by: 'Nobody', title: 'T', description: 'D', result: 'R' };

describe('validator backup provider', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    process.env.GROQ_API_KEY = 'groq-test';
    process.env.CEREBRAS_API_KEY = 'cerebras-test';
    process.env.PCP_FALLBACK_CEREBRAS_MODEL = 'qwen-test';
    delete process.env.PCP_FALLBACK_ENABLED;
  });
  afterAll(() => { process.env = saved; });

  it('Groq out of requests: every validator answers through Cerebras, and the run gets a verdict', async () => {
    (global.fetch as jest.Mock).mockImplementation(async (url: string) =>
      String(url).includes('groq') ? groq429 : verdict('{"validity": 0.9, "confidence": 0.8, "justification": "ok"}'));
    const res = await runPCP(task);
    expect(res.checked).toBe(true);
    expect(res.respondedCount).toBe(3);
    expect(res.score).toBeCloseTo(0.9);
    const urls = (global.fetch as jest.Mock).mock.calls.map(urlOf);
    expect(urls.filter((u) => u.includes('groq'))).toHaveLength(3);
    expect(urls.filter((u) => u.includes('cerebras'))).toHaveLength(3);
    const logged = (logLlmCall as jest.Mock).mock.calls.map((c) => [c[0].provider, c[0].status, c[0].model]);
    expect(logged).toEqual(expect.arrayContaining([['groq', 'failed', 'openai/gpt-oss-20b'], ['cerebras', 'success', 'qwen-test']]));
  });

  it('Groq answers: Cerebras is never called', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(verdict('{"validity": 1, "confidence": 1}'));
    const res = await runPCP(task);
    expect(res.checked).toBe(true);
    expect((global.fetch as jest.Mock).mock.calls.map(urlOf).some((u) => u.includes('cerebras'))).toBe(false);
  });

  it('both fail: still NOT_CHECKED (retry), never a zero score', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(groq429);
    const res = await runPCP(task);
    expect(res).toMatchObject({ checked: false, reason: 'no_validator_answered', respondedCount: 0 });
  });

  it('PCP_FALLBACK_ENABLED=false: Groq only, as before', async () => {
    process.env.PCP_FALLBACK_ENABLED = 'false';
    expect(validatorAttempts().map((a) => a.provider)).toEqual(['groq']);
  });

  it('no Cerebras key, or no callable Cerebras model: no backup, never a dial into a guess', () => {
    delete process.env.CEREBRAS_API_KEY;
    expect(validatorAttempts().map((a) => a.provider)).toEqual(['groq']);
    process.env.CEREBRAS_API_KEY = 'cerebras-test';
    delete process.env.PCP_FALLBACK_CEREBRAS_MODEL; // the catalog is empty in a test: nothing measured
    expect(validatorAttempts().map((a) => a.provider)).toEqual(['groq']);
  });

  it('a backup that thinks out loud before its JSON is still read', async () => {
    (global.fetch as jest.Mock).mockImplementation(async (url: string) =>
      String(url).includes('groq') ? groq429 : verdict('<think>weigh {this} first</think>{"validity": 0.7, "confidence": 1}'));
    const res = await runPCP(task);
    expect(res.checked).toBe(true);
    expect(res.score).toBeCloseTo(0.7);
    expect(stripThinking('<think>a {b}</think> {"x":1}')).toBe('{"x":1}');
  });
});
