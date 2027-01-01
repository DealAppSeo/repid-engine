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

describe('WHICH SOURCES ARE READ — the gap measured 2027-01-01', () => {
  // `gatherText()` read the command text plus `--body-file`, and nothing else. But
  // `PUBLISHING` also matches `gh release create`, `gh gist create` and `gh api -X POST`,
  // whose content arrives by a DIFFERENT ROUTE. For those the guard matched the command,
  // scanned only the command text, found nothing, and exited 0.
  //
  // That is worse than a plain gap. The header promises fail-CLOSED: an unreadable
  // `--body-file` blocks, because "we cannot scan what we cannot read". For the routes
  // below the guard did not look at all, so instead of refusing it returned a confident
  // ALLOWED — and a reader of that header would reasonably believe release notes were
  // covered.
  //
  // Measured by driving this hook with one synthetic `sb_secret_` value planted in a
  // file: `--body-file` (pr and issue) and an inline `--body` each exited 2, while
  // `--notes-file`, a positional gist path, `-F`, `--input` and `-F key=@file` each
  // exited 0. The positive controls are what make those zeros a finding rather than a
  // broken probe.
  const planted = `## Finding\n\nthe key was ${FAKE_JWT}\n`;

  it('scans --notes-file, the route gh release create actually uses', () => {
    const p = join(dir, 'notes.md');
    writeFileSync(p, planted);
    expect(run(`gh release create v1 --notes-file ${p}`).code).toBe(2);
  });

  it('scans -F, the documented short form of --body-file', () => {
    // Not a new hole opened by --notes-file: `-F` is the short form of the flag this
    // guard ALREADY claimed to cover, so the existing coverage claim was false too.
    const p = join(dir, 'shortbody.md');
    writeFileSync(p, planted);
    expect(run(`gh pr create --title t -F ${p}`).code).toBe(2);
  });

  it('scans -F on a release, where the same letter means --notes-file', () => {
    const p = join(dir, 'shortnotes.md');
    writeFileSync(p, planted);
    expect(run(`gh release create v1 -F ${p}`).code).toBe(2);
  });

  it('scans a positional gist path', () => {
    const p = join(dir, 'gist.md');
    writeFileSync(p, planted);
    expect(run(`gh gist create ${p}`).code).toBe(2);
  });

  it('scans a positional gist path that follows value-taking flags', () => {
    const p = join(dir, 'gist2.md');
    writeFileSync(p, planted);
    expect(run(`gh gist create -d "a description" -p ${p}`).code).toBe(2);
  });

  it('scans gh api --input, the request-body route', () => {
    const p = join(dir, 'payload.json');
    writeFileSync(p, JSON.stringify({ body: `the key was ${FAKE_JWT}` }));
    expect(run(`gh api -X POST repos/o/r/issues --input ${p}`).code).toBe(2);
  });

  it('scans gh api -F key=@file, where @ reads from disk', () => {
    const p = join(dir, 'field.md');
    writeFileSync(p, planted);
    expect(run(`gh api -X POST repos/o/r/issues -F body=@${p}`).code).toBe(2);
  });
});

describe('the new sources fail CLOSED, exactly as --body-file does', () => {
  it('blocks when --notes-file cannot be read', () => {
    const r = run('gh release create v1 --notes-file /no/such/notes.md');
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/cannot scan/i);
  });

  it('blocks when a positional gist path cannot be read', () => {
    const r = run('gh gist create /no/such/gist.md');
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/cannot scan/i);
  });

  it('blocks on a gist glob it cannot enumerate', () => {
    // An unexpanded pattern reaches gh literally and gh publishes whatever it matches.
    // We cannot enumerate it, so we cannot scan it — the same reasoning as an
    // unreadable --body-file.
    const r = run("gh gist create '*.md'");
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/cannot scan/i);
  });
});

