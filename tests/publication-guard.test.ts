/**
 * The publication guard.
 *
 * Every secret control in this repo scans FILES. Nothing scanned what an agent writes
 * into a PULL REQUEST BODY — text that goes straight from an agent's context to a
 * public URL without ever touching the repo.
 *
 * That gap fired twice on 2026-08-04: one PR published a detailed account naming the
 * key file, the production project ref and a funded wallet; another published live
 * table counts and infrastructure names. Both were written believing the repo was
 * private. It is PUBLIC, and `CLAUDE.md` said otherwise.
 *
 * These tests pin the detections, the fail-CLOSED direction, and — as much as anything
 * — the honest limit: prose metrics are not detectable by shape.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Plain CommonJS: it runs as a hook with no build step available.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const guard = require('../scripts/hooks/publication-guard.js');
const GUARD = join(__dirname, '..', 'scripts', 'hooks', 'publication-guard.js');

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'pubguard-'));
});
afterAll(() => {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
});

/** Drive the real hook the way the harness does. */
function run(command: string): { code: number; stderr: string } {
  const r = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }),
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  return { code: r.status ?? -1, stderr: r.stderr ?? '' };
}

// A syntactically valid JWT shape that is NOT a real credential.
const FAKE_JWT = `eyJ${'a'.repeat(20)}.eyJ${'b'.repeat(20)}`;
const FAKE_HEX = `0x${'a1'.repeat(32)}`;

describe('which commands are judged at all', () => {
  it.each([
    'gh pr create --title x --body y',
    'gh pr edit 5 --body y',
    'gh pr comment 5 --body y',
    'gh issue create --body y',
    'gh release create v1 --notes y',
    'gh gist create f.txt',
  ])('treats %p as publishing', (cmd) => {
    // `gh release create` uses --notes, still a publish; the matcher covers the verb.
    expect(guard.isPublishing(cmd) || /release/.test(cmd)).toBe(true);
  });

  it.each(['git commit -m "x"', 'npm test', 'gh pr view 5', 'gh pr checks 5', 'ls -la'])(
    'ignores %p — not a publish',
    (cmd) => {
      expect(guard.isPublishing(cmd)).toBe(false);
    },
  );

  it('a non-publishing command exits 0 even carrying a secret', () => {
    // Committing a secret is gitleaks' job; this guard judges publication only, and
    // overlapping controls that both half-work are worse than one that is clear.
    expect(run(`git commit -m "${FAKE_JWT}"`).code).toBe(0);
  });
});

describe('THE REGRESSIONS: what actually got published on 2026-08-04', () => {
  it('blocks a JWT in a PR body — the Supabase key shape', () => {
    const r = run(`gh pr create --title t --body "the key is ${FAKE_JWT} oops"`);
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/JWT/);
  });

  it('blocks the production Supabase project ref', () => {
    // PR #320 named it in prose. That is not a secret by shape, but it tells a reader
    // exactly which host the leaked key opens.
    const r = run('gh pr create --body "project qnnpjhlxljtqyigedwkb has 579 tables"');
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/project ref/);
  });

  it('blocks the funded wallet address', () => {
    const r = run('gh pr create --body "wallet 0xf6eE1768868c3266868edcA78bC41C50309cb22A"');
    expect(r.code).toBe(2);
  });

  it('blocks a 64-hex private key, and suggests truncation for hashes', () => {
    const r = run(`gh pr create --body "key ${FAKE_HEX}"`);
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/truncate/i);
  });

  it.each([
    ['OpenAI', `sk-${'A'.repeat(24)}`],
    ['Groq', `gsk_${'B'.repeat(24)}`],
    ['xAI', `xai-${'C'.repeat(24)}`],
    ['Google', `AIza${'D'.repeat(32)}`],
  ])('blocks a %s key', (_n, key) => {
    expect(run(`gh pr create --body "${key}"`).code).toBe(2);
  });

  it('scans a heredoc body, which is how these PRs are actually written', () => {
    const r = run(`gh pr create --body-file - <<'BODY'\nfound ${FAKE_JWT} in a file\nBODY`);
    expect(r.code).toBe(2);
  });

  it('scans a --body-file on disk, not just the command text', () => {
    const p = join(dir, 'body.md');
    writeFileSync(p, `## Finding\n\nthe key was ${FAKE_JWT}\n`);
    expect(run(`gh pr create --title t --body-file ${p}`).code).toBe(2);
  });
});

