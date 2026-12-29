/**
 * The look-spec generator must emit specs the real lane accepts.
 *
 * It reads a trustshell checkout, which CI does not have. Absent, the cases are SKIPPED, not
 * passed: a generator nobody ran is not a generator that works.
 *
 * THAT WORDING IS THE FIX, and the bug it replaces was in this header [Codex review of dc1978b9].
 * This said NOT_CHECKED was reported "rather than passing", above a case that did:
 *
 *     if (!present) { it('NOT_CHECKED: ...', () => { console.warn(...); expect(present).toBe(false); }); }
 *
 * `expect(present).toBe(false)` INSIDE `if (!present)` asserts the condition that selected the
 * branch, so it cannot fail -- and Jest counts it among the passes. NOT_CHECKED sharing a result
 * with success is the one defect this whole repo is organised against, and it was sitting under a
 * header denying it. Jest's third state is `skipped`, so `it.skip` is the honest shape: the reason
 * rides in the test name, and the summary says `1 skipped`, never `1 passed`.
 *
 * Do NOT "fix" that skip into an assertion to make the count look green.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { validateSpec, LANE_REPOS, type LaneSpec } from '../src/orchestration/t12-lane-store';

const ROOT = join(__dirname, '..');
const TRUSTSHELL = process.env['TRUSTSHELL_DIR'] ?? join(ROOT, '..', 'trustshell');
const present = existsSync(join(TRUSTSHELL, 'lib/look.ts'));

describe('the look-spec generator emits specs the lane accepts', () => {
  if (!present) {
    // `it.skip`, never a passing assertion: Jest then reports `skipped`, which no reader or CI
    // summary can mistake for a check that ran. The reason is in the name so it shows up there.
    it.skip(`NOT_CHECKED: ${TRUSTSHELL}/lib/look.ts is absent, so no spec was generated or validated`, () => {
      /* intentionally empty: there is nothing to assert when there is nothing to generate from */
    });
    return;
  }

  const out = execFileSync('node', [join(ROOT, 'scripts/t12/gen-look-specs.mjs'), '--trustshell', TRUSTSHELL],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const specs = out.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as LaneSpec);

  it('generates at least one spec', () => expect(specs.length).toBeGreaterThan(0));

  it('every spec passes the real validateSpec', () => {
    const bad = specs.flatMap((s) => { const p = validateSpec(s); return p.length ? [`${s.id}: ${p.join('; ')}`] : []; });
    expect(bad).toEqual([]);
  });

  it('targets only an allow-listed repo', () => {
    for (const s of specs) expect(LANE_REPOS).toContain(s.repo);
  });

  it('the verify target is a NEW test file, never an existing one', () => {
    // The lane reverts the maker's other files and demands the target turn red. Pointing it at
    // tests/look.test.ts, which is already green, would be rejected as vacuous every time.
    for (const s of specs) {
      expect(s.verify.target).toMatch(/^tests\/look-[a-z0-9-]+\.test\.ts$/);
      expect(s.overwrites ?? []).not.toContain(s.verify.target);
      expect(existsSync(join(TRUSTSHELL, s.verify.target))).toBe(false);
    }
  });

  it('never asks a maker to edit the guard, the theme, or another page', () => {
    const forbidden = ['tests/look.test.ts', 'app/globals.css', 'app/paper.css', 'lib/theme.ts'];
    for (const s of specs) {
      for (const f of forbidden) expect(s.paths).not.toContain(f);
      const pages = s.paths.filter((p) => p.startsWith('app/') && p.endsWith('/page.tsx'));
      expect(pages.length).toBeLessThanOrEqual(1);
    }
  });

  it('ids are unique', () => expect(new Set(specs.map((s) => s.id)).size).toBe(specs.length));
});