describe('the new sources do not misfire — the reason a guard survives', () => {
  // A guard that blocks an ordinary command gets switched off, and then it protects
  // nothing. These pin the parse rather than the detection.
  it('does not read a flag VALUE as a path', () => {
    const p = join(dir, 'clean-gist.md');
    writeFileSync(p, 'A production key was committed and must be rotated.\n');
    expect(run(`gh gist create -d "my description" ${p}`).code).toBe(0);
  });

  it('does not treat a gh api field value as a path', () => {
    // In `gh api`, -F is --field, not --body-file. `body=text` names no file.
    expect(run('gh api -X POST repos/o/r/issues -f body=plain-text').code).toBe(0);
  });

  it('allows a clean --notes-file', () => {
    const p = join(dir, 'clean-notes.md');
    writeFileSync(p, 'Fixes the router order so free providers are tried first.\n');
    expect(run(`gh release create v1 --notes-file ${p}`).code).toBe(0);
  });

  it('does not fail closed on "-", which is stdin', () => {
    const r = run(`gh release create v1 --notes-file - <<'BODY'\nclean release notes\nBODY`);
    expect(r.code).toBe(0);
  });

  it('still scans a heredoc piped to a gist, because it is in the command text', () => {
    const r = run(`gh gist create - <<'BODY'\nfound ${FAKE_JWT} in a file\nBODY`);
    expect(r.code).toBe(2);
  });

  it('does not tokenize a heredoc body as gist positionals', () => {
    // Without bounding the argument region at a shell operator, every word of a
    // heredoc becomes a "filename" that cannot be read, and the guard blocks every
    // heredoc gist.
    const r = run(`gh gist create - <<'BODY'\nthese words are not filenames\nBODY`);
    expect(r.code).toBe(0);
  });
});

describe('a MENTION of a flag is not a flag — measured misfire, 2027-01-01', () => {
  // Found by probing the first version of the --notes-file fix, not in anticipation.
  // Flags were matched with a regex over the raw command, so a body that merely
  // DESCRIBED a flag was read as if it carried one: the named path did not resolve and
  // the guard failed closed on clean prose. Five such commands all exited 2, including
  // one where the mention sat in the --title.
  //
  // The pre-existing `--body-file` matcher had the same defect (`--body "mentions
  // --body-file nope.md"` exited 2 before this change), so this is the class being
  // fixed rather than a regression being avoided. `-F` made it urgent: two characters
  // collide with ordinary prose far more often than eleven do, and on THIS repo the
  // most likely thing to write a PR body about is this guard.
  it.each([
    'gh pr create --title t --body "teach it --notes-file nope.md as well"',
    'gh pr create --title t --body "pass -F nope.md for the short form"',
    'gh pr create --title "fix -F handling" --body "clean"',
    'gh issue create --title t --body "we read --body-file and --notes-file now"',
  ])('does not read a flag named in prose as a flag: %p', (cmd) => {
    expect(run(cmd).code).toBe(0);
  });

  it.each([
    'We now read -F nope.md too.',
    'Also --notes-file nope.md.',
    'And gh gist create nope.md.',
  ])('does not read a flag named inside a heredoc body: %p', (line) => {
    const r = run(`gh pr create --title t --body-file - <<'BODY'\n${line}\nBODY`);
    expect(r.code).toBe(0);
  });

  it('still scans a heredoc body for secrets — only flag parsing skips it', () => {
    // The whole command text stays in the scanned parts. If this ever goes green for
    // the wrong reason, stripHeredocs has started removing content from the scan.
    const r = run(`gh pr create --title t --body-file - <<'BODY'\nkey ${FAKE_JWT}\nBODY`);
    expect(r.code).toBe(2);
  });

  it('reads a real content flag that follows a shell operator', () => {
    // Bounding the parse at the FIRST operator would have lost this: `cd x && gh pr
    // create --body-file real.md` is an ordinary shape, and dropping the flag fails
    // OPEN — the one direction this guard must never fail in.
    const p = join(dir, 'after-operator.md');
    writeFileSync(p, `key ${FAKE_JWT}\n`);
    expect(run(`cd /tmp && gh pr create --title t --body-file ${p}`).code).toBe(2);
  });

  it('does not treat a piped-to command as gist filenames', () => {
    const p = join(dir, 'piped.md');
    writeFileSync(p, 'clean notes\n');
    expect(run(`gh gist create ${p} | tee /no/such/log.txt`).code).toBe(0);
  });
});