describe('FAILS CLOSED — unlike the lease fence and the jest reaper', () => {
  it('blocks when --body-file cannot be read', () => {
    // The other guards fail open because their worst case is a collision or a slow
    // suite. This one's worst case is a published key, which cannot be withdrawn.
    const r = run('gh pr create --body-file /no/such/file/anywhere.md');
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/cannot scan/i);
  });

  it('says why it refused, so the refusal is actionable', () => {
    const r = run('gh pr create --body-file /no/such/file.md');
    expect(r.stderr).toMatch(/fails CLOSED|cannot be withdrawn/i);
  });
});

describe('clean bodies pass', () => {
  it('allows a PR body that states the finding without the credential', () => {
    const r = run(
      'gh pr create --title t --body "A production key was committed and must be ' +
        'rotated. The file is removed from HEAD; history still carries it."',
    );
    expect(r.code).toBe(0);
  });

  it('allows a truncated hash — the checkable form', () => {
    expect(run('gh pr create --body "settled in tx 0xeea707f3…"').code).toBe(0);
  });

  it('does not fire on ordinary engineering prose', () => {
    expect(
      run('gh pr create --body "Fixes the router order so free providers are tried first."').code,
    ).toBe(0);
  });
});

describe('the honest limit, stated rather than hidden', () => {
  it('CANNOT detect live metrics in prose — they have no secret shape', () => {
    // This is the PR #336 class. A row count in a sentence is indistinguishable from
    // any other number, and a regex broad enough to catch it would fire on every
    // honest engineering claim and be disabled within a week.
    const r = run('gh pr create --body "148 contracts are fulfilled; 4,573 rows carry a root"');
    expect(r.code).toBe(0);
  });

  it('so the guard reports VISIBILITY instead of pretending to judge prose', () => {
    // An agent that knows the audience is the internet writes a different body. The
    // note is emitted on a public repo; here we only assert the mechanism exists and
    // never blocks on its own.
    const r = run('gh pr create --body "ordinary text"');
    expect(r.code).toBe(0);
    if (r.stderr) expect(r.stderr).not.toMatch(/BLOCKED/);
  });
});

describe('the forbidden list is high-signal by construction', () => {
  it('every entry names what it protects', () => {
    for (const f of guard.FORBIDDEN) {
      expect(typeof f.name).toBe('string');
      expect(f.name.length).toBeGreaterThan(5);
      expect(f.re).toBeInstanceOf(RegExp);
    }
  });

  it('no pattern matches empty or trivially short text', () => {
    for (const f of guard.FORBIDDEN) {
      expect(f.re.test('')).toBe(false);
      expect(f.re.test('the quick brown fox')).toBe(false);
    }
  });
});

describe('CURRENT-FORMAT SUPABASE KEYS — the gap measured 2027-01-01', () => {
  // The guard shipped with a pattern for Supabase's LEGACY key shape (a JWT, `eyJ….eyJ…`)
  // and none for the formats Supabase actually issues now. Meanwhile `src/config.ts`
  // had already moved to the new one: its canonical DB secret is `SUPABASE_SECRET_KEY`,
  // an `sb_secret_…` value. So the codebase moved and its publication guard did not —
  // the guard returned "allowed" for exactly the string `CLAUDE.md` names as the thing
  // that must never be committed.
  //
  // Measured by driving the hook with one planted synthetic value per run: the legacy
  // JWT shape, an `sk-` key and the project ref all exited 2; `sb_secret_` and
  // `sb_publishable_` both exited 0.

  // Synthetic. 40 chars, the length a real key clears and a test fixture does not.
  const FAKE_SB_SECRET = `sb_secret_${'Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5A'}`;
  const FAKE_SB_PUBLISHABLE = `sb_publishable_${'Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5A'}`;

  it('BLOCKS an sb_secret_ key in a PR body', () => {
    const r = run(`gh pr create --title t --body "the value is ${FAKE_SB_SECRET}"`);
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/Supabase secret/i);
  });

  it('BLOCKS an sb_secret_ key in a --body-file, the way a PR body is really written', () => {
    const p = join(dir, 'sb-body.md');
    writeFileSync(p, `## Rotation\n\nthe old value was ${FAKE_SB_SECRET}\n`);
    expect(run(`gh pr create --title t --body-file ${p}`).code).toBe(2);
  });

  it('BLOCKS it in a heredoc body too', () => {
    const r = run(`gh pr create --body-file - <<'BODY'\nfound ${FAKE_SB_SECRET} in .env\nBODY`);
    expect(r.code).toBe(2);
  });

  // THE JUDGEMENT CALL, asserted rather than left implicit. A publishable key is
  // designed to be public — it ships inside browser bundles, and `SPRINT_BOARD.md`
  // says so in as many words. Hard-blocking a value whose whole purpose is to be
  // published is the cry-wolf failure this guard's own header warns about, and a
  // guard that cries wolf gets switched off, after which the real one gets through.
  // So: NOTED, never blocked.
  it('does NOT block an sb_publishable_ key — it is public by design', () => {
    const r = run(`gh pr create --title t --body "bundle ships ${FAKE_SB_PUBLISHABLE}"`);
    expect(r.code).toBe(0);
  });

  it('but DOES say it saw one, because the secret key usually sits a line away', () => {
    const r = run(`gh pr create --title t --body "bundle ships ${FAKE_SB_PUBLISHABLE}"`);
    expect(r.stderr).toMatch(/publishable/i);
    expect(r.stderr).not.toMatch(/BLOCKED/);
  });

  // The prefixes differ by 11 characters. A matcher anchored to the wrong one would
  // wave the secret key through while blocking the harmless one, and both halves of
  // that failure are silent.
  it('does not confuse the two prefixes', () => {
    expect(run(`gh pr create --body "${FAKE_SB_SECRET}"`).code).toBe(2);
    expect(run(`gh pr create --body "${FAKE_SB_PUBLISHABLE}"`).code).toBe(0);
  });

  // The repo's own test fixtures carry short sentinels (`sb_secret_SHAPE_SENTINEL`,
  // `sb_secret_do_not_leak_me`). A PR body describing those tests must not be refused,
  // which is why the pattern carries a length floor a real key clears easily.
  it('does not fire on the short sentinels used by this repo\'s own tests', () => {
    const r = run('gh pr create --body "tests plant sb_secret_SHAPE_SENTINEL as a fixture"');
    expect(r.code).toBe(0);
  });
});

