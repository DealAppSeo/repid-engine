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
 * — the honest limits: prose metrics are not detectable by shape, and, since the
 * owner narrowed this control's claim on 2027-01-01, four command spellings whose
 * content this hook does not reach. The last suite in this file pins those four so
 * the guard's header cannot drift from what the guard actually does; read its comment
 * before changing it, because every assertion there expects a PUBLISH TO BE ALLOWED
 * and that is deliberate.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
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

  // This test used to assert exit 0 here, named "which the heredoc already captured".
  // That name WAS the defect: `-` means stdin, and only a heredoc puts stdin's content
  // in the command string. Strix flagged it on #1663 and it was right — the assertion
  // pinned a premise true of one stdin form and false of the rest. See the stdin
  // describe block below for the measurement and the replacement behaviour.
  it('refuses --input - when no heredoc makes the content visible', () => {
    expect(run(`gh api ${ENDPOINT} -X POST --input - `).code).toBe(2);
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

/**
 * THE SHORT ALIASES — measured 2027-01-01 after Strix flagged them on #1663.
 *
 * `gh` itself documents `-F` as the alias: `-F, --body-file file` on pr and issue,
 * `-F, --notes-file file` on release. So the most ordinary spelling of the very flag
 * this guard was built around was not read. Measured before the fix: the long spelling
 * exited 2 and `-F` on pr, issue and release each exited 0.
 *
 * `-F` is OVERLOADED, which is why this is handled per-command rather than as one
 * pattern: on `gh api`, `-F/--field` takes `key=value`, not a path. Reading an api
 * field's `key=value` as a filename would fail closed on every inline field.
 */
describe('short flag aliases for the body and notes file', () => {
  const planted = `sb_secret_${'Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5A'}`;

  it.each([
    ['pr create', 'gh pr create --title x'],
    ['issue create', 'gh issue create --title x'],
    ['release create', 'gh release create v1'],
  ])('reads -F as the file flag on %s', (_label, prefix) => {
    const f = join(dir, 'alias.md');
    writeFileSync(f, `the value is ${planted}\n`);
    expect(run(`${prefix} -F ${f}`).code).toBe(2);
  });

  it('reads -F attached to its value', () => {
    const f = join(dir, 'alias2.md');
    writeFileSync(f, `the value is ${planted}\n`);
    expect(run(`gh pr create --title x -F${f}`).code).toBe(2);
  });

  it('still allows -F on a clean file', () => {
    const f = join(dir, 'alias-clean.md');
    writeFileSync(f, 'ordinary body\n');
    expect(run(`gh pr create --title x -F ${f}`).code).toBe(0);
  });

  it('fails closed on a -F file it cannot read', () => {
    expect(run(`gh pr create --title x -F ${join(dir, 'missing-alias.md')}`).code).toBe(2);
  });

  it('does NOT read an api field key=value as a path', () => {
    // The overload: on `gh api`, `-F body=hello` is a field, not a file. Treating it as
    // a path would fail closed on every inline field and get the guard switched off.
    expect(run('gh api repos/o/r/issues/1/comments -X POST -F body=hello').code).toBe(0);
  });
});

/**
 * EVERY SPELLING OF AN api FIELD THAT NAMES A FILE — same flag, five spellings.
 *
 * Measured before the fix: spaced, long and raw-field exited 2, while the attached
 * (`-Fbody=@file`) and equals (`--field=body=@file`) forms exited 0. A code comment in
 * this very change claimed the attached form was covered; it was not. The rule now
 * matches gh's `=@` marker wherever it appears in an api command, so there is no list
 * of spellings to go stale (LESSONS rule 4).
 */
describe('api field file spellings', () => {
  const planted = `sb_secret_${'Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5A'}`;
  const EP = 'repos/o/r/issues/1/comments';

  it.each([
    ['spaced', '-F body=@'],
    ['attached', '-Fbody=@'],
    ['equals', '--field=body=@'],
    ['long', '--field body=@'],
    ['raw-field', '--raw-field body=@'],
    ['other field name', '-F note=@'],
  ])('reads the %s spelling', (_label, spelling) => {
    const f = join(dir, 'spell.md');
    writeFileSync(f, `the value is ${planted}\n`);
    expect(run(`gh api ${EP} -X POST ${spelling}${f}`).code).toBe(2);
  });
});

/**
 * STDIN — the MEDIUM finding Strix filed on #1663, confirmed independently.
 *
 * `gh` documents `-` as "read from standard input" on every one of these flags, so it
 * is not an exotic form. The old code skipped it with the comment "already in the
 * heredoc, captured above". That is true of a HEREDOC, whose text is part of the
 * command string the hook receives, and false of everything else: `< file` and
 * `cat file |` carry only a path, and the content goes to `gh` down a stream this hook
 * never sees. Its own stdin is the JSON payload.
 *
 * Measured, old guard against new, with a named file as the positive control on both:
 * the control blocked on both, a heredoc blocked on both, and a pipe was allowed on
 * both. So the hole is PRE-EXISTING for the body flag, not introduced here — but this
 * change made it inconsistent, because a named `--notes-file` now blocks while a piped
 * one does not, on a flag where previously neither did.
 *
 * It cannot be closed by READING: the content is not reachable from a PreToolUse hook.
 * So it is closed by REFUSING, which is this file's stated direction and needs no shell
 * parsing. Deliberately NOT by regex-matching `< file` or `cat file |` to find the
 * source, as the review suggested: that is a half-parser which fails OPEN on the next
 * shape (`tee`, `gzip -dc`, process substitution, a path in a variable) while looking
 * like coverage — the exact defect this PR exists to fix, one level down.
 */
describe('stdin as a content source', () => {
  const planted = `sb_secret_${'Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5A'}`;

  it.each([
    ['pr body', 'gh pr create --title x --body-file -'],
    ['release notes', 'gh release create v1 --notes-file -'],
    ['api input', 'gh api repos/o/r/issues/1/comments -X POST --input -'],
    ['gist positional', 'gh gist create -'],
  ])('refuses a piped %s, whose content the hook cannot see', (_label, cmd) => {
    const f = join(dir, 'piped.md');
    writeFileSync(f, `the value is ${planted}\n`);
    const { code, stderr } = run(`cat ${f} | ${cmd}`);
    expect(code).toBe(2);
    expect(stderr).toMatch(/stdin/i);
  });

  it('refuses a redirected body for the same reason', () => {
    const f = join(dir, 'redir.md');
    writeFileSync(f, `the value is ${planted}\n`);
    expect(run(`gh pr create --title x --body-file - < ${f}`).code).toBe(2);
  });

  it('still BLOCKS a heredoc carrying the value, which is in the command text', () => {
    const { code } = run(`gh pr create --title x --body-file - <<'EOF'\nthe value is ${planted}\nEOF`);
    expect(code).toBe(2);
  });

  it('still ALLOWS a clean heredoc — the content is visible, so there is nothing to refuse', () => {
    const { code } = run(`gh pr create --title x --body-file - <<'EOF'\nordinary body text\nEOF`);
    expect(code).toBe(0);
  });

  it('allows a clean here-string too', () => {
    expect(run(`gh pr create --title x --body-file - <<<'ordinary body'`).code).toBe(0);
  });
});

/**
 * THE HEREDOC ESCAPE HATCH, AND WHY IT NEEDED MORE THAN `<<` — measured 2027-01-01.
 *
 * The first stdin fix allowed `-` whenever the command contained `<<` anywhere, on the
 * reasoning that a heredoc puts its text in the command where it is scanned. True of a
 * real heredoc; false of the STRING `<<`. Strix probed it on #1663 and it gave way at
 * once: `cat secret | gh pr create --title 'a << b' --body-file -` exited 0, because two
 * characters inside a quoted title satisfied the test. A guard that a title can switch
 * off is not a guard.
 *
 * The fix asks a sharper question. A pipe or a `<` redirect is POSITIVE EVIDENCE that
 * stdin comes from somewhere the hook cannot see, so it refuses whatever else the
 * command contains; and quoted runs are blanked before looking for heredoc syntax, since
 * text inside quotes is never syntax. Only a heredoc with no pipe and no redirect is
 * treated as visible — which it is, because the command carries it and the command is
 * scanned.
 *
 * The clean-heredoc cases are the controls that keep this from becoming cry-wolf: that
 * content IS readable, it IS scanned, and refusing it would refuse the one stdin form
 * that works.
 */
describe('the heredoc escape hatch cannot be opened by a stray <<', () => {
  const planted = `sb_secret_${'Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5A'}`;
  let secret: string;
  beforeAll(() => {
    secret = join(dir, 'hd-secret.md');
    writeFileSync(secret, `the value is ${planted}\n`);
  });

  it.each([
    ['a quoted title', `--title 'a << b' --body-file -`],
    ['quoted body text', `--title x --body 'see << here' --body-file -`],
    ['a label value', `--title x --label 'a<<b' --body-file -`],
    ['a double-quoted title', `--title "a << b" --body-file -`],
  ])('still refuses a piped body when << appears only in %s', (_l, tail) => {
    const { code, stderr } = run(`cat ${secret} | gh pr create ${tail}`);
    expect(code).toBe(2);
    expect(stderr).toMatch(/stdin/i);
  });

  it('still refuses a redirected body when << appears only in a quoted title', () => {
    expect(run(`gh pr create --title 'a << b' --body-file - < ${secret}`).code).toBe(2);
  });

  it('refuses when a real heredoc is present but the body comes from a pipe', () => {
    // A pipe is positive evidence that stdin is not the heredoc, whatever else is here.
    const { code } = run(`cat ${secret} | gh pr create --title x --body-file - <<'EOF'\nnot the body\nEOF`);
    expect(code).toBe(2);
  });

  // Controls: the one stdin form the hook CAN see must keep working, or the fix is
  // cry-wolf and gets switched off.
  it('still allows a clean heredoc with no pipe or redirect', () => {
    expect(run(`gh pr create --title x --body-file - <<'EOF'\nordinary body\nEOF`).code).toBe(0);
  });

  it('still blocks a heredoc carrying the value', () => {
    expect(run(`gh pr create --title x --body-file - <<'EOF'\nthe value is ${planted}\nEOF`).code).toBe(2);
  });

  it('still allows a clean heredoc whose title contains <<', () => {
    expect(run(`gh pr create --title 'a << b' --body-file - <<'EOF'\nordinary body\nEOF`).code).toBe(0);
  });
});

/**
 * CLUSTERED SHORT FLAGS — measured 2027-01-01, the third correction of one kind.
 *
 * gh is cobra/pflag, which accepts shorthands bundled into one token with the LAST one
 * taking the value: `-dF notes.md` is `--draft --body-file notes.md`. Measured rather
 * than assumed — `gh pr list -tL 1` fails at parse time on the unknown `t`, while
 * `-dL 1` parses and reaches the API exactly as `-d -L 1` does, so the bundling is real
 * and not a guess about pflag.
 *
 * The `-F` matcher added hours earlier anchored the flag to a whitespace boundary, so
 * `-dF file` and `-daF file` matched nothing and published unread, while both `-F file`
 * and `-Ffile` blocked. Strix raised clustered flags; the probe took one command.
 *
 * That is three in a row of the same shape: a reading of the code said the spelling was
 * covered, and the first adversarial probe said otherwise. `-F` was taken from gh's help
 * but only as a NAME — the help's own grammar, that these are shorthands and shorthands
 * cluster, was not read. A flag matcher has to follow the PARSER's rules, not the
 * spelling of the example in the docs.
 *
 * `F` must be last in the bundle because pflag only lets the final shorthand take a
 * value. A bundle with `F` elsewhere (`-Fd`) gives pflag `d` as the value, which this
 * then tries to resolve and refuses — the same answer gh's own parse implies.
 */
describe('clustered short flags carrying the body file', () => {
  const planted = `sb_secret_${'Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5A'}`;
  let secret: string;
  beforeAll(() => {
    secret = join(dir, 'cluster-secret.md');
    writeFileSync(secret, `the value is ${planted}\n`);
  });

  it.each([
    ['-F with a space (control)', '-F'],
    ['-F attached (control)', '-F='],
    ['-dF, draft bundled ahead of it', '-dF'],
    ['-daF, two booleans bundled ahead', '-daF'],
  ])('reads the body file through %s', (_l, flag) => {
    const sep = flag.endsWith('=') ? '' : ' ';
    expect(run(`gh pr create --title x ${flag}${sep}${secret}`).code).toBe(2);
  });

  it('reads a clustered notes file on gh release create', () => {
    expect(run(`gh release create v1.2.3 -dF ${secret}`).code).toBe(2);
  });

  it('does not refuse a clustered bundle whose file is clean', () => {
    const clean = join(dir, 'cluster-clean.md');
    writeFileSync(clean, 'ordinary release notes\n');
    expect(run(`gh release create v1.2.3 -dF ${clean}`).code).toBe(0);
  });

  it('leaves a clustered bundle that carries no file alone', () => {
    // `-dp` is two booleans and names nothing to read; refusing it would be cry-wolf.
    expect(run(`gh pr create --title x --body 'ordinary' -d`).code).toBe(0);
  });
});

/**
 * TWO OF STRIX REVIEW 3's SUB-FINDINGS — measured 2027-01-01, both real.
 *
 * 1. STDIN BY PATH. The refusal added earlier keyed on the literal `-`, but `/dev/stdin`
 *    and `/proc/self/fd/0` name the same stream. They resolved as ordinary files, read
 *    empty (this process's own stdin is the spent JSON payload), and the publish exited
 *    0 — an ABSENCE read as a clean body, which is the defect LESSONS rule 5 names.
 *    This is not a new category: it is the refusal already built here, reached by another
 *    spelling, so it belongs with it.
 *
 * 2. `gh api` ANYWHERE DISABLED THE `-F` READ. Worse than a gap: a REGRESSION introduced
 *    hours earlier in this same series. `-F` is read for every publishing command except
 *    `gh api`, where it is a different flag — but api-ness was decided by a regex over the
 *    whole command, so `gh pr create -F secret.md --title 'see gh api docs'` skipped the
 *    body file entirely. Narrowing coverage that previously worked is the one kind of
 *    change a guard must never make quietly.
 *
 *    Fixed by deciding api-ness from the command with quoted runs blanked, since text
 *    inside quotes is not a command. An UNQUOTED `gh api` chained beside a `gh pr create
 *    -F` in one command string would still misfire; that is recorded rather than fixed,
 *    because modelling shell chaining is the structural question, not this bug.
 */
describe('stdin reached by path rather than by dash', () => {
  const planted = `sb_secret_${'Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5A'}`;
  let secret: string;
  beforeAll(() => {
    secret = join(dir, 'r3-secret.md');
    writeFileSync(secret, `the value is ${planted}\n`);
  });

  it.each([
    ['the literal dash (control)', '-'],
    ['/dev/stdin', '/dev/stdin'],
    ['/dev/fd/0', '/dev/fd/0'],
    ['/proc/self/fd/0', '/proc/self/fd/0'],
  ])('refuses a body redirected from %s', (_l, path) => {
    const { code, stderr } = run(`gh pr create --title x --body-file ${path} < ${secret}`);
    expect(code).toBe(2);
    expect(stderr).toMatch(/stdin/i);
  });

  it('still reads an ordinary file whose name merely looks device-ish', () => {
    const odd = join(dir, 'dev-stdin-notes.md');
    writeFileSync(odd, `the value is ${planted}\n`);
    // Blocked because the content is scanned and dirty, not because the name was refused.
    expect(run(`gh pr create --title x --body-file ${odd}`).code).toBe(2);
  });

  it('does not refuse a clean ordinary file with a device-ish name', () => {
    const odd = join(dir, 'proc-self-notes.md');
    writeFileSync(odd, 'ordinary body\n');
    expect(run(`gh pr create --title x --body-file ${odd}`).code).toBe(0);
  });
});

describe('gh api detection must not disable the body-file read', () => {
  const planted = `sb_secret_${'Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5A'}`;
  let secret: string;
  beforeAll(() => {
    secret = join(dir, 'r3-api-secret.md');
    writeFileSync(secret, `the value is ${planted}\n`);
  });

  it('reads -F when the words "gh api" appear only inside a quoted title', () => {
    expect(run(`gh pr create --title 'see gh api docs' -F ${secret}`).code).toBe(2);
  });

  it('reads -F when the words "gh api" appear only inside a quoted echo', () => {
    expect(run(`echo 'gh api' ; gh pr create --title x -F ${secret}`).code).toBe(2);
  });

  it('still treats a real gh api field as a field, not a filename', () => {
    // The cry-wolf control: an inline field must not be read as a path and refused.
    expect(run(`gh api repos/o/r/issues -X POST -F title=hello -f body=hi`).code).toBe(0);
  });

  it('still reads a real gh api file-backed field', () => {
    expect(run(`gh api repos/o/r/issues -X POST -F body=@${secret}`).code).toBe(2);
  });
});

describe('publication sources that need no evasion at all', () => {
  // Strix Review 4 on #1663 filed these two, and they are a different class from the
  // shell-semantics findings in the same review. Neither needs an adversary: quoting a
  // value is ordinary, and attaching an asset positionally is the DOCUMENTED way to use
  // `gh release create`. Both are the gap this PR exists to close — a content source the
  // guard matched as a publish and then never opened.
  let secret: string;
  let clean: string;
  const planted = `sb_secret_${'Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5A'}`;

  beforeAll(() => {
    secret = join(dir, 'r4-secret.md');
    clean = join(dir, 'r4-clean.md');
    writeFileSync(secret, `the value is ${planted}\n`);
    writeFileSync(clean, 'ordinary notes, nothing sensitive\n');
  });

  // --- a shell quote between `=` and `@` ---------------------------------------------
  // `-F "body=@f"` was matched from the start and `-F body="@f"` was not, which is the
  // same command quoted one character earlier. A guard that covers one spelling of
  // ordinary quoting and not the other reads as covered while it is not.
  it('reads a gh api field whose @ marker is inside double quotes', () => {
    expect(run(`gh api repos/o/r/issues -X POST -F body="@${secret}"`).code).toBe(2);
  });

  it('reads a gh api field whose @ marker is inside single quotes', () => {
    expect(run(`gh api repos/o/r/issues -X POST -F body='@${secret}'`).code).toBe(2);
  });

  it('still reads the unquoted spelling (control)', () => {
    expect(run(`gh api repos/o/r/issues -X POST -F body=@${secret}`).code).toBe(2);
  });

  it('still reads the outer-quoted spelling (control)', () => {
    expect(run(`gh api repos/o/r/issues -X POST -F "body=@${secret}"`).code).toBe(2);
  });

  // --- gh release create positional assets --------------------------------------------
  // The gist positional branch was added by this PR; its sibling was not. Same shape,
  // same PUBLISHING entry, never opened.
  it('reads a positional release asset', () => {
    expect(run(`gh release create v1 ${secret}`).code).toBe(2);
  });

  it('reads a positional release asset alongside a clean notes file', () => {
    expect(run(`gh release create v1 ${secret} --notes-file ${clean}`).code).toBe(2);
  });

  it('reads a positional release asset carrying a #label', () => {
    // gh labels an asset as `path#Display Name`; the path is what precedes the #.
    expect(run(`gh release create v1 ${secret}#Installer`).code).toBe(2);
  });

  it('does not mistake the release TAG for a file', () => {
    // The first positional is the tag. If the tag were read as a path, a repo with a
    // file named after the tag would be scanned instead of the asset — and, worse, an
    // unreadable tag would refuse every release. Clean asset, so a pass here means the
    // tag skip worked rather than that nothing was read.
    expect(run(`gh release create v1 ${clean}`).code).toBe(0);
  });

  it('still allows a release with no file arguments at all', () => {
    expect(run(`gh release create v1 --title 'v1' --generate-notes`).code).toBe(0);
  });

  it('still allows a gist positional (the sibling source is unaffected)', () => {
    expect(run(`gh gist create ${secret}`).code).toBe(2);
  });
});

describe('KNOWN LIMITS — these pin the HEADER, not the behaviour', () => {
  // READ THIS BEFORE CHANGING ANYTHING HERE.
  //
  // Every assertion below expects exit 0 on a command that publishes a secret. That is
  // NOT a claim the behaviour is correct. It is a claim the guard's header is ACCURATE:
  // the header names four limits it does not cover, and these assert each is still
  // exactly as described.
  //
  // A RED test here means a limit CLOSED. That is good news and the right response is
  // to update the KNOWN LIMITS section of scripts/hooks/publication-guard.js and then
  // move the case into the blocking suites above — NOT to make the assertion pass.
  //
  // Why pin a gap at all: the repository owner narrowed this control's claim on
  // 2027-01-01 to "stops accidents, not adversaries". A documented limit that has
  // quietly closed, or quietly widened, sends a reader to the wrong control. This
  // repo's recurring defect is a description that outlives the thing it describes, so
  // the description is now machine-checked.
  //
  // Each limit sits beside a CONTROL the guard does block, asserted in the same run.
  // Without that, a limit row passing would be indistinguishable from the hook being
  // broken, silent, or not wired up at all — an absence read as a clean reading, which
  // is the one failure this file can least afford.
  let secret: string;
  const planted = `sb_secret_${'Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5A'}`;

  beforeAll(() => {
    secret = join(dir, 'limits-secret.md');
    writeFileSync(secret, `the value is ${planted}\n`);
  });

  describe('control — the instrument can return the other answer', () => {
    it('blocks a body file naming the secret', () => {
      expect(run(`gh pr create --title x --body-file ${secret}`).code).toBe(2);
    });

    it('blocks piped stdin when no escaped quote hides the pipe', () => {
      expect(run(`cat ${secret} | gh pr create --title x --body-file -`).code).toBe(2);
    });

    it('blocks -F when the only "gh api" is inside quotes', () => {
      expect(run(`gh pr create --title 'see gh api docs' -F ${secret}`).code).toBe(2);
    });

    it('blocks a positional the hook CAN resolve', () => {
      expect(run(`gh gist create ${secret}`).code).toBe(2);
      expect(run(`gh release create v1 ${secret}`).code).toBe(2);
    });
  });

  // LIMIT 1 — the shell expands before gh runs, so the bytes never reach this hook.
  // Unclosable by reading at any effort. Closing it means refusing expandable heredocs.
  it('LIMIT 1: an unquoted heredoc with command substitution publishes unread', () => {
    const cmd = `gh pr create --title x --body-file - <<EOF\n$(cat ${secret})\nEOF`;
    expect(run(cmd).code).toBe(0);
  });

  // LIMIT 2 — `/'[^']*'|"[^"]*"/` is not shell quoting. Two escaped \" pair as a run and
  // blank the real `<` between them, while $((1<<2)) supplies the `<<` the gate wants.
  it('LIMIT 2: an escaped quote desynchronises the quote-blanking', () => {
    const cmd =
      `gh pr create --title a\\" --body-file - < ${secret} --body "z" --label $((1<<2))`;
    expect(run(cmd).code).toBe(0);
  });

  // LIMIT 3 — isApi is decided over the whole command. Splitting on && ; | would itself
  // be shell parsing, which is LIMIT 2 again one level down.
  it('LIMIT 3: a chained gh api mutes the -F reader only when it comes FIRST', () => {
    // NARROWED 2027-01-02. Both halves are asserted on purpose: the first draft of the
    // header said this limit had closed, when in fact it had halved, and only probing
    // both orders showed which half. If the publish-first rows start passing again the
    // narrowing has been undone; if the api-first rows start blocking, the header is
    // stale and must lose this limit.
    expect(run(`gh pr create --title x -F ${secret} && gh api repos/o/r`).code).toBe(2);
    expect(run(`gh pr create --title x -F ${secret} ; gh api repos/o/r`).code).toBe(2);
    expect(run(`gh api repos/o/r && gh pr create --title x -F ${secret}`).code).toBe(0);
    expect(run(`gh api repos/o/r ; gh pr create --title x -F ${secret}`).code).toBe(0);
    // A leading `gh workflow` does it too — including `gh workflow list`, which publishes
    // nothing. The header named only `gh api` until this was measured.
    expect(run(`gh workflow run ci.yml && gh pr create --title x -F ${secret}`).code).toBe(0);
    expect(run(`gh workflow list ; gh pr create --title x -F ${secret}`).code).toBe(0);
  });

  // LIMIT 4 — the one deliberate trade rather than a defeat. A bare token may be a
  // flag's value, and refusing every unrecognised word is the cry-wolf failure. Bounded:
  // a path neither we nor gh can read publishes nothing, because gh refuses the command.
  it('LIMIT 4: an unresolvable positional is skipped, not refused', () => {
    expect(run(`gh gist create ~/leak.txt`).code).toBe(0);
    expect(run(`gh gist create $HOME/leak.txt`).code).toBe(0);
    expect(run(`gh release create v1 ~/leak.txt`).code).toBe(0);
  });

  // The header and this suite must stay in step in BOTH directions: a limit removed
  // from the code without being removed from the header leaves a reader trusting the
  // wrong control, which is the failure this whole section exists to prevent.
  it.each([
    ['a backslash escape', String.raw`gh api repos/o/r/issues -X P\\OST -F body=@PLANTED`],
    ['ANSI-C quoting', String.raw`gh api repos/o/r/issues --method=$'POST' -F body=@PLANTED`],
    ['adjacent quoted runs', String.raw`gh api repos/o/r/issues "--method"="POST" -F body=@PLANTED`],
  ])('limit 2 still covers %s in a method value', (_label, template) => {
    // These assert the HEADER is accurate, not that the behaviour is right. A red here
    // means a limit CLOSED and the header is now wrong - correct the header, never this
    // assertion. All three reach gh as a plain POST; the guard exits 0.
    const planted = join(dir, 'limit2-body.md');
    writeFileSync(planted, `x\n\nsb_secret_${'Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5A'}\n`);
    expect(run(template.replace('PLANTED', planted)).code).toBe(0);
  });

  it('and the ORDINARY spellings of those same flags are closed', () => {
    // The control that makes the rows above a scope statement rather than an excuse.
    const planted = join(dir, 'limit2-control.md');
    writeFileSync(planted, `x\n\nsb_secret_${'Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5A'}\n`);
    const AT = '=@';
    expect(run(`gh api repos/o/r/issues -X POST -F body${AT}${planted}`).code).toBe(2);
    expect(run(`gh api repos/o/r/issues --method="POST" -F body${AT}${planted}`).code).toBe(2);
    expect(run(`gh api repos/o/r/issues -Fbody${AT}${planted}`).code).toBe(2);
  });

  it('the header documents exactly these four limits', () => {
    const src = readFileSync(GUARD, 'utf8');
    // The header is a wrapped block comment, so match on the prose with the comment
    // furniture and line breaks collapsed. Asserting an unwrapped substring would fail
    // on reflow — a brittle instrument that sends the next reader to re-word a
    // sentence rather than to check whether the claim is still true.
    const prose = src.replace(/\n\s*\*\s?/g, ' ').replace(/\s+/g, ' ');
    expect(src).toContain('KNOWN LIMITS');
    expect(prose).toContain('stops accidents, not adversaries');
    for (const n of ['1.', '2.', '3.', '4.']) {
      expect(src.slice(src.indexOf('KNOWN LIMITS'))).toContain(`\n * ${n} `);
    }
    // 5. would mean a limit was added to the code without this suite learning about it.
    expect(src.slice(src.indexOf('KNOWN LIMITS'), src.indexOf('Register on Bash')))
      .not.toContain('\n * 5. ');
  });
});

describe('a # in a positional path means different things per subcommand', () => {
  // Strix Review 6 confirmed this against the real hook and rejected it as a
  // *vulnerability* (no attacker/victim boundary on a local self-check) while confirming
  // the behaviour. It is still a defect, and a different class from the four documented
  // limits: `report#2.md` is an ordinary filename, not a contrived spelling, so this is
  // squarely the accident the narrowed claim promises to stop. It was introduced by THIS
  // PR, when the gist-only positional branch became a table and both rows inherited the
  // release `path#Label` split.
  let plain: string;
  let hashName: string;
  const planted = `sb_secret_${'Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5A'}`;

  beforeAll(() => {
    plain = join(dir, 'hash-plain.md');
    writeFileSync(plain, `the value is ${planted}\n`);
    hashName = join(dir, 'hash#1.md');
    writeFileSync(hashName, `the value is ${planted}\n`);
  });

  it('control: a gist positional with no # is read', () => {
    expect(run(`gh gist create ${plain}`).code).toBe(2);
  });

  it('reads a gist positional whose FILENAME contains #', () => {
    expect(run(`gh gist create ${hashName}`).code).toBe(2);
  });

  it('reads it when quoted too', () => {
    expect(run(`gh gist create '${hashName}'`).code).toBe(2);
  });

  it('still strips #Label from a release asset, which is gh syntax there', () => {
    // `gh release create v1 dist.zip#Installer` names the asset. gh splits on that `#`
    // itself, so stripping matches the tool rather than second-guessing it.
    expect(run(`gh release create v1 ${plain}#Installer`).code).toBe(2);
  });

  it('control: a release asset with no label is still read', () => {
    expect(run(`gh release create v1 ${plain}`).code).toBe(2);
  });

  it('does not treat a DIRECTORY as a readable body', () => {
    // resolveCandidate used existsSync, which is true for a directory, so readFileSync
    // threw EISDIR and the fail-closed path turned it into a refusal. Found when this
    // guard blocked the commit that was describing it: prose naming a publishing verb
    // put a directory name where a positional path would be. A directory never held the
    // body, so recognising it as "not a file" is not a weakening.
    expect(run(`gh gist create ${dir}`).code).toBe(0);
  });
});

describe('a path that EXISTS but is not a regular file is refused, never skipped', () => {
  // This pins a REGRESSION this PR shipped for one commit, caught by review probing the
  // change rather than by the suite. Making resolveCandidate require isFile() fixed a
  // false block on directories and silently removed a real one: `gh gist create <fifo>`
  // went from BLOCKED to ALLOWED, because readFileSync reads a fifo perfectly well once
  // something writes to it. The commit message asserted the opposite without measuring.
  //
  // The distinction the code now makes, and this suite holds it to:
  //   absent  — nothing on disk. A FLAG's value is refused; a POSITIONAL is skipped,
  //             which is documented KNOWN LIMIT 4 and is what stops it crying wolf on
  //             prose and flag values.
  //   special — a real object that can carry bytes (fifo, socket, device). Refused on
  //             BOTH paths: the user named it, and this hook will not read it.
  // A directory counts as absent, which is what keeps the false-block fix.
  const mkfifo = process.platform !== 'win32';
  const maybe = mkfifo ? it : it.skip;
  let fifo: string;
  let plain: string;
  const planted = `sb_secret_${'Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5A'}`;

  // A fifo with no writer blocks forever on read, so bound the run: the fix refuses it
  // without opening it, and a version that tried to read would surface as a timeout
  // rather than hanging the suite.
  function runBounded(command: string): number {
    const r = spawnSync(process.execPath, [GUARD], {
      input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }),
      encoding: 'utf8',
      timeout: 10000,
      maxBuffer: 16 * 1024 * 1024,
    });
    return r.status ?? -1;
  }

  beforeAll(() => {
    plain = join(dir, 'fifo-control.md');
    writeFileSync(plain, `the value is ${planted}\n`);
    if (mkfifo) {
      fifo = join(dir, 'a-pipe');
      spawnSync('mkfifo', [fifo]);
    }
  });

  it('control: a regular file is still read on both paths', () => {
    expect(runBounded(`gh gist create ${plain}`)).toBe(2);
    expect(runBounded(`gh pr create --title x --body-file ${plain}`)).toBe(2);
  });

  maybe('refuses a fifo named as a gist positional', () => {
    expect(runBounded(`gh gist create ${fifo}`)).toBe(2);
  });

  maybe('refuses a fifo named as a release asset', () => {
    expect(runBounded(`gh release create v1 ${fifo}`)).toBe(2);
  });

  maybe('refuses a fifo named by a file flag', () => {
    expect(runBounded(`gh pr create --title x --body-file ${fifo}`)).toBe(2);
  });

  it('a DIRECTORY is still skipped, not refused — the false-block fix holds', () => {
    expect(runBounded(`gh gist create ${dir}`)).toBe(0);
  });

  it('an absent positional is still skipped — KNOWN LIMIT 4 is unchanged', () => {
    expect(runBounded(`gh gist create ${join(dir, 'no-such-file.md')}`)).toBe(0);
  });

  it('an absent FLAG value is still refused — the asymmetry is deliberate', () => {
    expect(runBounded(`gh pr create --title x --body-file ${join(dir, 'nope.md')}`)).toBe(2);
  });
});