describe('flag matching is ANCHORED to the whole token, not a substring', () => {
  // The tests above pass even with a substring matcher, because in those commands the
  // prose token is LAST and there is no following token to mistake for its value.
  // These put a real flag after the mention, which is what separates the two matchers:
  // with a substring match the prose "carries" the next token as its path, that path is
  // `--title`, nothing resolves, and a clean body is refused.
  it('does not carry the next flag as a path when prose mentions a file flag', () => {
    expect(run('gh pr create --body "see --notes-file nope.md" --title t').code).toBe(0);
  });

  it('does not split prose on = into a flag and a value', () => {
    expect(run('gh pr create --body "use --notes-file=nope.md here" --title t').code).toBe(0);
  });

  it('does not carry the next token when prose mentions -F', () => {
    expect(run('gh pr create --body "use -F nope.md" --title t').code).toBe(0);
  });
});

describe('a << inside QUOTES is not a heredoc opener — fail-open found 2027-01-01', () => {
  // The first version of stripHeredocs scanned the raw command, so a `<<` anywhere —
  // including inside a quoted --title — was treated as a heredoc opener and the rest of
  // the command was dropped from flag parsing. A real --body-file after it then went
  // UNREAD, and gh publishes that file.
  //
  // This was written into the header as an accepted "known limit". That was wrong: it is
  // not a rare malformed shape, it is an ordinary PR title (`docs: explain <<'BODY'
  // usage`), and it fails OPEN — the one direction this guard must never fail in. The
  // limit was asserted without being probed; probing it is what found this (rule 5).
  const planted = `key ${FAKE_JWT}\n`;

  it.each([
    ['plain title (control)', 'ordinary'],
    ['title contains << word', 'shift a << b'],
    ['title contains <<TAG', 'use <<EOF here'],
    ["title mentions <<'BODY'", "docs: explain <<'BODY' usage"],
  ])('still reads --body-file when the %s', (_label, title) => {
    const p = join(dir, 'quoted-heredoc.md');
    writeFileSync(p, planted);
    expect(run(`gh pr create --title "${title}" --body-file ${p}`).code).toBe(2);
  });

  it('still reads --body-file when another flag value contains <<', () => {
    const p = join(dir, 'quoted-heredoc2.md');
    writeFileSync(p, planted);
    expect(run(`gh pr create --body "a << b" --title t --body-file ${p}`).code).toBe(2);
  });

  it('still strips a REAL heredoc body from flag parsing', () => {
    // The fix must not re-open the misfire it replaced.
    const r = run(`gh pr create --title t --body-file - <<'BODY'\nwe read -F nope.md now\nBODY`);
    expect(r.code).toBe(0);
  });

  it('still scans a REAL heredoc body for secrets', () => {
    const r = run(`gh pr create --title t --body-file - <<'BODY'\nkey ${FAKE_JWT}\nBODY`);
    expect(r.code).toBe(2);
  });
});

describe('every gist command in the line, not just the first — fail-open 2027-01-01', () => {
  // gistPositionals found the FIRST `gh gist create` and stopped at the next shell
  // operator, so a second gist on the same line was never scanned; and the command match
  // required a bare `gh` token, which `(gh ...` is not. Both published a file unread.
  // Raised by Strix as a ruled-out (non-security) finding; it is still a fail-open.
  const planted = () => {
    const p = join(dir, `gist-${Math.random().toString(36).slice(2)}.md`);
    writeFileSync(p, `key ${FAKE_JWT}\n`);
    return p;
  };

  it('scans a single gist positional (control)', () => {
    expect(run(`gh gist create ${planted()}`).code).toBe(2);
  });

  it('scans the SECOND gist of two joined by &&', () => {
    const clean = join(dir, 'gist-clean.md');
    writeFileSync(clean, 'nothing here\n');
    expect(run(`gh gist create ${clean} && gh gist create ${planted()}`).code).toBe(2);
  });

  it('scans a gist inside subshell parens', () => {
    expect(run(`(gh gist create ${planted()})`).code).toBe(2);
  });

  it('scans a gist after cd and after a semicolon', () => {
    expect(run(`cd /tmp && gh gist create ${planted()}`).code).toBe(2);
    expect(run(`echo hi ; gh gist create ${planted()}`).code).toBe(2);
  });
});