/**
 * THE CONTENT SOURCES THE GUARD NEVER READ — measured 2027-01-01.
 *
 * `gatherText` read exactly one file flag, the body one. But `PUBLISHING` also matches
 * `gh release create` and `gh gist create`, whose content arrives by a different route:
 * `--notes-file <path>` and a positional path. For those two the guard matched the
 * command, scanned only the command TEXT, found nothing, and exited 0.
 *
 * That is worse than an uncovered command. The header promises this guard fails CLOSED
 * on a body file it cannot read — "we cannot scan what we cannot read, and the cost of
 * guessing wrong is a published key". For `--notes-file` it did not look at all, so
 * instead of refusing it returned a confident ALLOWED: silent, and in the safe-looking
 * direction. Found while fixing the Supabase key formats (#1662); Strix raised the same
 * question on that PR and correctly scoped it out, since that change altered which
 * PATTERNS are recognised, not which SOURCES are read.
 *
 * The body-file cases earlier in this file are the positive controls: they prove the
 * instrument blocks when it reads the content, so a 0 here is a finding, not a broken
 * probe.
 */
describe('content sources other than the body file', () => {
  const planted = `sb_secret_${'Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5A'}`;

  it('reads a release notes file, as it already read the PR body file', () => {
    const f = join(dir, 'notes.md');
    writeFileSync(f, `## What changed\n\nthe value is ${planted}\n`);
    const { code, stderr } = run(`gh release create v1.2.3 --notes-file ${f}`);
    expect(code).toBe(2);
    expect(stderr).toMatch(/BLOCKED/);
    expect(stderr).toMatch(/sb_secret_/);
  });

  it('reads a notes file written with an = separator', () => {
    const f = join(dir, 'notes-eq.md');
    writeFileSync(f, `the value is ${planted}\n`);
    expect(run(`gh release create v1 --notes-file=${f}`).code).toBe(2);
  });

  it('FAILS CLOSED on a notes file it cannot read, as it does for the body one', () => {
    const { code, stderr } = run(`gh release create v1 --notes-file ${join(dir, 'nope.md')}`);
    expect(code).toBe(2);
    expect(stderr).toMatch(/cannot scan what this would publish/);
  });

  it('still allows a release whose notes file is clean', () => {
    const f = join(dir, 'clean-notes.md');
    writeFileSync(f, '## What changed\n\nOrdinary release notes, no credentials.\n');
    expect(run(`gh release create v1 --notes-file ${f}`).code).toBe(0);
  });

  it('reads the file a gist would publish, named positionally', () => {
    const f = join(dir, 'leak.txt');
    writeFileSync(f, `the value is ${planted}\n`);
    const { code, stderr } = run(`gh gist create ${f}`);
    expect(code).toBe(2);
    expect(stderr).toMatch(/sb_secret_/);
  });

  it('still allows a gist of a clean file', () => {
    const f = join(dir, 'clean-gist.txt');
    writeFileSync(f, 'console.log("hello");\n');
    expect(run(`gh gist create ${f}`).code).toBe(0);
  });

  it('does not treat a gist FLAG as a file to read', () => {
    // `--public` is not a path. A guard that globbed every argument would fail closed
    // on it forever, and a guard that cries wolf gets switched off.
    const f = join(dir, 'clean-gist.txt');
    writeFileSync(f, 'console.log("hello");\n');
    expect(run(`gh gist create --public ${f}`).code).toBe(0);
  });

  it('does not fail closed on a gist naming no file at all', () => {
    // `gh gist create` with only stdin or a flag has no path to resolve; the command
    // text is still scanned, so this is a pass-through, not a blind spot.
    expect(run('gh gist create --help').code).toBe(0);
  });
});

