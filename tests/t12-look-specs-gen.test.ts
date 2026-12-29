/**
 * The look-spec generator must emit specs the real lane accepts.
 *
 * It reads a trustshell checkout, which CI does not have. Absent, this reports NOT_CHECKED out
 * loud rather than passing: a generator nobody ran is not a generator that works.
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
    it('NOT_CHECKED: no trustshell checkout to generate from', () => {
      console.warn(`NOT_CHECKED: ${TRUSTSHELL}/lib/look.ts is absent, so no spec was generated or validated.`);
      expect(present).toBe(false);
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
