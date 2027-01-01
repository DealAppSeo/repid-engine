#!/usr/bin/env node
/**
 * publication-guard.js — refuse to PUBLISH a secret or a production identifier.
 *
 * ════════════════════════════════════════════════════════════════════════════════
 * THE GAP THIS CLOSES, AND HOW IT WAS FOUND
 * ════════════════════════════════════════════════════════════════════════════════
 * Every secret control in this repo scans FILES:
 *   - `gitleaks` scans the commits in a push/PR range;
 *   - `resident-secrets` scans the checked-out tree (PR #320).
 * Nothing has ever scanned what an agent WRITES INTO A PULL REQUEST BODY.
 *
 * On 2026-08-04 that gap fired twice in one day. PR #320 published a detailed account
 * naming `service_role.txt`, the Supabase project ref, and a funded wallet address —
 * written under the belief the repo was private. PR #336 published live table row
 * counts and infrastructure names. **`DealAppSeo/repid-engine` is PUBLIC**
 * (`gh api repos/... --jq .visibility` → `public`), while `CLAUDE.md:9` says
 * "Private, proprietary — not for public distribution" and `INFRA_INVENTORY.md` lists
 * it as Private. Both were wrong, and every agent inherited the false premise.
 *
 * A file-only control cannot see any of that: the text never touches the repo. It goes
 * straight from an agent's context to a public URL.
 *
 * ════════════════════════════════════════════════════════════════════════════════
 * WHAT IT BLOCKS, AND WHAT IT HONESTLY CANNOT
 * ════════════════════════════════════════════════════════════════════════════════
 * BLOCKS, always, on any publishing command:
 *   - JWTs (`eyJ….eyJ…`) — the shape of every LEGACY Supabase key;
 *   - `sb_secret_…` — the shape of every CURRENT one (added 2027-01-01, see below);
 *   - 64-hex private keys;
 *   - vendor key prefixes (`sk-`, `gsk_`, `xai-`, `AIza`, …);
 *   - the production Supabase project ref and the word `service_role` beside it;
 *   - wallet addresses known to hold funds.
 *
 * NOTES without blocking: `sb_publishable_…`, which is public by design. The reasoning
 * for that split is at the ADVISORY list, not here, because it is a policy decision
 * rather than a pattern.
 *
 * ════════════════════════════════════════════════════════════════════════════════
 * ADDED 2027-01-01 — THE FORMATS SUPABASE ACTUALLY ISSUES NOW
 * ════════════════════════════════════════════════════════════════════════════════
 * The JWT pattern above was written when `eyJ….eyJ…` WAS "the shape of every Supabase
 * key". It no longer is. Supabase now issues `sb_secret_…` and `sb_publishable_…`, and
 * this list had no pattern for either — so the guard returned ALLOWED for an
 * `sb_secret_…` value, which is the exact string CLAUDE.md names as the one thing that
 * must never be committed. `src/config.ts` had already moved: its canonical DB secret is
 * `SUPABASE_SECRET_KEY`, a new-format key. The codebase moved and its publication guard
 * did not.
 *
 * Measured by driving this hook with one planted synthetic value per run: the legacy
 * JWT shape, an `sk-` key and the project ref each exited 2; `sb_secret_` and
 * `sb_publishable_` each exited 0.
 *
 * The same gap ran through the other two controls, because both are gitleaks and
 * gitleaks v8.28.0 ships no Supabase rule at all. Measured the same day: a bare
 * `sb_secret_…` in prose was seen by NOTHING, while the same scan caught a planted
 * control in the same directory. It was caught only where a key-ish identifier sat
 * beside it (`SUPABASE_SECRET_KEY=…`), via the entropy-gated `generic-api-key` rule —
 * that is, by accident of the variable name rather than by the key format. `.gitleaks.toml`
 * now carries an explicit rule, which covers the range scan and the resident-secrets
 * tree scan together.
 *
 * CANNOT reliably block: "internal metrics" as prose. A row count in a sentence is
 * indistinguishable from any other number, and a regex broad enough to catch it would
 * fire on every honest engineering claim and be switched off within a week — the same
 * fate as a hard-fail secret gate over 27 pre-existing findings.
 *
 * That limit is the reason for the SECOND behaviour: on a PUBLIC repo this prints the
 * visibility LOUDLY before every publish. An agent that knows the audience is the
 * internet writes a different PR body. A control that states the premise is worth more
 * than one that pretends to judge prose.
 *
 * ════════════════════════════════════════════════════════════════════════════════
 * FAIL-CLOSED, UNLIKE THE OTHER GUARDS HERE
 * ════════════════════════════════════════════════════════════════════════════════
 * The write-lease fence and the jest reaper fail OPEN, because their worst case is a
 * collision or a slow suite. This one's worst case is a published production key,
 * which cannot be withdrawn — a reader may already have it. So an unreadable content
 * file, or an error inside the scan, BLOCKS the publish and says why.
 *
 * ════════════════════════════════════════════════════════════════════════════════
 * ADDED 2027-01-01 — THE PROMISE ABOVE ONLY HELD FOR ONE FLAG
 * ════════════════════════════════════════════════════════════════════════════════
 * That paragraph used to name `--body-file`, and `--body-file` was the only file
 * `gatherText` read. `PUBLISHING` meanwhile also matches `gh release create`,
 * `gh gist create` and `gh api -X POST`, whose content arrives by another route. For
 * those the guard matched the command, scanned only the command TEXT, found nothing,
 * and exited 0.
 *
 * So the failure was not a gap with a hole-shaped edge. Where the promise says an
 * unscannable body is REFUSED, these returned a confident ALLOWED — and a reader of
 * this header would reasonably have believed release notes were covered. A control
 * that reports "clean" for something it never looked at is worse than one that
 * reports nothing, because it stops you looking.
 *
 * Measured by driving this hook with one synthetic `sb_secret_` value planted in a
 * file, positive controls first so the zeros mean something:
 *
 *     gh pr create --title x --body-file notes.md         2  BLOCKED  (control)
 *     gh pr create --title x --body "<value>"             2  BLOCKED  (control)
 *     gh issue create --title x --body-file notes.md      2  BLOCKED  (control)
 *     gh release create v1 --notes-file notes.md          0  allowed
 *     gh gist create notes.md                             0  allowed
 *     gh pr create --title x -F notes.md                  0  allowed
 *     gh release create v1 -F notes.md                    0  allowed
 *     gh api -X POST repos/o/r/issues --input notes.md     0  allowed
 *     gh api -X POST repos/o/r/issues -F body=@notes.md    0  allowed
 *
 * The last four were NOT named in the report that prompted this, and one of them
 * matters more than the rest: `-F` is the documented short form of `--body-file`
 * itself. The coverage this guard already claimed was therefore false before
 * `--notes-file` was ever considered — the same defect, on the flag in the promise.
 * All nine now exit 2, and the same nine routes with a CLEAN file all exit 0.
 *
 * `gatherText` carries the source list and the reasoning for each, including what is
 * still not scanned (piped stdin, the `gh gist new` alias).
 *
 * ── AND THE FIRST FIX MISFIRED, WHICH IS HALF THE LESSON ─────────────────────────
 * Reading those sources with a regex over the raw command made the guard refuse CLEAN
 * PROSE: a body that merely MENTIONED a flag (`--body "we now read -F nope.md too"`)
 * was parsed as carrying it, `nope.md` did not resolve, and it failed closed. Five such
 * commands exited 2, one of them on a mention in the `--title`.
 *
 * The old `--body-file` matcher had the same defect — measured: `--body "mentions
 * --body-file nope.md"` exited 2 before any of this — so it is the CLASS that is fixed
 * here, not a regression introduced by it. `-F` is what made it urgent: two characters
 * collide with ordinary prose far more often than eleven, and on this repo the most
 * likely subject of a PR body is this guard. A guard that refuses the PR documenting it
 * gets switched off, and then it protects nothing — the same argument `resolveCandidate`
 * was written under.
 *
 * So flags are read from TOKENS (`stripHeredocs` → `tokenize`) and matched as whole
 * tokens: quoted prose collapses into one token that never equals `-F`, while a real
 * flag always does. The whole command text is still scanned for secrets — only flag
 * PARSING skips heredoc bodies, and a test pins that distinction.
 *
 * ── "EVERY CONTENT SOURCE" IS STILL FALSE. 20 SHAPES, MEASURED 2027-01-01 ────────
 * Six review rounds on the PR that wrote the above found 1, 1, 2, 2, 1 and 8 NEW
 * fail-open shapes, and each fix here spawned the neighbouring spelling of the same
 * flag: closing `-F<path>` surfaced `-F=key=@file`; closing the bare `gh` token
 * surfaced `true&&gh`. The count did not converge. Measured against this hook, three
 * positive controls at 2, one synthetic key planted in a file:
 *
 *     --body-file - < file   /  gist - < file  /  --input - < file     0  allowed
 *     (echo hi)#<<'EOF' then a later --body-file                       0  allowed
 *     gh api WITHOUT a literal -X: default POST, --method POST,
 *         --method=POST, each with --input or -F key=@file            0  allowed
 *     cat <<E'OF' ... / cat <<EO"F" ... then a later --body-file       0  allowed
 *     gh pr create <<EOF --title t --body-file f   (opener line)       0  allowed
 *     gh api -X POST ... -iF body=@file   (clustered short flags)      0  allowed
 *     $'--body-file' <file>   (ANSI-C quoting)                         0  allowed
 *     --body-\<newline>file <file>   (continuation inside the flag)     0  allowed
 *     FLAG=--body-file; ... $FLAG <file>   /  ${FLAG}                  0  allowed
 *     --body "$(cat <file>)"  /  backtick  /  --notes  /  -F body=     0  allowed
 *
 * THE LAST TWO ROWS ARE A DIFFERENT CLASS, AND A LEXER DOES NOT FIX THEM. Every other
 * row is a SPELLING this parser fails to recognise, and a shell-aware lexer would read
 * it. `$FLAG` and `$(cat file)` are EXPANSIONS: their value does not exist until bash
 * runs, so NO scanner that declines to execute the command can see the content. The
 * reviewer's prescription — replace the parser with a shell-aware lexer — closes the
 * spellings and leaves these open; treating it as the whole answer would buy a
 * coverage claim that is false again. The available fix for expansion is the opposite
 * of parsing harder: FAIL CLOSED when a content-bearing argument still contains `$(`,
 * a backtick or `$NAME`, exactly as an unterminated quote already does. That changes
 * what this hook BLOCKS (it would refuse `--body "$(date)"`), so it is the operator's
 * call, not a cleanup. Three spellings the same review named DO block and were checked
 * rather than assumed: "--body-file", '--body-file' and \-\-body-file; so does a
 * variable holding the PATH (`--body-file $F`), which fails closed because `$F` names
 * no file — the net, not a read.
 *
 * TWO OF THIS TABLE'S ROWS WERE CLOSED BY THE BASE, NOT BY THIS BRANCH [2027-01-01].
 * `-F=key=@file` and operator-adjacent `gh` (`true&&gh`, `x;gh`) were listed here as
 * open while #1663 -- the other fix for the same report -- landed on main catching BOTH,
 * and catching them by FINDING the planted value, not by over-matching. So this branch
 * was briefly WORSE than its own base on two shapes, which is a regression whoever
 * resolves the overlap. Fixed here: the `=` of `-F=key=@path` is stripped BEFORE the
 * key=@path match rather than after, and command detection reads the text after the LAST
 * shell operator instead of stripping only leading punctuation. Measured on the same
 * 23-case matrix: main 20/23 with 1 false block, this branch before 21/23, now 23/23
 * with none. The lesson is about the BASELINE, not the bugs: a comparison against the
 * main you started from stops being a measurement the moment someone else's fix lands,
 * and "strictly better than main" was true when written and false an hour later.
 *
 * bash ground truth was checked for the two that look like judgement calls, not taken
 * from the reviewer: bash DOES treat `)#` as a comment (so no heredoc opens there, and
 * this guard's heredoc-stripper swallowing the rest is the divergence), and `<<E'OF'`
 * really is the delimiter `EOF`. Four further shapes a review asserted did NOT
 * reproduce — escaped-space-then-`#`, continuation-then-`#`, `<<\EOF`, and a clustered
 * `-pF` — and all four block because they SCAN THE FILE, the correct reason.
 *
 * So the honest statement of coverage, which replaces the one above:
 *   - The nine routes named further down are read, in both spellings. That is real,
 *     and
 *     it is strictly more than `--body-file` alone.
 *   - The guard does NOT model bash. Where its lexer and bash disagree, content can go
 *     unread and the guard still exits 0, and the list of such spellings is open.
 *   - `gh api` WITHOUT a literal `-X POST|PATCH|PUT` is not matched as publishing at
 *     all, so none of the source-reading below ever runs for it. gh defaults to POST
 *     whenever fields are present, so this is the COMMON spelling, not an exotic one.
 *     Fixing it changes what this hook BLOCKS, so it is the operator's call, not a
 *     cleanup. (Measured first-person: the `gh api ... --field body=@file` calls that
 *     opened the pull request for this very change were never scanned by this guard.)
 *
 * Do not write "every source" here again without a matrix beside it. The durable fix
 * for the SPELLINGS is a shell-aware lexer, and for the EXPANSIONS a fail-closed check;
 * both are rewrites and Sean's decision. Until then this header
 * states a DOCUMENTED GAP rather than a coverage claim, because a known gap leaves you
 * looking and a false claim does not.
 *
 * Register on Bash in .claude/settings.json.
 */

