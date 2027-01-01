/**
 * The gitleaks Supabase rule, and the wiring that makes it reachable.
 *
 * WHY THIS FILE EXISTS. On 2027-01-01 all three of this repo's secret controls were
 * measured against Supabase's CURRENT key formats. All three only knew the legacy JWT
 * shape:
 *
 *   - `publication-guard.js` (PR bodies) returned ALLOWED for an `sb_secret_…` value —
 *     the exact string CLAUDE.md names as the one thing that must never be committed.
 *   - the `gitleaks` job (commits in a push/PR range) and
 *   - the `resident-secrets` job (the checked-out tree)
 *     are both gitleaks, and gitleaks v8.28.0 ships NO Supabase rule. A bare
 *     `sb_secret_…` in prose was seen by nothing; it was caught only when a key-ish
 *     identifier sat beside it (`SUPABASE_SECRET_KEY=…`), via the entropy-gated
 *     `generic-api-key` rule — by accident of the variable name, not the key format.
 *
 * `.gitleaks.toml` closes the gitleaks half. These tests pin it, because a config file
 * with no gate is the thing HARNESS.md warns about: "when you add a rule, add its
 * gate." They assert the rule's SHAPE and its WIRING without needing the gitleaks
 * binary, so they run in an ordinary `npm test` with no network.
 *
 * What they deliberately do NOT claim: that gitleaks itself behaves as described. That
 * was verified out-of-band by running the pinned v8.28.0 against planted synthetic
 * values (fixture exempt; a real-shaped key planted into that same fixture file still
 * caught; tree count unchanged at 26 with the ratchet passing). A unit test cannot
 * re-check a binary it does not download.
 */

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..');
const CONFIG = join(ROOT, '.gitleaks.toml');
const WORKFLOW = join(ROOT, '.github', 'workflows', 'gitleaks.yml');

describe('.gitleaks.toml exists and carries the Supabase secret rule', () => {
  it('the config file is present', () => {
    expect(existsSync(CONFIG)).toBe(true);
  });

  it('extends the default ruleset rather than replacing it', () => {
    // The 26 tree findings the resident-secrets ratchet is baselined against all come
    // from stock rules. Dropping the default would zero that baseline and read as a
    // clean repo — a false negative in the safe-looking direction.
    const toml = readFileSync(CONFIG, 'utf8');
    expect(toml).toMatch(/useDefault\s*=\s*true/);
  });

  it('declares a rule for the sb_secret_ format', () => {
    const toml = readFileSync(CONFIG, 'utf8');
    expect(toml).toMatch(/id\s*=\s*"supabase-secret-key"/);
    expect(toml).toMatch(/sb_secret_/);
  });
});

/**
 * The regex is re-derived FROM the config file, not retyped here. A copy would drift
 * from the rule it claims to test and then assert nothing about what CI runs.
 */
function ruleRegex(): RegExp {
  const toml = readFileSync(CONFIG, 'utf8');
  const block = toml.slice(toml.indexOf('id = "supabase-secret-key"'));
  const m = block.match(/regex\s*=\s*'''(.+?)'''/s);
  if (!m || !m[1]) throw new Error('supabase-secret-key rule has no regex in .gitleaks.toml');
  return new RegExp(m[1]);
}

describe('the rule matches real key shapes and not the repo\'s own fixtures', () => {
  // Synthetic. 40 chars is what a real Supabase key carries.
  const REAL_SHAPE = `sb_secret_${'Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5A'}`;

  it('matches a real-length key', () => {
    expect(ruleRegex().test(REAL_SHAPE)).toBe(true);
  });

  it.each([
    'sb_secret_SHAPE_SENTINEL',
    'sb_secret_do_not_leak_me',
    'sb_secret_leaked',
  ])('does not match the short fixture %p that this repo plants on purpose', (fixture) => {
    // These live in tests/trustkeys-shape*.test.ts and tests/flag-readiness.test.ts.
    // Flagging them would drop this rule straight into the resident-secrets ratchet's
    // "finding in a file with NO baseline entry" class on its first CI run, and a gate
    // that goes red on day one over non-incidents gets switched off — which is the
    // documented reason that gate is a ratchet and not a hard fail.
    expect(ruleRegex().test(fixture)).toBe(false);
  });

  it('does not match the bare prefix in prose', () => {
    expect(ruleRegex().test('rotate any sb_secret_ value before merging')).toBe(false);
  });

  it('is a prefix match, so a longer future key is still caught', () => {
    // An exact-length rule fails OPEN for every length Supabase issues later, silently.
    expect(ruleRegex().test(`sb_secret_${'x'.repeat(96)}`)).toBe(true);
  });

  it('exempts fabricated fixtures by their own FAKE marker, not by file', () => {
    // tests/explain-beat-failure.test.ts plants an sb_secret_…FAKEfake… value in a
    // redaction table. Keying the allowlist on the marker leaves that file fully
    // guarded: a real key dropped into it is still caught.
    const toml = readFileSync(CONFIG, 'utf8');
    expect(toml).toMatch(/\[rules\.allowlist\]/);
    expect(toml).toMatch(/fake/i);
  });
});

describe('the rule is actually REACHED by both gitleaks jobs', () => {
  // A correct rule in a config no job loads protects nothing — "wired at one end is
  // worse than nothing", because it converts a known gap into false coverage.
  const wf = () => readFileSync(WORKFLOW, 'utf8');

  it('the range-scan job names the config explicitly', () => {
    // gitleaks-action's README documents auto-detection of `gitleaks.toml` with NO
    // leading dot, while the CLI discovers the dotted form. Rather than settle that,
    // the workflow names the path.
    expect(wf()).toMatch(/GITLEAKS_CONFIG:\s*\.gitleaks\.toml/);
  });

  it('the resident-secrets tree scan passes --config', () => {
    expect(wf()).toMatch(/--config\s+\.gitleaks\.toml/);
  });

  it('does not claim this repo is private', () => {
    // The workflow header said "for this private repo" until 2027-01-01. It is public,
    // and that false premise is the one this whole control family exists to correct.
    expect(wf()).not.toMatch(/this private repo/);
  });
});