describe('the ENTRY GATE recognises a command, not a spelling of one', () => {
  // The gate is the one question asked BEFORE any of the above matters: is this command
  // a publish at all? A `false` here means the hook exits 0 having scanned nothing, so a
  // gap in this gate is not narrower than a gap in the source readers — it is wider than
  // all of them at once. Every case below is ordinary documented usage with no evasion,
  // and every one was ALLOWED before 2027-01-01 [MEASURED, against the four positive
  // controls in the first block, which were blocked on both sides].
  let body: string;
  beforeAll(() => {
    body = join(dir, 'gate-body.md');
    // Split so no contiguous key shape is ever written to disk — see the note at the top
    // of this file. A real-shaped value planted here IS caught by the gitleaks rule, and
    // that negative control was re-run on 2027-01-01.
    writeFileSync(body, `notes\n\nsb_secret_${'Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5A'}\n`);
  });

  describe('positive controls — these were blocked before the change too', () => {
    it('gh pr create --body-file', () => {
      expect(run(`gh pr create --title x --body-file ${body}`).code).toBe(2);
    });
    it('gh api -X POST with a field file', () => {
      expect(run(`gh api repos/o/r/issues -X POST -F body=@${body}`).code).toBe(2);
    });
    it('gh release create --notes-file', () => {
      expect(run(`gh release create v1 --notes-file ${body}`).code).toBe(2);
    });
  });

  describe('--method, gh\u2019s own long form of -X', () => {
    // Not read off the help text: each spelling was sent to the live CLI against a route
    // where GET answers 200, and each answered 403, so each really does become a POST.
    it.each([
      ['--method POST', `gh api repos/o/r/issues --method POST -F body=@`],
      ['--method=POST', `gh api repos/o/r/issues --method=POST -F body=@`],
      ['--method PATCH', `gh api repos/o/r/issues/1 --method PATCH -F body=@`],
      ['-X=POST', `gh api repos/o/r/issues -X=POST -F body=@`],
    ])('%s is a publish', (_label, prefix) => {
      expect(run(`${prefix}${body}`).code).toBe(2);
    });

    it('-iX POST — clustered, which is the THIRD clustering hole in this file', () => {
      // gh bundles shorthands with the last taking the value, so `-iX POST` is `--include
      // --method POST`. Matching a trailing X in a cluster is the rule; listing `-iX`
      // would be the instance, and this file has been bitten by that choice twice.
      expect(run(`gh api repos/o/r/issues -iX POST -F body=@${body}`).code).toBe(2);
    });

    it('a GET is not a publish, however it is spelt', () => {
      expect(run(`gh api repos/o/r/pulls --method GET`).code).toBe(0);
      expect(run(`gh api repos/o/r/pulls`).code).toBe(0);
    });
  });

  describe('a flag may sit between gh and its subcommand', () => {
    // Measured against a control rather than assumed: `gh -Q x/y pr create` answers
    // "unknown shorthand flag" while `gh -R x/y pr create` prints help, so gh really
    // does accept it there — and so does any other value-taking flag.
    it.each([
      ['-R before pr create', `gh -R o/r pr create --title x --body-file `],
      ['--repo before pr create', `gh --repo o/r pr create --title x --body-file `],
      ['-R before issue create', `gh -R o/r issue create --title x --body-file `],
      ['--repo before release create', `gh --repo o/r release create v1 --notes-file `],
    ])('%s', (_label, prefix) => {
      expect(run(`${prefix}${body}`).code).toBe(2);
    });

    it('-R before gist create, whose file is a positional', () => {
      expect(run(`gh -R o/r gist create ${body}`).code).toBe(2);
    });

    it('a flag between the noun and the verb does not hide the verb either', () => {
      expect(run(`gh gist --public create ${body}`).code).toBe(2);
    });

    it('a flag VALUE spelt like a subcommand cannot shadow the real one', () => {
      // This is why every candidate pair is read instead of the first: if the scan
      // stopped at `gist` here, a caller could mute the gate by choosing a repo name.
      expect(run(`gh --repo gist pr create --title x --body-file ${body}`).code).toBe(2);
    });
  });

  describe('publishing subcommands the list never named', () => {
    it('gh pr review posts a review body', () => {
      expect(run(`gh pr review 1 --comment -F ${body}`).code).toBe(2);
      expect(run(`gh pr review 1 --approve --body-file ${body}`).code).toBe(2);
    });

    it('gh release edit rewrites the notes of a PUBLISHED release', () => {
      expect(run(`gh release edit v1 --notes-file ${body}`).code).toBe(2);
    });

    it('gh release upload adds asset FILES to a published release', () => {
      // The sibling of release create's assets, which this file already records as a
      // hole it shipped. `upload` is how an asset reaches a release that already exists.
      expect(run(`gh release upload v1 ${body}`).code).toBe(2);
    });

    it('gh gist edit replaces a gist\u2019s file, skipping the id positional', () => {
      expect(run(`gh gist edit abc123 ${body}`).code).toBe(2);
    });

    it('a non-publishing verb on a publishing noun stays allowed', () => {
      expect(run('gh pr list --limit 10').code).toBe(0);
      expect(run('gh release list').code).toBe(0);
      expect(run('gh gist list').code).toBe(0);
    });
  });

  describe('the gate stays anchored to gh', () => {
    it('a noun and verb with no gh in the command is not a publish', () => {
      expect(run(`npm run release create ${body}`).code).toBe(0);
      expect(run(`./deploy.sh gist create ${body}`).code).toBe(0);
    });
  });

  describe('the unit behind the gate', () => {
    it('ghSubcommands reports every candidate pair, in order', () => {
      const toks = 'gh --repo gist pr create --title x'.split(' ');
      expect(guard.ghSubcommands(toks)).toEqual([
        { noun: 'gist', verb: 'pr', nounAt: 2 },
        { noun: 'pr', verb: 'create', nounAt: 3 },
      ]);
    });

    it('ghSubcommands returns nothing without a gh token', () => {
      expect(guard.ghSubcommands('npm run pr create'.split(' '))).toEqual([]);
    });

    it('hasMutatingMethod covers every spelling gh accepts, and no read method', () => {
      for (const t of ['-X POST', '-XPOST', '-X=POST', '--method POST', '--method=POST', '-iX POST']) {
        expect(guard.hasMutatingMethod(t.split(' '))).toBe(true);
      }
      for (const t of ['--method GET', '-X GET', '-X HEAD', '--methodology POST']) {
        expect(guard.hasMutatingMethod(t.split(' '))).toBe(false);
      }
    });

    it('the table is a table, so a new subcommand is a row and not a regex', () => {
      // Pinned as an EXACT set on purpose, the same argument as this repo's other
      // ratchets: adding a noun should be a deliberate act with a measurement behind it,
      // not something that drifts in. When this goes red, the question to answer is
      // "was that row verified against gh's help?", and then update the list.
      expect(Object.keys(guard.PUBLISHING_SUBCOMMANDS).sort()).toEqual([
        'api',
        'gist',
        'issue',
        'pr',
        'project',
        'release',
        'repo',
        'workflow',
      ]);
      expect(guard.PUBLISHING_SUBCOMMANDS['api']).toEqual([]);
    });
  });
});