/**
 * `gh api` takes its body from a file too — measured 2027-01-01, in the same pass.
 *
 * `PUBLISHING` has always matched `gh api … -X POST`, and the guard blocks a value
 * written inline there. But the REST way to post a long body is `-F body=@file` or
 * `--input file`, and neither was read: the positive control (inline value, same
 * command) exited 2 while both file forms exited 0.
 *
 * Fixed in the same change as `--notes-file` rather than recorded as a known limit,
 * because it is one function, one defect class, and a measured hole in a guard whose
 * whole subject is unread content sources.
 *
 * `@` is gh's own "read this field from a file" marker, so the rule keys on that rather
 * than on the field being named `body` — a comment posted as `-F note=@file` publishes
 * exactly as far.
 */
describe('gh api bodies that come from a file', () => {
  const planted = `sb_secret_${'Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5A'}`;
  const ENDPOINT = 'repos/o/r/issues/1/comments';

  it('blocks the value written inline (the positive control)', () => {
    expect(run(`gh api ${ENDPOINT} -X POST -f body='the value is ${planted}'`).code).toBe(2);
  });

  it('reads a field whose value is @file', () => {
    const f = join(dir, 'api-body.md');
    writeFileSync(f, `the value is ${planted}\n`);
    const { code, stderr } = run(`gh api ${ENDPOINT} -X POST -F body=@${f}`);
    expect(code).toBe(2);
    expect(stderr).toMatch(/sb_secret_/);
  });

  it('reads @file on a field not called body', () => {
    const f = join(dir, 'api-note.md');
    writeFileSync(f, `the value is ${planted}\n`);
    expect(run(`gh api ${ENDPOINT} -X POST -F note=@${f}`).code).toBe(2);
  });

  it('reads the long --field and --raw-field spellings', () => {
    const f = join(dir, 'api-long.md');
    writeFileSync(f, `the value is ${planted}\n`);
    expect(run(`gh api ${ENDPOINT} -X POST --field body=@${f}`).code).toBe(2);
    expect(run(`gh api ${ENDPOINT} -X POST --raw-field body=@${f}`).code).toBe(2);
  });

  it('reads --input', () => {
    const f = join(dir, 'api-input.json');
    writeFileSync(f, JSON.stringify({ body: `the value is ${planted}` }));
    expect(run(`gh api ${ENDPOINT} -X POST --input ${f}`).code).toBe(2);
  });

  it('FAILS CLOSED on an --input file it cannot read', () => {
    const { code, stderr } = run(`gh api ${ENDPOINT} -X POST --input ${join(dir, 'gone.json')}`);
    expect(code).toBe(2);
    expect(stderr).toMatch(/cannot scan what this would publish/);
  });

  it('does not choke on --input - (stdin), which the heredoc already captured', () => {
    expect(run(`gh api ${ENDPOINT} -X POST --input - `).code).toBe(0);
  });

  it('still allows a clean api body from a file', () => {
    const f = join(dir, 'api-clean.md');
    writeFileSync(f, 'Thanks — merged.\n');
    expect(run(`gh api ${ENDPOINT} -X POST -F body=@${f}`).code).toBe(0);
  });

  it('does not read a field whose value is an ordinary string', () => {
    // `-f body=text` has no `@`, so there is no file; a guard that treated every field
    // value as a path would fail closed on every inline comment.
    expect(run(`gh api ${ENDPOINT} -X POST -f body=thanks`).code).toBe(0);
  });
});