const { execFileSync } = require('node:child_process');
const { readFileSync, existsSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');

/** Commands that make text visible outside this machine. */
const PUBLISHING = [
  /\bgh\s+pr\s+(create|edit|comment)\b/,
  /\bgh\s+issue\s+(create|edit|comment)\b/,
  /\bgh\s+release\s+create\b/,
  /\bgh\s+gist\s+create\b/,
  /\bgh\s+api\b[^|]*\-X\s*(POST|PATCH|PUT)/i,
];

/**
 * High-signal only. Every pattern here has a real instance behind it; none is
 * speculative, because a guard that cries wolf gets disabled and then the real one
 * gets through.
 */
const FORBIDDEN = [
  { name: 'JWT (Supabase anon/service_role key shape)', re: /eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}/ },
  { name: '64-hex private key', re: /\b0x[0-9a-fA-F]{64}\b/ },
  { name: 'OpenAI-style secret key', re: /\bsk-[A-Za-z0-9]{20,}/ },
  { name: 'Groq secret key', re: /\bgsk_[A-Za-z0-9]{20,}/ },
  { name: 'xAI key', re: /\bxai-[A-Za-z0-9]{20,}/ },
  { name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{30,}/ },
  { name: 'Anthropic key', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/ },
  {
    // ADDED 2027-01-01. The entry above it matches Supabase's LEGACY key shape — a JWT.
    // Supabase no longer issues those, and nothing here matched the formats it does
    // issue, so the guard returned "allowed" for an `sb_secret_…` value: the exact
    // string CLAUDE.md names as the thing that must never be committed.
    //
    // The length floor is load-bearing, not decoration. This repo's own tests plant
    // short sentinels (`sb_secret_SHAPE_SENTINEL`, `sb_secret_do_not_leak_me`, 14
    // chars), and a PR body describing those tests must not be refused. A real key
    // carries ~40 characters, so 20 separates them with room either side. Prefix-
    // matched rather than pinned to an exact length, because an exact-match rule
    // fails OPEN for every length Supabase adds later (LESSONS rule 4).
    name: 'Supabase secret key (current sb_secret_ format)',
    re: /\bsb_secret_[A-Za-z0-9_-]{20,}/,
    note: 'the canonical server credential for this project — `src/config.ts` reads it as SUPABASE_SECRET_KEY',
  },
  {
    name: 'production Supabase project ref',
    re: /qnnpjhlxljtqyigedwkb/,
    note: 'the Trinity production project id — naming it in public tells a reader exactly which host to attack',
  },
  {
    name: 'funded Base Sepolia wallet address',
    re: /0xf6eE1768868c3266868edcA78bC41C50309cb22A/i,
    note: 'this address holds testnet funds and its key was exposed',
  },
];