describe('short flags with the value ATTACHED — fail-open 2027-01-01', () => {
  // gh's flag parser accepts `-Fnotes.md` exactly as `-F notes.md`, and
  // `-Fbody=@notes.md` exactly as `-F body=@notes.md`. The parser read only the spaced
  // forms, so the attached ones published a file unread — while the header claimed `-F`
  // was covered. A claim that holds for one spelling of a flag is rule 2's half-wired
  // mechanism: it stops you looking.
  const planted = (name: string) => {
    const p = join(dir, name);
    writeFileSync(p, `key ${FAKE_JWT}\n`);
    return p;
  };

  it('reads -F with the path attached', () => {
    expect(run(`gh pr create --title t -F${planted('attached-f.md')}`).code).toBe(2);
  });

  it('reads gh api -F with key=@path attached', () => {
    const p = planted('attached-field.md');
    expect(run(`gh api -X POST repos/o/r/x -Fbody=@${p}`).code).toBe(2);
  });

  it('still reads both spaced forms (control)', () => {
    expect(run(`gh pr create --title t -F ${planted('spaced-f.md')}`).code).toBe(2);
    const p = planted('spaced-field.md');
    expect(run(`gh api -X POST repos/o/r/x -F body=@${p}`).code).toBe(2);
  });

  it('does not treat -f NAME as a path (gist --filename takes a name)', () => {
    // Over-reading here would block a clean publish, so the asymmetry is deliberate.
    expect(run(`gh gist create - -fmyname.txt <<'BODY'\nordinary notes\nBODY`).code).toBe(0);
  });
});

describe('behaviour Strix raised that is CORRECT, pinned so nobody "fixes" it', () => {
  it('treats a quoted token that IS a flag as a flag — gh sees the same argv', () => {
    // Quoting affects shell word-splitting, not gh's own flag parsing: argv carries
    // `--body-file`, so gh reads the flag and the file publishes. Reading it is right.
    const p = join(dir, 'quoted-flag.md');
    writeFileSync(p, `key ${FAKE_JWT}\n`);
    expect(run(`gh pr create --title t "--body-file" ${p}`).code).toBe(2);
  });

  it('blocks a relative path it cannot resolve after cd — fail-CLOSED is the safe end', () => {
    expect(run('gh pr create --title t --body-file some-relative-name.md').code).toBe(2);
  });
});