describe('the gate asks what the command DOES, not how it is spelt', () => {
  // Added 2027-01-01 after a reviewer probed this very surface and the probe found gaps
  // in the FIX above, not only in the code it replaced. Each case was ALLOWED by the
  // first version of the subcommand table.
  let body: string;
  beforeAll(() => {
    body = join(dir, 'gate2-body.md');
    writeFileSync(body, `notes\n\nsb_secret_${'Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5A'}\n`);
  });

  describe('gh api writes when parameters are added, with no method flag at all', () => {
    // gh's own help: "The default HTTP request method is GET normally and POST if any
    // parameters were added", and its worked example is `--input file.json` with no
    // method. Measured with GH_DEBUG=api, which prints the request line before sending:
    // no parameters prints `> GET`, `-f note=x` and `--input file` each print `> POST`.
    it('--input with no method is a publish', () => {
      expect(run(`gh api repos/o/r/issues --input ${body}`).code).toBe(2);
    });

    it('a field file with no method is a publish', () => {
      expect(run(`gh api repos/o/r/issues -F body=@${body}`).code).toBe(2);
      expect(run(`gh api repos/o/r/issues --field body=@${body}`).code).toBe(2);
    });

    it('an EXPLICIT read method beats the inference', () => {
      // `-X GET -f a=b` sends the parameters as a query string. Naming GET is a
      // statement about the request; inference only applies when nothing was named.
      expect(guard.apiPublishes('gh api r -X GET -f a=b'.split(' '))).toBe(false);
      expect(guard.apiPublishes('gh api r --method GET --input f'.split(' '))).toBe(false);
      expect(guard.apiPublishes('gh api r --method HEAD -f a=b'.split(' '))).toBe(false);
    });

    it('no parameters and no method is a read', () => {
      expect(guard.apiPublishes('gh api repos/o/r/pulls'.split(' '))).toBe(false);
      expect(guard.apiPublishes('gh api repos/o/r/pulls -q .title'.split(' '))).toBe(false);
      expect(guard.apiPublishes('gh api repos/o/r/pulls -H accept:x'.split(' '))).toBe(false);
    });
  });

  describe('gh named by path rather than bare', () => {
    // Ordinary on a machine where gh is not on PATH; both were ALLOWED before.
    it.each([
      ['absolute', `/usr/bin/gh pr create --title x --body-file `],
      ['relative', `./gh pr create --title x --body-file `],
    ])('%s path still reaches the gate', (_l, prefix) => {
      expect(run(`${prefix}${body}`).code).toBe(2);
    });

    it('a word merely ENDING in gh is not the cli', () => {
      expect(guard.ghSubcommands('ugh pr create'.split(' '))).toEqual([]);
      expect(guard.ghSubcommands('highlight pr create'.split(' '))).toEqual([]);
    });
  });

  describe('subcommands verified against gh\u2019s own help', () => {
    it('gh pr merge carries a body into permanent history, and takes a FILE', () => {
      expect(run(`gh pr merge 1 --squash --body-file ${body}`).code).toBe(2);
    });

    it.each([
      ['gh pr close --comment', 'gh pr close 1 --comment'],
      ['gh issue close --comment', 'gh issue close 1 --comment'],
      ['gh repo edit --description', 'gh repo edit o/r --description'],
      ['gh project item-create --body', 'gh project item-create 1 --body'],
      ['gh pr merge --body', 'gh pr merge 1 --squash --body'],
    ])('%s publishes its inline text', (_label, prefix) => {
      const planted = `key sb_secret_${'Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5A'}`;
      expect(run(`${prefix} "${planted}"`).code).toBe(2);
    });

    it('gh workflow run is a publish; whether its file is READ is pinned below', () => {
      // This assertion's NAME used to claim the file was read. It was not: the refusal
      // came from failing closed on `notes=@<path>`, which is not a path. Same exit code,
      // different evidence. The honest version of that claim, which discriminates on WHY
      // the guard refused, lives in "a refusal that SCANNED is not the same evidence as
      // one that failed closed" - and it went red against this commit's parent.
      expect(run(`gh workflow run ci.yml -F notes=@${body}`).code).toBe(2);
    });

    it('the same subcommands stay allowed with nothing secret in them', () => {
      expect(run('gh pr merge 1 --squash').code).toBe(0);
      expect(run("gh issue close 1 --comment 'fixed in main'").code).toBe(0);
      expect(run("gh repo edit o/r --description 'a scoring engine'").code).toBe(0);
      expect(run('gh workflow run ci.yml -f env=staging').code).toBe(0);
    });

    it('a subcommand verified to take NO body is deliberately absent', () => {
      // `gh gist rename` and `gh release delete` were checked the same way and carry no
      // body, notes, comment or description. The table grows on evidence, not on family
      // resemblance — so these assert the ABSENCE is intentional, not an oversight.
      expect(guard.PUBLISHING_SUBCOMMANDS['gist']).not.toContain('rename');
      expect(guard.PUBLISHING_SUBCOMMANDS['release']).not.toContain('delete');
    });

    it('gh secret set is not a publish, and must not become one', () => {
      // It sends a value to GitHub ENCRYPTED, which is the opposite of publishing it.
      // Blocking it would train the operator to bypass the hook, which costs more than
      // it saves.
      expect(guard.PUBLISHING_SUBCOMMANDS['secret']).toBeUndefined();
      expect(guard.isPublishing('gh secret set MY_KEY')).toBe(false);
    });
  });
});