/**
 * NOTED, NEVER BLOCKED — and that is a decision, not an oversight.
 *
 * `sb_publishable_…` is Supabase's current front-end key. It is PUBLIC BY DESIGN: it
 * ships inside browser bundles, `SPRINT_BOARD.md` says so in as many words, and
 * `src/kernel/receipt.ts` already redacts `sb_secret_` while deliberately leaving this
 * prefix alone. Hard-blocking a value whose entire purpose is to be published is the
 * cry-wolf failure this file's own header warns about: the guard gets switched off, and
 * after that the real key gets through. CLAUDE.md names only `sb_secret_…`.
 *
 * It is worth SAYING, for two reasons that a silent pass would throw away:
 *   1. A publishable key in a PR body usually means someone is pasting out of a real
 *      env file — where the secret key sits a line or two away. The note is a prompt to
 *      look at what else came along.
 *   2. It is still an access path: it is anon-level, so everything it can reach is
 *      whatever RLS permits, and RLS on this project is not uniformly tight.
 *
 * So this list is advisory: it prints and exits 0. If a future reader wants it to
 * block, that is a change of policy on a public-by-design value — argue it, don't
 * quietly promote the entry into FORBIDDEN.
 */
const ADVISORY = [
  {
    name: 'Supabase publishable key (sb_publishable_ format)',
    re: /\bsb_publishable_[A-Za-z0-9_-]{20,}/,
    note:
      'public by design, so not blocked — but check what else was pasted with it: ' +
      'the sb_secret_ key normally lives one line away in the same env file',
  },
];

