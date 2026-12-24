/**
 * ONLY_ATTESTATIONS_LEAVE promises that text never leaves the box. The web lookup sends the claim itself
 * as a search query, and its grader sends the claim to a model, so both must obey it like the quorum does.
 */
import { retrieveEvidence } from '../src/hal/retrieval';
import { gradeEvidence } from '../src/hal/crag';

const KEYS = ['ONLY_ATTESTATIONS_LEAVE', 'FIRECRAWL_API_KEY', 'TAVILY_API_KEY', 'BRAVE_SEARCH_API_KEY', 'XAI_API_KEY', 'OPENROUTER_API_KEY', 'GEMINI_API_KEY'];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const realFetch = global.fetch;
let called: string[] = [];

beforeEach(() => {
  called = [];
  for (const k of KEYS.slice(1)) process.env[k] = 'test-key';
  global.fetch = (async (url: unknown) => {
    called.push(String(url));
    return { ok: false, status: 500, json: async () => ({}) };
  }) as never;
});
afterEach(() => {
  global.fetch = realFetch;
  for (const k of KEYS) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
});

const evidence = [1, 2].map((n) => ({
  content: 'a page', source: 'firecrawl', rank: n,
  provenance: { url: `https://site${n}.example/`, domain: `site${n}.example`, timestamp: '2026-01-01T00:00:00.000Z', content_hash: `h${n}` },
})) as never;

it('with the boundary on, no search and no grading request leaves', async () => {
  process.env['ONLY_ATTESTATIONS_LEAVE'] = 'true';
  expect(await retrieveEvidence('a private draft')).toEqual([]);
  await gradeEvidence('a private draft', evidence);
  expect(called).toEqual([]);
});

it('with it off, both still ask (so the test above can fail)', async () => {
  delete process.env['ONLY_ATTESTATIONS_LEAVE'];
  await retrieveEvidence('a public claim');
  const searches = called.length;
  expect(searches).toBeGreaterThan(0);
  await gradeEvidence('a public claim', evidence);
  expect(called.length).toBeGreaterThan(searches);
});