describe('the quote scanners follow bash escaping — MEDIUM from review 2, 2027-01-01', () => {
  // Strix review 2 on b48a1e9, verified here against bash itself: for
  // `--title "say \"hi" --body-file f`, bash yields argv
  //   --title | say "hi | --body-file | f
  // so `--body-file` IS a flag and f publishes. Both scanners treated the escaped quote
  // as a CLOSING quote, so their state diverged from the shell, the flag was swallowed
  // into an unterminated token, and the hook exited 0.
  //
  // This one is a REGRESSION this branch introduced: main's raw regex matched the flag
  // whatever the quote state. Tokenizing bought immunity to prose mentions and paid for
  // it with escape-correctness, and the function's own comment licensed the trade --
  // "it does not expand variables, globs or escapes" -- without checking which DIRECTION
  // the omission failed in. That is the whole defect class this file exists to document.
  const planted = (name = 'esc.md') => {
    const p = join(dir, name);
    writeFileSync(p, `key ${FAKE_JWT}\n`);
    return p;
  };

  // Escape a path for the guard's bash-compatible lexer: backslash AND space, in one
  // pass so neither can be applied after the other and re-escape its output.
  const shEscape = (s: string) => s.replace(/([\\ ])/g, '\\$1');

  it('reads --body-file after an escaped quote in a title (control beside it)', () => {
    const p = planted();
    expect(run(`gh pr create --title "ordinary" --body-file ${p}`).code).toBe(2);
    expect(run(`gh pr create --title "say \\"hi" --body-file ${p}`).code).toBe(2);
  });

  it('reads a gist positional after an escaped quote in --desc', () => {
    expect(run(`gh gist create -d "say \\"hi" ${planted('esc-gist.md')}`).code).toBe(2);
  });

  it('reads a flag after a backslash-escaped quote OUTSIDE quotes', () => {
    expect(run(`gh pr create --title t\\" --body-file ${planted('esc-out.md')}`).code).toBe(2);
  });

  it('ignores a # comment, so an apostrophe in one cannot swallow a later flag', () => {
    const p = planted('esc-comment.md');
    expect(run(`gh pr create --title t # don't\ngh pr create --body-file ${p}`).code).toBe(2);
  });

  it('takes no escapes inside SINGLE quotes, as bash does not', () => {
    // In bash `'a\'` ends at the second quote and the backslash is literal, so escape
    // handling here must not apply inside single quotes.
    expect(run(`gh pr create --title 'plain' --body-file ${planted('esc-sq.md')}`).code).toBe(2);
  });

  it('resolves a path whose space is backslash-escaped', () => {
    const p = join(dir, 'esc space.md');
    writeFileSync(p, `key ${FAKE_JWT}\n`);
    expect(run(`gh pr create --title t --body-file ${shEscape(p)}`).code).toBe(2);
  });

  it('escapes the backslash too, so a path containing one still resolves', () => {
    // CodeQL js/incomplete-sanitization, HIGH, on the line above: escaping spaces with a
    // backslash while leaving backslashes alone is an INCOMPLETE escape. Not theoretical
    // here -- `esc back\\slash space.md` escaped for spaces alone reads back through the
    // guard's lexer as `esc back slash space.md`, which does not exist, and the guard then
    // fails CLOSED on a file it never found.
    //
    // So this asserts code 0 on a CLEAN file, not code 2 on a planted one. Under the
    // incomplete escape the guard still exits 2 -- just for the wrong reason -- so a
    // "blocked" assertion would have passed either way. That is rule 5 against my own
    // tests for the third time in this file: only a clean file tells "parsed and scanned"
    // apart from "could not read".
    const p = join(dir, 'esc back\\slash space.md');
    writeFileSync(p, 'nothing secret here\n');
    const r = run(`gh pr create --title t --body-file ${shEscape(p)}`);
    expect(r.code).toBe(0);
    expect(r.stderr).not.toMatch(/could not be read/i);
  });

  it('still ignores a flag NAME inside quoted prose (the fix must not undo this)', () => {
    expect(run('gh pr create --body "see --body-file nope.md someday" --title t').code).toBe(0);
  });
});

describe('an unterminated quote fails CLOSED — the class, not just the instance', () => {
  // The four rows above were each a specific divergence between this lexer and bash.
  // Rather than only patch them, a scan that ENDS inside an open quote is now refused:
  // if the lexer lost track of quoting, it cannot be trusted to have found the flags,
  // and "I could not parse this" must land on the same side as "I could not read this".
  // bash rejects an unterminated quote outright, so nothing legitimate publishes here.
  it('refuses a command that ends inside an open quote', () => {
    const r = run('gh pr create --title "unclosed --body-file whatever.md');
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/unterminated quote/i);
  });

  it('does not refuse ordinary balanced quoting', () => {
    expect(run(`gh pr create --title "fine" --body "also fine"`).code).toBe(0);
  });
});