describe('shell quoting inside an attached method value', () => {
  // From a reviewer's LOW finding on the merged commit that added `--method` support,
  // measured here before it was acted on: the three reported spellings were ALLOWED while
  // their unquoted forms were BLOCKED. PRE-EXISTING rather than a regression - the guard
  // as it stood before the subcommand table allowed `-X"POST"` too.
  let qbody: string;
  beforeAll(() => {
    qbody = join(dir, 'quoted-body.md');
    writeFileSync(qbody, `notes\n\nsb_secret_${'Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5A'}\n`);
  });

  it.each([
    ['--method="POST"', '--method="POST"'],
    ["--method='POST'", "--method='POST'"],
    ['-X"POST"', '-X"POST"'],
    ["-X='PATCH'", "-X='PATCH'"],
    // The shell CONCATENATES, so this really does reach gh as --method=POST. Stripping
    // only the edge quotes would have left this one open, which is why every quote goes.
    ['--method=P"OS"T', '--method=P"OS"T'],
  ])('%s is a publish', (_label, flag) => {
    expect(run(`gh api repos/o/r/issues ${flag} -F ${'body=@'}${qbody}`).code).toBe(2);
  });

  it('an explicit QUOTED read method is still a read', () => {
    // The quote must not turn a GET into a write either: naming GET is a statement about
    // the request, and it beats the parameter inference whatever quoting it carries.
    expect(guard.apiPublishes(['gh', 'api', 'r', '--method="GET"', '-f', 'a=b'])).toBe(false);
    expect(guard.apiPublishes(['gh', 'api', 'r', "-X'GET'", '--input', 'f'])).toBe(false);
  });

  it('methodValue removes quoting wherever it sits, not only at the edges', () => {
    expect(guard.methodValue('"POST')).toBe('POST');
    expect(guard.methodValue("'POST'")).toBe('POST');
    expect(guard.methodValue('P"OS"T')).toBe('POST');
    expect(guard.methodValue('POST')).toBe('POST');
  });
});