/** A `0x…64` that is a tx hash or an EAS UID is not a key — but we cannot tell. */
const HEX64_HINT =
  'If this is a transaction hash or an EAS UID rather than a key, truncate it ' +
  '(first 10 chars) — a public body does not need the full value to be checkable.';

function isPublishing(cmd) {
  return PUBLISHING.some((re) => re.test(cmd));
}

/**
 * Resolve a path the shell understands but Node may not, returning null when nothing
 * exists.
 *
 * The Bash tool here is Git Bash (MSYS), so `/tmp/x.md` and `/c/Users/...` are ordinary
 * paths to the shell and meaningless to Node on Windows. The guard blocked its OWN PR
 * over `/tmp/pgbody.md` — correct behaviour (it genuinely could not read the file) and
 * a usability defect at the same time. A guard that misfires on the most ordinary path
 * in the repo gets switched off, and then it protects nothing.
 *
 * Mapping is tried in order and never guesses: if no candidate exists on disk we
 * return null and the caller still fails closed.
 */
function resolveCandidate(raw) {
  const candidates = [raw];
  if (raw.startsWith('/tmp/')) candidates.push(join(tmpdir(), raw.slice(5)));
  // MSYS drive form: /c/Users/... -> C:/Users/...
  const drive = raw.match(/^\/([a-zA-Z])\/(.*)$/);
  if (drive) candidates.push(`${drive[1].toUpperCase()}:/${drive[2]}`);
  return candidates.find((c) => existsSync(c)) ?? null;
}

/**
 * Remove heredoc BODIES before the command is parsed for flags.
 *
 * This exists because of a measured misfire, not in anticipation of one. Flags were
 * first matched with a regex over the raw command, so a PR body that merely MENTIONED
 * a flag — `--body "we now read -F nope.md too"`, or the same sentence inside a
 * heredoc — was read as if it carried that flag, the named path did not resolve, and
 * the guard failed closed on clean prose. Measured: five such commands all exited 2,
 * including one where the mention was in the `--title`. That is self-defeating on this
 * repo in particular, where the obvious thing to write a PR body ABOUT is this guard.
 *
 * Only flag EXTRACTION skips the body. `gatherText` keeps the whole command text in the
 * scanned parts, so a key inside a heredoc is still caught — and a test pins that.
 *
 * ── AND THE FIRST VERSION OF THIS FUNCTION FAILED OPEN ───────────────────────────
 * It scanned the raw command, so ANY `<<` opened a heredoc in its eyes — including one
 * inside a quoted `--title`. Everything after was dropped from flag parsing, so a real
 * `--body-file` went UNREAD and its key published unscanned. Measured: four shapes
 * exited 0 where the control exited 2, among them the entirely ordinary title
 * `docs: explain <<'BODY' usage`.
 *
 * This was written into the header as an accepted "known limit" — *"the shape is rare
 * and stated here rather than implied"*. Both halves were wrong. It is not rare, it is a
 * PR title; and stating a limit is not the same as measuring it. It also failed in the
 * one direction this guard must never fail in, which the note did not weigh at all.
 * Rule 5: a limit asserted without a probe has measured nothing. Probing it is what
 * found this, after the review had already started.
 *
 * So the scan is quote-aware: `<<` opens a heredoc only outside quotes. A quoted `<<`
 * is ordinary text and the flags around it are still parsed.
 */