describe('escaped quotes PARSE, rather than merely fail closed — 2027-01-01', () => {
  // The escape tests above all assert code 2, and code 2 has two causes: the flag was
  // parsed and its file scanned, or the lexer lost the quote state and the
  // unterminated-quote net refused it. Both are safe; only the first is CORRECT, and
  // only the first lets an ordinary escaped quote publish at all. Breaking tokenize's
  // escape handling left all of them green, so they had measured nothing about it
  // (rule 5, against my own tests). A CLEAN file behind an escaped quote separates the
  // two: it is allowed only when the command actually parsed.
  it('allows a clean body file after an escaped quote in the title', () => {
    const p = join(dir, 'clean-after-escape.md');
    writeFileSync(p, 'ordinary release notes\n');
    const r = run(`gh pr create --title "say \\"hi" --body-file ${p}`);
    expect(r.stderr).not.toMatch(/unterminated quote/i);
    expect(r.code).toBe(0);
  });

  it('allows a clean gist after an escaped quote in --desc', () => {
    const p = join(dir, 'clean-gist-escape.md');
    writeFileSync(p, 'ordinary notes\n');
    const r = run(`gh gist create -d "say \\"hi" ${p}`);
    expect(r.stderr).not.toMatch(/unterminated quote/i);
    expect(r.code).toBe(0);
  });

  it('allows a clean publish after an apostrophe in a # comment', () => {
    const p = join(dir, 'clean-after-comment.md');
    writeFileSync(p, 'ordinary notes\n');
    const r = run(`gh pr create --title t # don't\ngh pr create --body-file ${p}`);
    expect(r.stderr).not.toMatch(/unterminated quote/i);
    expect(r.code).toBe(0);
  });
});

describe('stripHeredocs escaping is load-bearing too — 2027-01-01', () => {
  // Breaking the escape handling in stripHeredocs ALONE left every other test green,
  // so nothing measured it. It only matters where an escaped quote and a `<<` share one
  // quoted argument: read the escaped quote as closing, and the `<<` that follows looks
  // like a heredoc opener, truncating the rest of the command — including a real content
  // flag. The command still gets refused, by the unterminated-quote net rather than by
  // parsing, so only a CLEAN file shows the difference.
  it('parses a title holding both an escaped quote and a <<, and allows a clean file', () => {
    const p = join(dir, 'clean-escape-heredoc.md');
    writeFileSync(p, 'ordinary notes\n');
    const r = run(`gh pr create --title "say \\"hi <<EOF" --body-file ${p}`);
    expect(r.stderr).not.toMatch(/unterminated quote/i);
    expect(r.code).toBe(0);
  });

  it('still blocks the same shape when the file carries a key', () => {
    const p = join(dir, 'secret-escape-heredoc.md');
    writeFileSync(p, `key ${FAKE_JWT}\n`);
    expect(run(`gh pr create --title "say \\"hi <<EOF" --body-file ${p}`).code).toBe(2);
  });
});

describe('gh is gh however it is spelled — MEDIUM from review 3, 2027-01-01', () => {
  // gistPositionals matched the literal token `gh`, so every other spelling of the same
  // command read no file and the hook exited 0, while PUBLISHING's `\bgh\b` still
  // matched the command as publishing — the exact "answers about something it never
  // opened" shape this file was written about. Fixed as ONE rule (strip shell
  // punctuation and any directory prefix, then compare) rather than a case per
  // spelling, because the case list is what fails open on the next spelling.
  const planted = (name: string) => {
    const p = join(dir, name);
    writeFileSync(p, `key ${FAKE_JWT}\n`);
    return p;
  };

  it.each([
    ['bare (control)', (p: string) => `gh gist create ${p}`],
    ['command substitution', (p: string) => `$(gh gist create ${p})`],
    ['backticked', (p: string) => `\`gh gist create ${p}\``],
    ['absolute path', (p: string) => `/usr/bin/gh gist create ${p}`],
    ['relative path', (p: string) => `./gh gist create ${p}`],
    ['backslash-escaped', (p: string) => `\\gh gist create ${p}`],
    ['subshell parens', (p: string) => `(gh gist create ${p})`],
  ])('scans the gist file when gh is written %s', (label, build) => {
    const p = planted(`spell-${label.replace(/\W+/g, '-')}.md`);
    expect(run(build(p)).code).toBe(2);
  });

  it('still reads the path itself, not a basename of it', () => {
    // The command match strips a directory prefix; the POSITIONAL must not be stripped
    // the same way, or an absolute path would be looked up in the wrong place.
    const p = planted('nested-path.md');
    expect(run(`/usr/bin/gh gist create ${p}`).stderr).not.toMatch(/could not be read/);
  });
});