describe('an ATTACHED gh api field flag still names a parameter', () => {
  // The fourth time the attached-shorthand shape has cost this file something, after
  // `-dF notes.md` and `-iX POST`. Found while a reviewer probed this same surface, and
  // measured: gh sends POST for all three (GH_DEBUG=api), so these are ordinary usage.
  //
  // The defect was not the spellings. gatherText's `-F` reader already spelt this with an
  // optional separator and would have read them; the GATE required the token to end at
  // the letter, so the reader never ran. Two places deciding separately what command they
  // were looking at - the same disagreement `ghSubcommands` exists to end, one layer down.
  let abody: string;
  const AT = '=@';
  beforeAll(() => {
    abody = join(dir, 'attached-body.md');
    writeFileSync(abody, `notes\n\nsb_secret_${'Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5A'}\n`);
  });

  it.each([
    ['-Fbody=@file', '-Fbody'],
    ['-fbody=@file', '-fbody'],
    ['-iFbody=@file (clustered)', '-iFbody'],
  ])('%s is a publish', (_label, flag) => {
    expect(run(`gh api repos/o/r/issues ${flag}${AT}${abody}`).code).toBe(2);
  });

  it.each([
    ['-F body=@file', `-F body${AT}`],
    ['--field body=@file', `--field body${AT}`],
  ])('%s stays a publish', (_label, prefix) => {
    expect(run(`gh api repos/o/r/issues ${prefix}${abody}`).code).toBe(2);
  });

  it('the gate and the reader agree on what spells a parameter flag', () => {
    // Asserted on the shared constant rather than on behaviour alone, because the bug was
    // precisely that the two spellings had drifted apart while both looked reasonable.
    for (const tok of ['-F', '-f', '-F=x', '-Fbody=@f', '-fbody=@f', '-iFbody=@f', '-iF']) {
      expect(guard.API_PARAM_SHORT.test(tok)).toBe(true);
    }
    for (const tok of ['--foo', '-q', '-X', '-H', 'gh', 'api', 'repos/o/r']) {
      expect(guard.API_PARAM_SHORT.test(tok)).toBe(false);
    }
  });

  it('a read is still a read, attached flags and all', () => {
    // An explicit read method beats the inference whatever spelling carries the params.
    expect(guard.apiPublishes(['gh', 'api', 'r', '-X', 'GET', '-fa=b'])).toBe(false);
    expect(guard.apiPublishes(['gh', 'api', 'r'])).toBe(false);
    expect(guard.apiPublishes(['gh', 'api', 'r', '-q', '.title'])).toBe(false);
  });
});

