/**
 * The four properties that make `risk-class-gate.yml` a SAFE `pull_request_target` (2026-12-25).
 *
 * `pull_request_target` is the dangerous trigger: it hands a workflow the base's secrets and token
 * while a fork controls the code. Every published exploit of it works the same way — the job checks
 * out or runs pull-request code. This gate uses that trigger for one reason: it is the only way to
 * make the workflow FILE itself un-editable by the PR under review, which is the hole the advisory
 * `risk-class.yml` documents in its own header and cannot close.
 *
 * So the trigger is load-bearing and so is each guard around it. This file pins them. A future edit
 * that adds `ref: head.sha`, or widens `permissions` to write, or installs dependencies before
 * classifying, turns a safe job into a token-exfiltration path — and would otherwise look like an
 * ordinary workflow tweak in review. These assertions are deliberately about SHAPE, not behaviour:
 * behaviour here can only be measured on GitHub's runners, and a test that cannot run is not a guard.
 *
 * NOT_CHECKED by this file: that GitHub honours `permissions` as written, and that
 * `pull_request_target` resolves the base as documented. Both are GitHub's contract, not ours.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { load } from 'js-yaml';

const FILE = join(__dirname, '..', '.github', 'workflows', 'risk-class-gate.yml');
const raw = readFileSync(FILE, 'utf8');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const wf = load(raw) as any;
// js-yaml parses the bare key `on` as boolean true (the Norway problem), so accept either.
const triggers = wf.on ?? wf[true as unknown as string];
const steps: Array<Record<string, unknown>> = wf.jobs['risk-class-gate'].steps;

/**
 * Shell with comment lines removed.
 *
 * The negative assertions below forbid certain strings, and the first run of this file failed on
 * `--paginate` appearing inside the comment WARNING against `--paginate`. A shape test that bans a
 * string also bans explaining why it is banned, which inverts this repo's rule that the explanation
 * at the defect site is frequently the mechanism. So the guards read the code; the prose stays.
 */
const code = (): string =>
  steps
    .map((s) => String(s.run ?? ''))
    .join('\n')
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .join('\n');

describe('risk-class-gate is a safe pull_request_target', () => {
  it('1. runs from the BASE copy — the whole reason the trigger is used', () => {
    expect(Object.keys(triggers)).toEqual(['pull_request_target']);
    // Arming auto-merge must re-run the gate, or a class computed while auto-merge was off would
    // stand after it is switched on — the exact window the gate exists to close.
    expect(triggers.pull_request_target.types).toContain('auto_merge_enabled');
  });

  it('2. NEVER checks out the pull request — the property that matters most', () => {
    const checkouts = steps.filter((s) => String(s.uses ?? '').startsWith('actions/checkout'));
    expect(checkouts.length).toBeGreaterThan(0);
    for (const s of checkouts) {
      const ref = String((s.with as Record<string, unknown> | undefined)?.ref ?? '');
      // Pinned to the base branch, explicitly. Not left to the trigger's default.
      expect(ref).toContain('pull_request.base.ref');
      // Any of these would hand a fork's code the base's token.
      expect(ref).not.toMatch(/head\.(sha|ref)|merge|github\.sha|github\.ref\b/);
    }
  });

  it('3. holds a READ-ONLY token, so even a flaw here cannot write', () => {
    const perms = wf.permissions as Record<string, string>;
    expect(perms).toBeDefined();
    for (const [scope, level] of Object.entries(perms)) {
      expect(`${scope}=${level}`).toBe(`${scope}=read`);
    }
    // A job-level block would silently override the read-only top level.
    expect(wf.jobs['risk-class-gate'].permissions).toBeUndefined();
  });

  it('4. runs no pull-request code: no install, no build, no PR-tree script', () => {
    const shell = code();
    expect(shell).not.toMatch(/\bnpm (ci|install|run|exec)\b|\bnpx\b|\byarn\b|\bpnpm\b/);
    // The only executable invoked is the BASE's classifier, by its committed path.
    expect(shell).toMatch(/node scripts\/ci\/risk-class\.cjs/);
  });

  it('takes changed paths from the API as data, never from a PR diff', () => {
    const shell = code();
    expect(shell).toMatch(/pulls\/\$PR\/files/);
    // `git diff` would need the PR's objects in the tree, which is what we refuse to fetch.
    expect(shell).not.toMatch(/git diff/);
    // --paginate can stop silently after page 1; a truncated file list under-reports the class,
    // which fails in the UNSAFE direction, so explicit paging is required.
    expect(shell).toMatch(/per_page=100&page=/);
    expect(shell).not.toMatch(/--paginate/);
  });

  it('collects BOTH paths of a rename, so a file cannot be carried out of a protected path', () => {
    const shell = code();
    // The advisory sibling passes `git diff --no-renames` and says why: a file moved out of a
    // MAJOR path must list both names. Swapping git for the API dropped that, and Strix found it
    // on this PR: with only `.filename`, renaming scripts/ci/risk-class.cjs to any other name
    // reports just the new, unprotected path and rule 1 never fires. Measured against the real
    // classifier: `.filename` alone -> MEDIUM; both paths -> MAJOR.
    expect(shell).toMatch(/previous_filename/);
    expect(shell).not.toMatch(/--jq '\.\[\]\.filename'/);
  });

  it('pages by FILE count, not line count, which a rename would overshoot', () => {
    const shell = code();
    // A renamed file contributes two lines, so a line count exceeds per_page and mis-decides
    // when to stop paging -- a truncated list under-reports the class, failing unsafe.
    expect(shell).toMatch(/jq 'length'/);
    expect(shell).not.toMatch(/wc -l/);
  });

  it('treats an uncomputable class as MAJOR, not as a pass', () => {
    const shell = code();
    expect(shell).toMatch(/not_checked\(\)/);
    // Every unknown routes through that helper rather than falling through to exit 0.
    expect((shell.match(/not_checked "/g) ?? []).length).toBeGreaterThanOrEqual(5);
  });

  it('blocks only MAJOR + auto-merge, so a reviewed MAJOR change can still land', () => {
    const shell = code();
    expect(shell).toMatch(/\[ "\$CLASS" = "MAJOR" \] && \[ "\$AUTO_MERGE" = "enabled" \]/);
  });

  it('is itself classed MAJOR by the rules it enforces', () => {
    const rules = JSON.parse(readFileSync(join(__dirname, '..', 'scripts', 'ci', 'risk-class-rules.json'), 'utf8'));
    const globs: string[] = rules.rules[0].globs;
    expect(rules.rules[0].class).toBe('MAJOR');
    // A glob naming only the advisory sibling would leave this file unprotected.
    expect(globs.some((g) => g === '.github/workflows/risk-class*.yml')).toBe(true);
  });
});