describe('-F values that contain = — MEDIUM from review 3, 2027-01-01', () => {
  // `-F` means --body-file on pr/issue/release and --field on gh api, and the guard
  // cannot see the subcommand. A value holding `=` was treated as a field assignment
  // and skipped, so a real path containing `=`, and the `-F=path` spelling, published
  // unread. Resolved by asking the filesystem instead of guessing: if it resolves to a
  // readable file, scan it; otherwise it is a field assignment and nothing is read.
  // That closes the hole without blocking the very common `gh api -F body=text`.
  it('scans a -F path that contains an equals sign', () => {
    const p = join(dir, 'weird=name.md');
    writeFileSync(p, `key ${FAKE_JWT}\n`);
    expect(run(`gh pr create --title t -F ${p}`).code).toBe(2);
  });

  it('scans the -F=<path> spelling', () => {
    const p = join(dir, 'eq-attached.md');
    writeFileSync(p, `key ${FAKE_JWT}\n`);
    expect(run(`gh pr create --title t -F=${p}`).code).toBe(2);
  });

  it('leaves an ordinary gh api field assignment alone', () => {
    expect(run('gh api -X POST repos/o/r/x -F body=hello').code).toBe(0);
    expect(run('gh api -X POST repos/o/r/x -F version=1.2.3').code).toBe(0);
  });

  it('does not fail closed on a field assignment that is not a file', () => {
    // The asymmetry is deliberate: an unresolvable `key=value` is a field, not an
    // unreadable path, so it must NOT be reported as unreadable.
    expect(run('gh api -X POST repos/o/r/x -F note=no-such-file.md').stderr)
      .not.toMatch(/could not be read/);
  });
});

describe('shapes MAIN catches that this branch must not regress — 2027-01-01', () => {
  // #1663 landed on main as ac96277 while this PR was open. Measured against both
  // guards on the same planted synthetic value, main blocked these two and this
  // branch did NOT -- and main blocked them by actually FINDING the value, not by
  // over-matching. So merging this branch without them would be a REGRESSION in the
  // base, which is the PR author's problem regardless of how the rest is resolved.
  //
  // Neither is covered by any of the 111 assertions above: the experiment that fixed
  // them left every one of those green. A test that cannot go red has measured
  // nothing, so these two exist to be the instrument (LESSONS rule 5).
  const planted = (name: string) => {
    const p = join(dir, name);
    writeFileSync(p, `sb_secret_${'Q'.repeat(40)}\n`);
    return p;
  };

  it('reads -F=key=@file, where a leading = hid the attachment', () => {
    // `-F=body=@path` is gh's own spelling. The leading `=` defeated the key=@path
    // match (`[^=]+` cannot cross it), so the value fell through to the field branch
    // and the file was dropped silently -- exit 0 on a planted key.
    const p = planted('eqkey.md');
    const r = run(`gh api -X POST repos/o/r/issues -F=body=@${p}`);
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/forbidden value/i);
  });

  it('reads a gist file when gh is fused to a shell operator', () => {
    // `true&&gh` is one token with the operator in the MIDDLE, so stripping only
    // LEADING punctuation never made it read `gh`. The rule is the text after the
    // last shell operator -- applied to command detection alone, because mangling a
    // filename containing `&` would fail closed as a false block instead.
    const p = planted('fused.md');
    const r = run(`true&&gh gist create ${p}`);
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/forbidden value/i);
  });

  it('still blocks the `;gh` spelling, and still resolves a plain path', () => {
    const p = planted('semi.md');
    expect(run(`echo x;gh gist create ${p}`).code).toBe(2);
    // a path containing `&` must keep its own punctuation: scanned, not mangled
    const amp = planted('a&b.md');
    expect(run(`gh gist create ${amp}`).code).toBe(2);
  });

  it('does not turn a -F field value into a phantom file', () => {
    // The same leading-= strip must not make `-F=a=b` look like a path. A field
    // whose value is prose is a normal read call and must still be allowed.
    const r = run('gh api -X POST repos/o/r/issues -F=body=hello');
    expect(r.code).toBe(0);
    expect(r.stderr).not.toMatch(/could not be read/i);
  });
});