describe('a refusal that SCANNED is not the same evidence as one that failed closed', () => {
  // From a reviewer's finding aimed at a TEST rather than at the code, and it landed.
  // `gh workflow run -F notes=@file` asserted exit 2 under a name claiming the file was
  // read. It was not: the flag reader took `notes=@<path>` for a path, could not resolve
  // it, and failed closed. Same exit code, entirely different evidence - LESSONS rule 5
  // inside a change whose whole subject is instruments that cannot return the other answer.
  //
  // These helpers exist so the two can never again be interchangeable in an assertion.
  const scanned = (r: { code: number; stderr: string }) =>
    r.code === 2 && /forbidden value\(s\)/.test(r.stderr);
  const failedClosed = (r: { code: number; stderr: string }) =>
    r.code === 2 && /could not be read/.test(r.stderr);

  let dirty: string;
  let clean: string;
  const AT = '=@';
  beforeAll(() => {
    dirty = join(dir, 'r5-dirty.md');
    clean = join(dir, 'r5-clean.md');
    writeFileSync(dirty, `notes\n\nsb_secret_${'Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5A'}\n`);
    writeFileSync(clean, 'release notes\n\nnothing secret here\n');
  });

  it('the two helpers describe different refusals, or they prove nothing', () => {
    // The instrument's own control: a missing file fails closed, a real one is scanned.
    expect(failedClosed(run(`gh pr create --title x --body-file ${join(dir, 'nope.md')}`))).toBe(true);
    expect(scanned(run(`gh pr create --title x --body-file ${dirty}`))).toBe(true);
  });

  describe('workflow field files are READ, not merely refused', () => {
    it.each([
      ['-F notes=@file', `-F notes${AT}`],
      ['--field notes=@file', `--field notes${AT}`],
      [`--field=notes=@file`, `--field${AT.slice(0, 1)}notes${AT}`],
    ])('%s is scanned', (_label, flag) => {
      expect(scanned(run(`gh workflow run ci.yml ${flag}${dirty}`))).toBe(true);
    });

    it('and CLEAN workflow field files are not refused at all', () => {
      // The commit that added the `workflow: ['run']` row introduced a FALSE refusal
      // here: `-F notes=@clean.md` was read as a path, unresolvable, and blocked. A guard
      // that cries wolf on clean content gets switched off, which costs more than the
      // gap it closed.
      expect(run(`gh workflow run ci.yml -F notes${AT}${clean}`).code).toBe(0);
      expect(run(`gh workflow run ci.yml --field notes${AT}${clean}`).code).toBe(0);
      expect(run(`gh api repos/o/r/issues -F body${AT}${clean}`).code).toBe(0);
    });
  });

  describe('-F is read as the flag the SUBCOMMAND says it is', () => {
    it('on pr/issue/release it is --body-file, so the value is a path', () => {
      expect(scanned(run(`gh pr merge 1 --squash -F ${dirty}`))).toBe(true);
      expect(scanned(run(`gh pr create --title x -F ${dirty}`))).toBe(true);
      expect(run(`gh pr merge 1 --squash -F ${clean}`).code).toBe(0);
    });

    it('on api and workflow it is --field, so the value is key=value', () => {
      // Asserted through behaviour rather than on a flag, because the defect was that
      // ONE of the two cases was missing while the other looked correct.
      expect(scanned(run(`gh api repos/o/r/issues -F body${AT}${dirty}`))).toBe(true);
      expect(scanned(run(`gh workflow run ci.yml -F notes${AT}${dirty}`))).toBe(true);
    });
  });

  describe('a flag VALUE spelled like a subcommand must not mute the reader', () => {
    // A REGRESSION THIS PR INTRODUCED, found by review 3 and measured here. The `-F`
    // disambiguation above asked the GATE's own `ghSubcommands(...).some(...)`, which
    // returns EVERY candidate pair on purpose. For the gate that breadth is the safe
    // direction; for THIS question it fails OPEN, because one more pair can only make the
    // guard more likely to stop reading a file. So an ordinary `--title workflow` matched
    // `workflow` as a noun and the body file went unopened. `main` blocks that command.
    //
    // Pinned through behaviour AND through the two readers, because behaviour agreeing
    // today is exactly what the broken version looked like from the outside.
    it('an ordinary title or base that happens to name a subcommand is still scanned', () => {
      expect(scanned(run(`gh pr create --title workflow -F ${dirty}`))).toBe(true);
      expect(scanned(run(`gh pr create --title api -F ${dirty}`))).toBe(true);
      expect(scanned(run(`gh pr create --base api -F ${dirty}`))).toBe(true);
      expect(scanned(run(`gh pr create --title gist -F ${dirty}`))).toBe(true);
    });

    it('and the same command with CLEAN content is still allowed', () => {
      // The other half: the fix must not buy its coverage back with a false refusal.
      expect(run(`gh pr create --title workflow -F ${clean}`).code).toBe(0);
      expect(run(`gh pr create --base api -F ${clean}`).code).toBe(0);
    });

    it('the gate keeps breadth while the dispatch reader narrows - they must differ', () => {
      // If these ever agree, one of the two consumers has taken the other's fail-safe
      // direction, which is the defect. `gh pr create --title workflow` dispatches `pr`.
      const toks = 'gh pr create --title workflow -F body.md'.split(' ');
      expect(guard.ghSubcommands(toks).map((c: { noun: string }) => c.noun)).toEqual(['pr', 'workflow']);
      expect(guard.ghDispatched(toks)?.noun).toBe('pr');
      // And a real `gh api` is still read as api, or the d11e050f fix is undone.
      expect(guard.ghDispatched('gh api repos/o/r/issues -F body=@f'.split(' '))?.noun).toBe('api');
      expect(guard.ghDispatched('gh workflow run ci.yml -F notes=@f'.split(' '))?.noun).toBe('workflow');
    });

    it('a redirection operand named like a subcommand is still scanned', () => {
      // The SECOND regression this resolver produced, found by review 4. A redirect
      // operand is a filename the shell consumes before gh runs, so a file called `api`
      // or `workflow` sitting between `gh` and the real verb is not the subcommand.
      // main scans all of these.
      expect(scanned(run(`gh < api pr create --title x -F ${dirty}`))).toBe(true);
      expect(scanned(run(`gh > workflow pr create --title x -F ${dirty}`))).toBe(true);
      expect(scanned(run(`gh 2> api pr create --title x -F ${dirty}`))).toBe(true);
      expect(scanned(run(`gh >> workflow pr create --title x -F ${dirty}`))).toBe(true);
    });

    it('every redirect SPELLING is covered, not the six that were enumerated first', () => {
      // The first fix listed six and missed these four; main scanned all of them.
      expect(scanned(run(`gh &> api pr create --title x -F ${dirty}`))).toBe(true);
      expect(scanned(run(`gh &>> api pr create --title x -F ${dirty}`))).toBe(true);
      expect(scanned(run(`gh >| api pr create --title x -F ${dirty}`))).toBe(true);
      expect(scanned(run(`gh <> api pr create --title x -F ${dirty}`))).toBe(true);
    });

    it('the redirect rule is a character rule, and rejects words in BOTH directions', () => {
      // A rule that only said yes would pass while swallowing `api` itself. The second
      // half is the half that can fail: it asserts ordinary words are NOT redirects.
      for (const op of ['<', '>', '>>', '<<', '<<<', '2>', '&>', '&>>', '>|', '<>', '2>&1', '1>&2']) {
        expect(guard.isRedirectOperator(op)).toBe(true);
      }
      for (const word of ['api', 'workflow', 'pr', '2', '&&', '|', 'o/r', 'ci.yml', '--title', '-F', '']) {
        expect(guard.isRedirectOperator(word)).toBe(false);
      }
    });

    it('a TRAILING redirect was never the defect, and is the control that shows it', () => {
      // My own first probe of that finding used a trailing redirect, which `pr` already
      // shadows, and so reported "not reproduced". These rows pass on BOTH sides: they
      // are here to stop the next reader re-testing the easy placement and clearing the
      // shape instead of the defect.
      expect(scanned(run(`gh pr create --title x -F ${dirty} > api`))).toBe(true);
      expect(scanned(run(`gh pr create --title x -F ${dirty} 2> workflow`))).toBe(true);
    });

    it('an =-joined flag does not consume the next token, so the real verb still wins', () => {
      // `--repo=o/r` is ONE token carrying its own value, so `pr` after it is the genuine
      // verb. Treating it as consuming disqualified `pr` and let a chained gh api or gh
      // workflow later in the line be picked instead, muting the -F reader. The workflow
      // row is a regression against main; the api row main never blocked either.
      expect(scanned(run(`gh --hostname=github.com pr create --title x -F ${dirty} ; gh workflow list`))).toBe(true);
      expect(scanned(run(`gh --repo=o/r pr create --title x -F ${dirty} && gh api repos/o/r`))).toBe(true);
      expect(scanned(run(`gh --repo=o/r pr create --title x -F ${dirty}`))).toBe(true);
      expect(guard.ghDispatched('gh --repo=o/r pr create -F f'.split(' '))?.noun).toBe('pr');
    });

    it('but a SPACE-separated flag still consumes its value, which is the earlier fix', () => {
      // The two rules must not collapse into one: `--title workflow` consumes `workflow`,
      // `--title=workflow` does not exist as a separate token at all.
      expect(guard.ghDispatched('gh pr create --title workflow -F f'.split(' '))?.noun).toBe('pr');
      expect(scanned(run(`gh pr create --title workflow -F ${dirty}`))).toBe(true);
      expect(run(`gh --repo=o/r pr create --title x -F ${clean} && gh api repos/o/r`).code).toBe(0);
    });

    it('a repo name before the verb still cannot hide the verb from the GATE', () => {
      // The reason ghSubcommands reads every pair. Narrowing the dispatch reader must not
      // narrow this: the gate still sees `pr create` behind `--repo gist`.
      expect(guard.isPublishing('gh --repo gist pr create --title x --body y')).toBe(true);
    });
  });

  it('AT_FILE_FLAG covers the @-expanding flags and excludes the raw ones', () => {
    // gh expands `@file` for --field/-F and NOT for --raw-field/-f. Pinned on the shared
    // constant, so the reader and this claim cannot drift apart.
    for (const tok of [' --field', ' -F', ' -iF', ' -Fbody', ' --field=k']) {
      expect(guard.AT_FILE_FLAG.test(tok)).toBe(true);
    }
    for (const tok of [' --raw-field', ' -f', ' -q', ' --input']) {
      expect(guard.AT_FILE_FLAG.test(tok)).toBe(false);
    }
  });
});