function stripHeredocs(cmd) {
  const OPENER = /^<<-?[ \t]*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/;
  let out = '';
  let quote = null;
  let i = 0;
  while (i < cmd.length) {
    const ch = cmd[i];
    // A backslash escapes the next character OUTSIDE quotes and inside DOUBLE quotes.
    // Inside SINGLE quotes bash does no escape processing at all, so this must not apply
    // there. Without this the scanner read an escaped quote as a closing one.
    if (quote !== "'" && ch === '\\' && i + 1 < cmd.length) {
      out += ch + cmd[i + 1];
      i += 2;
      continue;
    }
    if (quote) {
      // Inside quotes nothing opens a heredoc — see the fail-open note above.
      if (ch === quote) quote = null;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    // An unquoted `#` that STARTS a word begins a comment; bash ignores the rest of the
    // line, so neither a quote nor a flag in it is one. Comments have to be handled in
    // this same pass: a comment can hold an unbalanced quote, so quotes cannot be
    // tracked without skipping comments, nor comments found without tracking quotes.
    if (ch === '#' && (i === 0 || /[\s;&|(]/.test(cmd[i - 1]))) {
      const nl = cmd.indexOf('\n', i);
      out += ' ';
      if (nl === -1) break;
      i = nl + 1;
      continue;
    }
    const m = ch === '<' ? OPENER.exec(cmd.slice(i)) : null;
    if (!m) {
      out += ch;
      i += 1;
      continue;
    }
    const nl = cmd.indexOf('\n', i + m[0].length);
    if (nl === -1) {
      out += ' ';
      break; // opener with no body: nothing after it to parse
    }
    const rest = cmd.slice(nl + 1);
    const end = new RegExp(`^[ \\t]*${m[2]}[ \\t]*$`, 'm').exec(rest);
    out += ' ';
    i = end ? nl + 1 + end.index + end[0].length : cmd.length;
  }
  return out;
}

/**
 * Split a command into tokens, respecting quotes and backslash escapes, so that
 * `-d "a description"` is two tokens and not three.
 *
 * ── THIS COMMENT USED TO LICENSE A FAIL-OPEN, AND DID [2027-01-01] ───────────────
 * It read: *"Deliberately not a shell: it does not expand variables, globs or escapes,
 * because the only question here is which tokens are paths."* The reasoning is sound for
 * variables and globs and WRONG for escapes, because escapes decide where a quoted
 * argument ENDS. Treating `\"` as a closing quote put this scanner's quote state out of
 * step with bash, so in `--title "say \"hi" --body-file f` the flag was swallowed into an
 * unterminated token and `f` published unscanned — verified against bash, which yields
 * argv `--title | say "hi | --body-file | f`. A REGRESSION: main's raw regex matched the
 * flag whatever the quote state, so tokenizing bought immunity to prose mentions and
 * paid for it here. Raised as MEDIUM by Strix on review 2.
 *
 * The lesson is the sentence shape, not the bug: "deliberately not X, because Y" states
 * a limit without stating its DIRECTION. An omission that fails closed is a design
 * choice; one that fails open is a defect wearing a rationale. Variables and globs still
 * are not expanded — that omission over-blocks at worst.
 *
 * Escapes follow bash: a backslash escapes the next character outside quotes and inside
 * DOUBLE quotes, and is literal inside single quotes.
 *
 * Returns `open`, the quote the scan ended inside, so the caller can fail closed rather
 * than report on flags it never saw.
 *
 * `q` records that part of the token came from inside quotes. It is what separates a
 * shell operator from a word that merely starts with one.
 *
 * Quoting is why flags are matched as EXACT TOKENS rather than by substring: a mention
 * inside prose arrives as one long token (`fix -F handling`), which is never equal to
 * `-F`, while a real flag always is.
 */
function tokenize(text) {
  const out = [];
  let cur = '';
  let quote = null;
  let quoted = false;
  let escaped = false;
  for (const ch of text) {
    if (escaped) {
      cur += ch; // the backslash itself is not part of the value, as in bash
      escaped = false;
      continue;
    }
    if (quote !== "'" && ch === '\\') {
      escaped = true; // single quotes take no escapes; everywhere else one does
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      quoted = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (quoted || cur) out.push({ v: cur, q: quoted });
      cur = '';
      quoted = false;
      continue;
    }
    cur += ch;
  }
  if (quoted || cur) out.push({ v: cur, q: quoted });
  // `open` is the quote character the scan ended inside, if any. A caller must treat it
  // as "I could not parse this", which belongs on the same side as "I could not read
  // this" — see gatherText.
  return { toks: out, open: quote };
}

/** `|`, `&&`, `;`, `>out` — where this command ends and another begins. */
function isOperator(t) {
  return !t.q && /^[|;&<>]/.test(t.v);
}

/** `gh gist create` flags that consume the token after them; the rest are booleans. */
const GIST_VALUE_FLAGS = new Set(['-d', '--desc', '-f', '--filename']);

/**
 * The filenames `gh gist create` would publish. Its usage is
 * `gh gist create [<filename>... | <pattern>... | -]`, so a bare positional IS declared
 * to be a file by gh's own interface — which is what makes failing closed on an
 * unreadable one correct here rather than merely cautious. A pattern gh expands itself
 * cannot be enumerated from here, so it is refused for the same reason as an unreadable
 * file: we cannot scan it.
 *
 * ── WHY FAIL-CLOSED HERE, WHEN THE OBVIOUS READING SAYS FAIL-OPEN ────────────────
 * The case for fail-OPEN is real and was worth answering: a path WE cannot read, `gh`
 * probably cannot read either, so it publishes nothing and refusing it is pure
 * false-positive cost. That argument collapses on the very fact `resolveCandidate`
 * exists for — `gh` and Node resolve MSYS forms DIFFERENTLY, so `gh` can read
 * `/c/Users/...` when Node cannot. Our failure to resolve is therefore not evidence that
 * the publish will fail; it is exactly the case where text reaches a public URL unscanned.
 *
 * What actually pushed toward fail-open was weaker: with a regex you cannot tell a path
 * from a flag's VALUE (`--desc "ship it"`), so failing closed means refusing over an
 * ordinary word. That is a limit of the PARSE, not a property of the risk — and parsing
 * tokens, with the value-taking flags named, removes it. So the trade-off this looks
 * like does not have to be made: the flags' fail-CLOSED direction holds here too, and
 * `gh gist create -d "my description" f.md` still passes. A test pins both halves.
 *
 * Each run stops at a shell operator, so `gh gist create f.md | tee log` does not treat
 * `tee` and `log` as files nobody can read.
 *
 * ── AND "THE FIRST ONE" WAS A FAIL-OPEN [2027-01-01] ─────────────────────────────
 * This took the FIRST `gh gist create` and stopped at the next operator, so the second
 * gist of `gh gist create a.md && gh gist create b.md` was never scanned; and it required
 * a bare `gh` token, which `(gh ...` is not. Both published a file unread. Strix raised
 * both while ruling them out as non-security; they were still fail-opens, so they are
 * fixed here. EVERY occurrence is scanned now, and shell punctuation around a token is
 * stripped before matching — a rule over a position, not one case.
 *
 * Still not covered, deliberately and out loud: a gist nested inside another shell
 * (`bash -c "gh gist create f.md"`) arrives as ONE quoted token, and finding it would
 * mean parsing a shell inside a shell. The command matcher does not see it either.
 */
function gistPositionals(toks) {
  // `(gh`, `{gh`, `;gh` are all the command; a filename keeps its own punctuation, but a
  // trailing `)` closing a subshell does not belong to it. Mis-stripping only makes a
  // path unreadable, which fails CLOSED, so the safe end is unchanged either way.
  const shellTrim = (t) =>
    t.q ? t.v : t.v.replace(/^[(){};&|`$]+/, '').replace(/[)`]+$/, '');
  // A token IS this command when, with shell punctuation and any directory prefix
  // removed, it reads `gh`. One rule, not a case per spelling: `(gh`, `$(gh`, a
  // backticked `gh`, `/usr/bin/gh` and `./gh` are all gh, and an escaped `\gh` already
  // arrives as `gh` from tokenize. A case list is precisely what fails open on the next
  // spelling — found, again, by a review naming the spellings one at a time.
  // The directory prefix is stripped for the COMMAND only; a positional keeps its path.
  // A token IS this command when the text after the LAST shell operator, with any
  // directory prefix removed, reads `gh`. `shellTrim` strips only LEADING
  // punctuation, so the operator INSIDE `true&&gh` and `x;gh` survived it and the
  // gist went unscanned -- main caught both while this branch did not [2027-01-01].
  // Deliberately NOT folded into `shellTrim`: that also trims candidate PATHS, and
  // cutting a filename at an `&` would fail closed as a FALSE BLOCK. The widened
  // rule belongs only where it can add scanning, never where it can remove a path.
  const isGh = (t) =>
    (t.q ? t.v : t.v.replace(/^.*[;&|(){}`]/, '')).replace(/^.*\//, '') === 'gh';
  const out = [];
  for (let k = 0; k + 2 < toks.length; k++) {
    if (!isGh(toks[k])) continue;
    if (toks[k + 1].v !== 'gist' || toks[k + 2].v !== 'create') continue;
    for (let i = k + 3; i < toks.length; i++) {
      const t = toks[i];
      if (isOperator(t)) break;
      if (t.v === '-') continue; // stdin
      if (t.v.startsWith('--') && t.v.includes('=')) continue; // --desc=x carries its value
      if (GIST_VALUE_FLAGS.has(t.v)) {
        i += 1; // its value is prose, not a path
        continue;
      }
      if (t.v.startsWith('-')) continue; // boolean flag
      out.push(shellTrim(t));
    }
  }
  return out;
}

/**
 * Everything this command would publish: the command text itself (heredocs and
 * `--body "…"` both live here) plus every file it draws content from.
 *
 * ── WHICH SOURCES, AND WHY MORE THAN ONE ──────────────────────────────────────────
 * This read `--body-file` and nothing else, while `PUBLISHING` also matches
 * `gh release create`, `gh gist create` and `gh api -X POST`. For those the guard
 * matched the command, scanned only the command text, found nothing, and exited 0 —
 * a confident ALLOWED, not a refusal, from a guard whose header promises fail-CLOSED.
 *
 * `--body-file` is matched by a RULE rather than by name (`--*-file`), because a
 * hand-maintained flag list fails silently and in the safe-looking direction: the next
 * `--something-file` is simply never read, nothing goes red, and the gap is invisible.
 * Same lesson as the jest `roots` list and the sibling-repo table in CLAUDE.md.
 *
 *   1. `--<word>-file <path>`  — `--body-file`, `--notes-file`, and any future one.
 *   2. `--input <path>`        — the `gh api` request body.
 *   3. `-F <path>`             — the documented short form of BOTH `--body-file` and
 *                                `--notes-file`. This was unread too, so the coverage
 *                                this guard already claimed was false before
 *                                `--notes-file` was ever considered.
 *   4. `-F key=@<path>`        — in `gh api` the same letter means `--field`, where `@`
 *                                reads from disk. The `=` is what tells the two apart;
 *                                reading a field assignment as a path would fail closed
 *                                on every ordinary `gh api -F body=text`.
 *   5. `gh gist create` positionals — see `gistPositionals`.
 *
 * 3 and 4 are read in BOTH spellings gh accepts, spaced and attached, and a `-F` value
 * holding `=` is resolved against the filesystem rather than guessed at. 5 recognises
 * `gh` however it is written. Each of those was a separate fail-open, each found by a
 * review naming cases one at a time, and each fixed as a RULE rather than by adding the
 * named case — the case list is what fails open on the next spelling.
 *
 * Each of 3 and 4 is read in BOTH spellings gh accepts: spaced (`-F path`) and attached
 * (`-Fpath`, `-Fkey=@path`). Reading only the spaced one published a file unread while
 * this list already claimed `-F` — measured 2027-01-01, exit 0 against a planted key with
 * the spaced controls at 2. A spelling the tool accepts and the guard does not is rule
 * 2's half-wired mechanism, and it is the SECOND time this list was too generous, which
 * is the argument for probing a claim rather than writing it more carefully.
 *
 * ── WHAT IS STILL NOT SCANNED, STATED RATHER THAN IMPLIED ─────────────────────────
 * `-` means stdin, and stdin is captured only when it is a HEREDOC in the same command
 * string. Content arriving by pipe (`cat body.md | gh gist create -`) is NOT scanned:
 * the producing command could be anything. The original `--body-file -` comment said
 * "already in the heredoc, captured above", which is true of a heredoc and not of a pipe.
 *
 * `gh gist new` is an alias for `gh gist create` that `PUBLISHING` does not match, so
 * its positionals never reach here. That is a gap in WHICH COMMANDS are judged, not in
 * which sources are read, and it is left for a change that can measure that axis.
 */
function gatherText(cmd) {
  const parts = [cmd];
  const notes = [];

  /**
   * Read one named source ONLY if it resolves to a readable file, saying nothing when it
   * does not. `-F` means `--body-file` on pr/issue/release and `--field` on `gh api`,
   * and this parser cannot see the subcommand, so a value holding `=` is either a path
   * or a field assignment. Guessing fails one way or the other: guess "field" and a real
   * path publishes unread; guess "path" and every ordinary `gh api -F body=text` is
   * refused. Asking the filesystem settles it at neither cost. The residue — a path with
   * `=` that this process cannot resolve, such as an MSYS form — is read as a field, and
   * is the one case knowingly left open here.
   */
  const takeIfFile = (raw, label) => {
    const found = resolveCandidate(raw);
    if (!found) return;
    try {
      parts.push(readFileSync(found, 'utf8'));
    } catch (e) {
      notes.push(`${label} ${raw} unreadable: ${e.message}`); // it IS a file, so this blocks
    }
  };

  /** Read one named source, or FAIL CLOSED: we cannot scan what we cannot read. */
  const take = (raw, label) => {
    if (raw === '-') return; // stdin: see the header note on heredocs vs pipes
    const found = resolveCandidate(raw);
    if (!found) {
      notes.push(`${label} ${raw} could not be read`);
      return;
    }
    try {
      parts.push(readFileSync(found, 'utf8'));
    } catch (e) {
      notes.push(`${label} ${raw} unreadable: ${e.message}`);
    }
  };

  const { toks, open } = tokenize(stripHeredocs(cmd));
  // FAIL CLOSED on a quote state this scanner could not resolve. Each specific
  // divergence from bash found so far (a `<<` inside quotes, an escaped quote, an
  // apostrophe in a comment) was a fail-OPEN discovered one at a time; this catches the
  // NEXT one without knowing what it is, because every such divergence ends the same
  // way — mid-quote, with the remaining flags swallowed. bash refuses an unterminated
  // quote outright, so no command that would really publish is lost here.
  if (open) {
    notes.push('command ends inside an unterminated quote, so later flags could not be parsed');
  }

  for (let i = 0; i < toks.length; i++) {
    const eq = toks[i].v.indexOf('=');
    const name = eq === -1 ? toks[i].v : toks[i].v.slice(0, eq);
    const inline = eq === -1 ? null : toks[i].v.slice(eq + 1);
    /** `--flag=value` carries its value; otherwise it is the next token. */
    const value = () => (inline !== null ? inline : toks[i + 1]?.v);
    const consume = () => {
      if (inline === null) i += 1;
    };

    // 1 + 2: any long `--*-file` flag, and the gh api request body.
    if (/^--(?:[a-z][a-z-]*-file|input)$/.test(name)) {
      const v = value();
      if (v !== undefined) {
        take(v, name);
        consume();
      }
      continue;
    }

    // 3b: the same short flags with their value ATTACHED. gh's flag parser accepts
    // `-Fnotes.md` exactly as `-F notes.md`, and `-Fbody=@notes.md` exactly as the spaced
    // form — so reading only the spaced spelling published a file unread while the header
    // claimed `-F` was covered. Found by probing Strix's ruled-out list, 2027-01-01.
    const attached = /^-([Ff])(.+)$/.exec(toks[i].v);
    if (attached) {
      // The `=` of `-F=key=@path` must go BEFORE the key=@path match, not after:
      // `[^=]+` cannot cross it, so the attachment was missed and the path fell
      // through to the field branch and was dropped. [2027-01-01]
      const rest = attached[2].replace(/^=/, '');
      const at = rest.match(/^[^=]+=@(.+)$/);
      if (at) {
        take(at[1], `-${attached[1]} @file`); // gh api: -Fkey=@path
      } else if (attached[1] === 'F') {
        const v = rest; // the leading `=` is already gone, so `-F=path` works too
        if (v.includes('=')) takeIfFile(v, '-F');
        else take(v, '-F');
      }
      continue;
    }

    // 3 + 4: the `-F` family, where one letter means two different things.
    if (name === '-F' || name === '-f' || name === '--field' || name === '--raw-field') {
      const v = value();
      if (v === undefined) continue;
      const at = v.match(/^[^=]+=@(.+)$/);
      if (at) {
        take(at[1], `${name} @file`); // gh api: --field key=@path
        consume();
      } else if (name === '-F') {
        // pr/issue/release: the short form of --body-file / --notes-file.
        const val = v.replace(/^=/, '');
        if (val.includes('=')) takeIfFile(val, '-F');
        else take(val, '-F');
        consume();
      }
      continue;
    }
  }

  // 5: gist positionals.
  for (const p of gistPositionals(toks)) take(p, 'gist file');

  return { text: parts.join('\n'), unreadable: notes };
}

function scan(text) {
  return FORBIDDEN.filter((f) => f.re.test(text));
}

/** Values worth naming that do not justify refusing the publish. See ADVISORY. */
function scanAdvisory(text) {
  return ADVISORY.filter((f) => f.re.test(text));
}

/** Repo visibility, cached in .git so this costs one network call per clone. */
function visibility() {
  try {
    const cached = execFileSync('git', ['config', '--get', 'hyperdag.repoVisibility'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (cached) return cached;
  } catch {
    /* not cached yet */
  }
  try {
    const v = execFileSync('gh', ['repo', 'view', '--json', 'visibility', '--jq', '.visibility'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 10_000,
    })
      .trim()
      .toLowerCase();
    if (v) {
      try {
        execFileSync('git', ['config', 'hyperdag.repoVisibility', v], { stdio: 'ignore' });
      } catch {
        /* cache is best-effort */
      }
      return v;
    }
  } catch {
    /* offline or gh unavailable */
  }
  return 'unknown';
}

function main() {
  let raw = '';
  try {
    raw = readFileSync(0, 'utf8');
  } catch {
    process.exit(0); // no stdin: nothing to judge
  }
  if (!raw.trim()) process.exit(0);

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    process.exit(0);
  }

  const cmd = payload?.tool_input?.command;
  if (typeof cmd !== 'string' || !isPublishing(cmd)) process.exit(0);

  const { text, unreadable } = gatherText(cmd);
  const hits = scan(text);
  const advisories = scanAdvisory(text);
  const vis = visibility();

  if (unreadable.length > 0) {
    process.stderr.write(
      `BLOCKED by publication guard: cannot scan what this would publish — ` +
        `${unreadable.join('; ')}. This guard fails CLOSED because a published key ` +
        `cannot be withdrawn. Write the body to a readable file and retry.\n`,
    );
    process.exit(2);
  }

  // Printed whether or not a block follows: when both fire, the advisory is the more
  // useful line, because it says where to look for the value that DID get refused.
  for (const a of advisories) {
    process.stderr.write(`NOTE — ${a.name} in this body: ${a.note}\n`);
  }

  if (hits.length > 0) {
    process.stderr.write(
      `BLOCKED by publication guard: this would publish ${hits.length} forbidden ` +
        `value(s) to a repo whose visibility is ${vis.toUpperCase()}.\n`,
    );
    for (const h of hits) {
      process.stderr.write(`  - ${h.name}${h.note ? ` — ${h.note}` : ''}\n`);
    }
    if (hits.some((h) => h.name.includes('64-hex'))) {
      process.stderr.write(`  ${HEX64_HINT}\n`);
    }
    process.stderr.write(
      `Remove the value. Describe the FINDING without the credential: ` +
        `"a production key was committed" is actionable; the key itself is an incident.\n`,
    );
    process.exit(2);
  }

  if (vis === 'public') {
    // Not a block — a premise correction. PR #320 was written in good faith by an
    // agent that believed the repo was private, because CLAUDE.md said so.
    process.stderr.write(
      `NOTE — this repository is PUBLIC. Anything in this body is world-readable and ` +
        `permanent. Live row counts, table names, service names and infrastructure ` +
        `identifiers are not secrets by shape, so this guard cannot catch them; that ` +
        `judgement is yours. State findings, not inventories.\n`,
    );
  }
  process.exit(0);
}

module.exports = {
  isPublishing,
  scan,
  scanAdvisory,
  gatherText,
  visibility,
  FORBIDDEN,
  ADVISORY,
  PUBLISHING,
};

/**
 * Only run when invoked as a hook. Without this guard, `require`ing the module to test
 * it EXECUTES it — it reads stdin and calls `process.exit`, which kills the test
 * runner. Exactly the mistake the jest reaper made with its export shape one file over:
 * the module CONTRACT is as load-bearing as the logic inside it.
 */
if (require.main === module) {
  try {
    main();
  } catch (e) {
    // Even the catch-all fails closed on a publishing command: see the header.
    process.stderr.write(
      `BLOCKED by publication guard: the guard itself failed (${e && e.message}). ` +
        `Refusing to publish unscanned text.\n`,
    );
    process.exit(2);
  }
}
