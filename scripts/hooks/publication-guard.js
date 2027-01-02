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
 * ════════════════════════════════════════════════════════════════════════════════
 * ADDED 2027-01-01 — THE CONTENT SOURCES IT READS, WHICH WERE NOT THE ONES IT MATCHED
 * ════════════════════════════════════════════════════════════════════════════════
 * Two separate questions live in this file, and until now only one was kept current:
 * WHICH COMMANDS publish (`PUBLISHING_SUBCOMMANDS`, a regex list named `PUBLISHING`
 * until 2027-01-01) and WHERE THEIR TEXT COMES FROM (`gatherText`). There turned out to
 * be a THIRD, recorded at the end of this header: whether the gate recognises the
 * command at all. That one is upstream of both.
 * The matcher named `gh release create` and `gh gist create` from the first commit.
 * `gatherText` read one flag, `--body-file`. So for those two the guard matched the
 * command, scanned the command TEXT, found nothing and exited 0 — while the notes file
 * or the gist file went out unread.
 *
 * That is worse than an uncovered command, and the reason is the promise made below:
 * this guard FAILS CLOSED on a body file it cannot read. For `--notes-file` it did not
 * look at all, so it did not refuse — it returned a confident ALLOWED. Silent, and in
 * the safe-looking direction: a reader of the fail-closed section would reasonably
 * believe release notes were covered.
 *
 * Measured by driving this hook with one planted synthetic value per run:
 *   `gh pr create --body-file`        → 2   (the positive control: reading works)
 *   `gh issue create --body-file`     → 2
 *   `gh release create --notes-file`  → 0   ← the gap
 *   `gh gist create <path>`           → 0   ← the gap
 * Now 2 for all four. Found while adding the Supabase key formats above; Strix raised
 * the same question on that PR (#1662) and was right to scope it out, since that change
 * altered which PATTERNS are recognised, not which SOURCES are read. Two gaps of the
 * same silent shape, one level apart: the pattern list had gone stale against the
 * vendor, the source list against this file's own command matcher.
 *
 * The flags and the gist path are handled DIFFERENTLY on purpose; the asymmetry is
 * argued at `gatherText`, not here, because it is a cry-wolf judgement rather than a
 * pattern. Nine ordinary clean publishing commands were measured for false blocks,
 * including flag values that look like paths (`--filename hi.js`, `--desc 'prose'`):
 * zero.
 *
 * `gh api` was the third source, found by measuring the limit this section first
 * claimed rather than asserting it. The matcher covers `gh api … -X POST`, and the
 * REST way to post a long body is `-F body=@file` or `--input file`; with the inline
 * value on the same command as the control, inline exited 2 and both file forms exited
 * 0. Now read as well. Three sources, one defect: the guard knew which commands
 * publish and did not know where their text came from.
 *
 * THE SOURCES READ, as of this date: `--body-file` and `--notes-file` and their shared
 * short alias `-F`, the positional paths of `gh gist create` AND `gh release create`,
 * any `gh api` field carrying gh's `=@` file marker in any spelling, and
 * `gh api --input`. A heredoc or here-string needs no reading: its text is part of the
 * command, which is scanned anyway.
 *
 * `gh release create` joined that list last, and how it was missed is the reusable part.
 * The gist branch was written for exactly this defect — a path named positionally, with
 * no flag to key on — and its sibling, two lines away in the same command list, was
 * not given one. Release ASSETS were uploaded unopened while the release's NOTES were
 * read, so the command looked covered. That is the hand-maintained-list failure this
 * repo keeps paying for, one level in: adding the instance instead of the rule. The
 * subcommands are now a table and the reader is one loop, so a third positional source
 * is a row rather than a third copy. Ask of any source list: what ELSE has this shape?
 *
 * AND THEN THE TABLE GOT ITS OWN LESSON WRONG, one round later [MEASURED 2027-01-01].
 * Both rows inherited the release `path#Label` split, so `gh gist create notes#1.md` —
 * an ordinary filename, no contrivance — made the reader look for `notes`, find nothing
 * and SKIP. A secret published unread by the very branch added to read it. The table was
 * still the right move; the error was assuming two rows that share a SHAPE share their
 * SYNTAX, which a table makes cheap to write and invisible to read. Each row now carries
 * its own `splitLabel`. The rule beats the instance AND still has to be the right rule.
 *
 * STDIN (`-`) is REFUSED rather than read, because a hook cannot reach it. What is
 * neither read nor refused is content the command does not name at all — a wrapper
 * script, an env var, a file another process opens. That is the boundary of a hook
 * given one command string, not a gap to be closed here.
 *
 * Most of the sources above were added only after review, and the pattern in how they
 * were missed is worth more than the list: `-F` is gh's own documented alias for the
 * very flag this guard was built around, and four `=@` spellings were missed by a regex
 * whose comment claimed to cover them — the last two being `body="@f"` and `body='@f'`,
 * which are the SAME command as the long-matched `"body=@f"` with the quote moved one
 * character. All were "obviously" handled. None was, and only running every spelling
 * showed it. Enumerate from the TOOL'S OWN `--help`, not from the spellings that came
 * to mind, and treat ordinary shell quoting as a spelling rather than an evasion.
 *
 * The stdin refusal then had to be tightened the same day, for the same reason one level
 * down: its first version asked only whether `<<` appeared anywhere, which a quoted
 * title satisfied. The test a guard applies must be evidence OF the thing, not of a
 * character that usually accompanies it.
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
 * ADDED 2027-01-01 — THE COMMANDS IT NEVER RECOGNISED AS PUBLISHING AT ALL
 * ════════════════════════════════════════════════════════════════════════════════
 * The two sections above fixed which PATTERNS are recognised and which SOURCES are
 * read. Both assume the hook got as far as looking. This one is the gate in front of
 * them, and it was the widest of the three: when it says no, the hook exits 0 having
 * scanned nothing — no pattern, no source, no note, no trace that a publish went by.
 *
 * THIRTY-SIX ordinary spellings were allowed through [MEASURED 2027-01-01, each against
 * positive controls that stayed blocked on both sides of the change], in FOUR rounds:
 * sixteen found first; twelve more found by probing that fix; five more from a
 * reviewer's finding on the merged result, where shell quoting inside an attached method
 * value (--method="POST") left the value unmatched; and three more found by probing
 * alongside the next review, where an attached FIELD flag (-Fbody=@file) named a
 * parameter the gate did not recognise. All four rounds are recorded below, and all
 * thirty-six have tests.
 *
 * TWO OF THE FOUR ROUNDS CAME FROM PROBING A FIX RATHER THAN THE CODE IT REPLACED, and
 * the last two were found by running a reviewer's stated line of enquiry here instead of
 * waiting for its verdict. That is the cheapest habit in this file's history: the
 * reviewer says which surface it is probing, and probing the same surface immediately
 * costs one script and finds what a verdict would have reported hours later, or not at
 * all -- round two's worst item was never reported by anyone.
 *
 * The number is what was measured, NOT a ceiling. This file has a recorded habit of
 * reporting a smaller surface than the one that is there — four corrections running now,
 * and the fourth arrived after the sentence here claimed the counts were "pinned by
 * tests". THEY ARE NOT, and the claim is removed rather than left to be believed: what
 * the tests pin is the four KNOWN LIMITS, in both directions. A count is a dated
 * measurement, so re-probe rather than trust it — every probe is reproducible from what
 * this header records. Claiming a pin that does not exist is this file's own defect one
 * level up, written by the person fixing it:
 *
 *   4  method spellings   `--method POST`, `--method=POST`, `-X=POST`, `-iX POST`
 *   6  a flag before the subcommand, across pr / issue / release / gist
 *   6  subcommands never named: `pr review`, `release edit`, `release upload`,
 *      `gist edit`
 *
 * Not one needs an adversary, an unusual shell or a contrived path. `--method` is the
 * long form gh documents for `-X`; `-R owner/repo` is how gh's own help says to target
 * another repository; `gh pr review --body-file` is how you post a review.
 *
 * THREE THINGS WORTH KEEPING, beyond the rows.
 *
 * 1. The old matcher answered two questions in one regex — which subcommand publishes,
 *    and how the command is SPELT — and only the first was ever revisited. That is the
 *    same fault as the source list two sections up, at one more remove. The fix is not
 *    sixteen more regexes: `ghSubcommands` walks the tokens and asks what the command
 *    IS, once, and `PUBLISHING_SUBCOMMANDS` says which of those publish. The gate and
 *    the positional reader now call the same function, so they can no longer disagree
 *    about what command they are looking at — the disagreement that left release ASSETS
 *    unopened while release NOTES were read.
 *
 * 2. `-iX POST` is the THIRD clustering hole here, after `-dF notes.md`. Matching a
 *    trailing `X` in a cluster is a rule; listing `-iX` would have been an instance.
 *    Three occurrences of one shape is not bad luck, it is a missing rule.
 *
 * 3. The first reading of the `-R` row called it invalid usage, because
 *    `gh -R owner/repo pr list` failed. It failed with an HTTP 403 from this session's
 *    own GitHub policy — the same 403 it returns WITHOUT the flag. `gh -Q x/y pr create`
 *    answers "unknown shorthand flag" and `gh -R x/y pr create` prints the help, which
 *    is what settled it. A negative control only controls if the path you are reading
 *    actually passes through the mechanism you are testing.
 *
 * What this does NOT do is widen what counts as publishing beyond gh: the gate is still
 * anchored to a token whose BASENAME is gh, so `npm run release create` is not a publish.
 * Nine clean publishing commands were re-measured for false blocks: zero, unchanged.
 *
 * ── SECOND ROUND, same day: TWELVE MORE, and they were in the FIX ───────────────
 *
 * The paragraphs above were written, measured and pushed. Then a reviewer's progress
 * line said it was "probing publication-guard.js for publishing commands that bypass the
 * entry gate" — so the same probe was run here rather than waiting for the verdict, and
 * it found twelve more [MEASURED 2027-01-01]. Three classes:
 *
 *   3  `gh api` with PARAMETERS and NO method flag — gh then defaults to POST, which
 *      its own help states and its own worked example uses. The new api arm keyed on the
 *      method FLAG, so it missed the commonest write shape there is. This one is not a
 *      leftover from the regexes: it is the same mistake, committed again, inside the
 *      fix for it. See API_PARAM_FLAGS.
 *   2  gh named by path — `/usr/bin/gh`, `./gh`. `indexOf('gh')` wanted a bare token.
 *   7  subcommands carrying a body, comment or description: `pr merge` (which takes a
 *      FILE and writes into permanent history), `pr close`, `issue close`, `repo edit`,
 *      `project item-create`, `workflow run` (its `-F` respects `@file`, and inputs show
 *      on the run).
 *
 * THREE THINGS THIS SECOND ROUND TAUGHT, none of them about gh.
 *
 * a. A STRUCTURAL fix is not a FINISHED fix. Replacing five regexes with a table was
 *    right and is what made these twelve one-line additions rather than twelve more
 *    regexes — but "I fixed the structure" is not "I fixed the instances", and writing
 *    the better structure is the moment you are least inclined to go looking again.
 *
 * b. The table grows on EVIDENCE, not on family resemblance. Every row above was checked
 *    against gh's own help for a body/notes/comment/description flag. `gh gist rename`
 *    and `gh release delete` were checked the same way, carry no body, and are therefore
 *    deliberately absent; `tests/publication-guard.test.ts` asserts those absences so
 *    they read as decisions rather than oversights. `gh secret set` is absent on purpose
 *    too: it sends a value to GitHub ENCRYPTED, the opposite of publishing it, and
 *    blocking it would teach the operator to bypass the hook.
 *
 * c. THE FIRST PROBE OF THIS MIS-LABELLED ITS OWN ROWS. Four commands came back
 *    "ALLOWED — reaches publish unscanned" because the probe fed them CLEAN text: with
 *    nothing secret in the command there is nothing to block, so exit 0 was correct and
 *    the rows were the probe's fault. Re-run with the value actually present, all four
 *    blocked. A crude label on a probe is how a green run starts meaning nothing — and
 *    it cuts the other way too, inventing findings that are not there.
 *
 * The api arm now reads: an explicit writing method publishes; an explicit GET or HEAD
 * does not, whatever parameters follow; and with NO method named, any parameter does,
 * because that is what gh sends. Confirmed with `GH_DEBUG=api`, which prints the request
 * line before it is sent, so nothing had to be written to find out.
 *
 * ════════════════════════════════════════════════════════════════════════════════
 * FAIL-CLOSED ON A SOURCE IT RECOGNISES — WHICH IS NOT THE SAME AS FAIL-CLOSED
 * ════════════════════════════════════════════════════════════════════════════════
 * The write-lease fence and the jest reaper fail OPEN, because their worst case is a
 * collision or a slow suite. This one's worst case is a published production key,
 * which cannot be withdrawn — a reader may already have it. So a source named in the
 * list above that this hook cannot READ, or an error inside the scan, BLOCKS the
 * publish and says why.
 *
 * SCOPE OF THAT PROMISE, narrowed deliberately on 2027-01-01 after six review rounds:
 * it holds for a content source the hook RECOGNISES. It does not hold for a command
 * whose content source the hook fails to recognise in the first place, and the
 * difference is not a to-do — see KNOWN LIMITS below.
 *
 * ════════════════════════════════════════════════════════════════════════════════
 * WHAT THIS CONTROL PROMISES: IT STOPS ACCIDENTS, NOT ADVERSARIES
 * ════════════════════════════════════════════════════════════════════════════════
 * In one sentence, so it survives being skimmed: this guard stops accidents, not
 * adversaries.
 *
 * Decided 2027-01-01 by the repository owner, after the limits below were measured
 * rather than argued. State it here because a control whose claim is not written down
 * gets read as the strongest claim a reader can imagine, and is then trusted for work
 * it cannot do. The heading above is a banner and a banner is a label; the sentence is
 * the claim, and `tests/publication-guard.test.ts` asserts the sentence is present.
 *
 * THIS GUARD STOPS: a secret going out because nobody looked. An agent pasting a key
 * into a PR body, a notes file with an env dump in it, a gist of the wrong file, an
 * API body read from a path. Those are the shapes that have actually leaked here, and
 * every one of them is now measured and blocked.
 *
 * THIS GUARD DOES NOT STOP: someone who is trying to get a secret past it. It reads a
 * single command STRING with regexes. A shell is a language, a regex is not a parser
 * for it, and anyone willing to spell a command unusually can put content somewhere
 * the hook does not look. Four such spellings are named below; the list is not claimed
 * to be complete, and that incompleteness is the point.
 *
 * WHY NOT CLOSE THEM: two reasons, in order of weight.
 *   1. The defender's cost is unbounded and the attacker's is one character. Six
 *      rounds of review each closed the named spellings and each was followed by
 *      another; round five defeated the fix written in round four. A control that
 *      must win every round to be worth anything is not a control, it is a liability
 *      dressed as one.
 *   2. Refusing everything it cannot fully account for means refusing ordinary
 *      commands — and a guard that cries wolf gets switched off, after which the real
 *      key goes through. That is not hypothetical here: this file's own history is a
 *      hard-fail secret gate disabled over 27 pre-existing findings.
 *
 * WHAT TO RELY ON INSTEAD, for the adversarial case: the controls that read bytes
 * rather than command text — `gitleaks` over the push range, `resident-secrets` over
 * the tree, and a rotated key. A hook in the agent's own process is the wrong place
 * to stand against an adversary who controls that process's input.
 *
 * ════════════════════════════════════════════════════════════════════════════════
 * KNOWN LIMITS — measured, reproducible, and deliberately left open
 * ════════════════════════════════════════════════════════════════════════════════
 * Each was driven against this hook with one synthetic value, with a control command
 * that the hook does block on the same run. `tests/publication-guard.test.ts` pins
 * every one, so if a limit ever closes the test goes RED and this section is what
 * needs correcting. That is the whole reason they are pinned: the failure this file
 * keeps repeating is a description that outlives the thing it describes.
 *
 * 1. STDIN CONTENT THE SHELL PRODUCES. An unquoted heredoc or here-string undergoes
 *    expansion BEFORE `gh` runs, so `<<EOF ... $(cat secret) ... EOF` reaches the
 *    command with the value absent from the text this hook is given. Unclosable by
 *    reading, at any effort: the bytes do not exist when the hook runs. Closing it
 *    would mean refusing every expandable heredoc, which is most of them.
 *
 * 2. QUOTE-BLANKING DESYNC. The heredoc test blanks quoted runs with
 *    `/'[^']*'|"[^"]*"/`, which is not shell quoting: two backslash-escaped `\"`
 *    outside quotes pair as a run and blank a real `|` or `<` between them, while an
 *    arithmetic shift `$((1<<2))` supplies the `<<` the test looks for. Measured:
 *    `gh pr create --title a\" --body-file - < secret --body "z" --label $((1<<2))`
 *    exits 0. A second regex over the first regex's output loses the same argument.
 *
 *    SCOPED 2027-01-02, after a reviewer reported three more spellings and each was
 *    measured: a backslash escape (-X P\\OST), ANSI-C quoting (--method=$'POST'), and
 *    adjacent quoted runs the tokenizer splits ("--method"="POST"). All three reach
 *    gh as a plain POST, and all three exit 0 here. They are THIS limit, not a fifth
 *    one: methodValue strips quote CHARACTERS, which is not shell unquoting, and the
 *    tokenizer splits words, which is not shell word-splitting. Closing them means
 *    implementing the shell's grammar inside a hook the shell has already run.
 *    Left open on the stated claim: nobody writes -X P\\OST by ACCIDENT. The ordinary
 *    spellings of those same flags — attached, clustered, quoted whole — are all
 *    closed, and that is the line this control draws.
 *
 * 3. CHAINED `gh api`, NARROWED 2027-01-02 — and the narrowing is why this pin exists.
 *    The `-F` disambiguation used to be decided over every candidate pair in the whole
 *    command, so an unquoted `gh api` ANYWHERE beside a publishing command muted the
 *    `-F` reader. It now asks `ghDispatched`, the FIRST pair, so the commoner order is
 *    read: `gh pr create --title x -F secret.md && gh api repos/o/r` is now SCANNED
 *    [MEASURED]. What remains is the reverse order — a leading `gh api` OR `gh workflow`
 *    followed by the publishing command — where the first dispatched pair belongs to that
 *    leading command and `-F` is therefore read as `--field`. Splitting on `&&`/`;`/`|`
 *    to see two commands is itself shell parsing, which is limit 2 again.
 *
 *    THE FIRST DRAFT OF THIS LINE SAID THE LIMIT HAD CLOSED. It had not; it had halved,
 *    and only probing BOTH orders showed which half. THE SECOND DRAFT THEN NAMED ONLY
 *    `gh api`, and that was wrong too: a leading `gh workflow` does it as well, including
 *    `gh workflow list`, which publishes nothing at all [MEASURED 2027-01-02, prompted by
 *    a reviewer status line rather than a filed finding]. Two wrong drafts of one caveat
 *    in twenty minutes is the argument for pinning caveats rather than writing them
 *    carefully. The pinned test asserts every row named here.
 *
 * 4. UNRESOLVABLE POSITIONALS. A `gh gist create` or `gh release create` positional
 *    the hook cannot resolve (`~/x`, `$HOME/x`, a glob, a `cd`-relative path) is
 *    SKIPPED rather than refused. This one is a deliberate trade, not a defeat: a bare
 *    token may be a flag's value, and refusing every unrecognised word is reason 2
 *    above. The residual risk is bounded — a path neither we nor `gh` can read
 *    publishes nothing, because `gh` refuses the command itself.
 *
 *    SCOPED 2027-01-01: this covers a token with NOTHING on disk behind it. A path that
 *    exists and is not a regular file — a fifo, socket or device — is refused on both
 *    the flag and positional paths, and is not this limit. The distinction was bought
 *    the hard way: a commit in this PR collapsed the two, and `gh gist create <fifo>`
 *    silently went from BLOCKED to ALLOWED for one commit.
 *
 * Register on Bash in .claude/settings.json.
 */

const { execFileSync } = require('node:child_process');
const { readFileSync, statSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');

/**
 * Commands that make text visible outside this machine, as a SUBCOMMAND TABLE.
 *
 * REPLACED 2027-01-01. This was five regexes of the shape `\bgh\s+pr\s+create\b`, and
 * each one answered two questions at once: which subcommand publishes, and how the
 * command happens to be SPELT. The second answer was wrong in three separate ways, and
 * every one of them is ordinary documented usage with no evasion [MEASURED 2027-01-01,
 * each against a positive control that stayed blocked]:
 *
 *   gh --method POST / --method=POST / -iX POST / -X=POST   gate missed all four
 *   gh -R owner/repo pr create  ·  gh --repo owner/repo …    gate missed every noun
 *   gh pr review  ·  gh release edit  ·  gh release upload  ·  gh gist edit
 *
 * The middle row is the one to understand, because it looks impossible: the regexes
 * require the noun to sit immediately after `gh`, and `-R`/`--repo` is documented as
 * going there. Checked against a control rather than assumed — `gh -Q x/y pr create`
 * answers "unknown shorthand flag" while `gh -R x/y pr create` prints the help, so gh
 * really does accept it, and ANY value-taking flag may sit there, not only those two.
 * (A first reading of this called the placement invalid, on the strength of a command
 * that failed. It failed with an HTTP 403 from the session's own GitHub policy, the
 * same 403 it returns WITHOUT the flag. A negative control only controls if the path
 * you are reading actually passes through the mechanism — rule 5.)
 *
 * So the gate now walks the tokens and asks the command what it IS, once, in
 * `ghSubcommands`, and this table says which of those publish. A spelling the shell or
 * cobra permits is no longer a spelling this gate has to have been told about.
 *
 * `api` carries no verbs: its mutation lives in the method flag, see MUTATING_METHOD.
 */
const PUBLISHING_SUBCOMMANDS = {
  // `merge` carries the MERGE COMMIT's body into the repository's permanent history, and
  // it is the only one of these with a FILE flag (`-F, --body-file`); `close` posts a
  // comment. Both verified against gh's own help on 2027-01-01, which is the test for a
  // row here: does this subcommand take a body, notes, comment or description?
  pr: ['create', 'edit', 'comment', 'review', 'merge', 'close'],
  issue: ['create', 'edit', 'comment', 'close'],
  // A repository DESCRIPTION is public text, and a project item's body is published to
  // GitHub whatever the project's visibility. `gh gist rename` and `gh release delete`
  // were checked the same way and take no body at all, so they are deliberately absent:
  // the table grows on evidence, not on family resemblance.
  repo: ['edit'],
  project: ['item-create', 'item-edit'],
  // Workflow INPUTS are shown on the run, so on a public repository they are published.
  // gh's help for `-F, --field` says it respects @ syntax "(see gh help api)", so
  // `-F notes=@file` reads that file — measured ALLOWED before this row [2027-01-01].
  // `-f, --raw-field` does not expand @, but the row covers the subcommand either way.
  workflow: ['run'],
  // `edit` rewrites the notes of a PUBLISHED release; `upload` adds asset FILES to one.
  // Both were absent while `create` was present — the same sibling-shaped hole this
  // file's header already records twice (release assets unopened beside release notes
  // read; a gist positional branch given no release twin). Third occurrence: the
  // structure, not the entry, is what keeps being wrong.
  release: ['create', 'edit', 'upload'],
  gist: ['create', 'edit'],
  api: [],
};

/** The HTTP methods that write. GET and HEAD publish nothing. */
const MUTATING_METHOD = /^(POST|PATCH|PUT)$/i;

/**
 * `gh api` flags that add a PARAMETER, which is what makes the request a POST.
 *
 * ADDED 2027-01-01, and this one was a hole in the fix above rather than in the code it
 * replaced — found while a reviewer probed this very surface. gh's own help says it
 * plainly: "The default HTTP request method is GET normally and POST if any parameters
 * were added", and its own worked example is
 * `gh api repos/{owner}/{repo}/rulesets --input file.json` — a POST carrying a file, with
 * no method flag anywhere. Keying the api arm on the METHOD FLAG was therefore the same
 * mistake one level in: a spelling, where the question is what the command DOES.
 *
 * Measured with `GH_DEBUG=api`, which prints the request line before it is sent, so no
 * write was attempted to find out [2027-01-01]: no parameters prints `> GET`; `-f note=x`
 * and `--input file` each print `> POST`, matching the `-X POST` control. An earlier probe
 * of this used the response status instead and returned 404 for all three INCLUDING the
 * control — an instrument that cannot return the other answer, which measured nothing.
 */
const API_PARAM_FLAGS = ['--field', '--raw-field', '--input'];

/**
 * A token naming the SHORT parameter flag, in every spelling gh accepts for it.
 *
 * WIDENED 2027-01-01 while a reviewer probed this exact surface, and the FOURTH time the
 * attached-shorthand shape has cost this file something, after `-dF notes.md` and
 * `-iX POST`. Measured: `-Fbody=@f`, `-fbody=@f` and `-iFbody=@f` were ALLOWED while
 * their separated forms were BLOCKED, and `GH_DEBUG=api` shows gh sending POST for all
 * three. No evasion, no unusual shell.
 *
 * THE POINT IS NOT THE THREE SPELLINGS, IT IS THAT THE GATE AND THE READER DISAGREED.
 * gatherText's own `-F` reader has always spelt this `-[A-Za-z]*F[=\s]*`, whose `*`
 * matches an EMPTY separator, so it reads the attached form perfectly well. The gate
 * required the token to END at the letter or be followed by `=`, so it never let that
 * reader run. One layer down, this is the same disagreement `ghSubcommands` exists to
 * end: two places deciding separately what command they are looking at. They now share
 * this constant, and the reader's regex is built from the same idea.
 *
 * No `$`, and no required `=`: the value may be attached (`-Fbody=@f`), separated
 * (`-F body=@f`), joined (`-F=body=@f`), or carried on a cluster whose LAST letter takes
 * it (`-iFbody=@f`) — which is how pflag reads shorthand, measured rather than assumed.
 */
const API_PARAM_SHORT = /^-[A-Za-z]*[fF]/;

/**
 * The flags that expand `@file`: `--field` and `-F`, in any spelling. `-f` and
 * `--raw-field` deliberately do NOT, because gh does not expand `@` for them.
 *
 * ADDED 2027-01-02, from a reviewer's finding, and it is the sharpest one this file has
 * had because it was aimed at a TEST rather than at the code. `gh workflow run` became a
 * publishing subcommand, and its own help sends you to `gh help api` for `-F`, so it
 * carries files the same way. But the `=@` reader below sat behind `isApi`, so for
 * `gh workflow run` NOTHING read the value: `--field notes=@file` was ALLOWED outright,
 * and `-F notes=@file` blocked only because `notes=@<path>` is not a readable path and
 * the flag reader fails closed on it.
 *
 * THE TEST ASSERTED EXIT 2 AND PASSED FOR THE WRONG REASON, under a name that claimed
 * the file was read. It was not. That is this repo's LESSONS rule 5 in the one place it
 * is least welcome — inside a change whose whole subject is instruments that cannot
 * return the other answer. The test now discriminates on WHY the guard refused: a
 * genuine match names the pattern it found, a fail-closed refusal says it could not
 * read the source, and the two are no longer interchangeable evidence.
 */
const AT_FILE_FLAG = /(?:^|\s)(?:--field|-[A-Za-z]*F)/;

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

/** Split a command into shell-ish tokens, keeping a quoted run together. */
function tokenize(cmd) {
  return cmd.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
}

const unquote = (s) => s.replace(/^['"]|['"]$/g, '');

/**
 * Every (noun, verb) pair a `gh` invocation could be naming, most likely first.
 *
 * ALL of them, deliberately, not the first: a flag's VALUE can be spelt like a noun
 * (`gh --repo gist pr create`), and returning on the first hit would let that value
 * shadow the real subcommand — a gate that the caller can mute by choosing a repo name
 * is not a gate. Reading them all costs a scan and cannot be steered.
 *
 * The verb is the next token that is not a flag, which is what makes an interspersed
 * flag harmless. Both the gate and the positional reader below call this, so the two
 * can no longer disagree about what command they are looking at — the disagreement that
 * left release ASSETS unopened while release NOTES were read.
 */
function ghSubcommands(toks) {
  const out = [];
  // A token whose BASENAME is gh, not only a bare `gh`: `/usr/bin/gh` and `./gh` are
  // ordinary ways to name it on a machine where it is not on PATH, and both were ALLOWED
  // through until 2027-01-01 [MEASURED]. `$(echo gh)` is NOT covered and is not meant to
  // be — the shell produces that token, which is documented KNOWN LIMIT 1.
  const ghAt = toks.findIndex((t) => t === 'gh' || /(^|\/)gh$/.test(t));
  if (ghAt === -1) return out;
  for (let i = ghAt + 1; i < toks.length; i += 1) {
    if (!Object.prototype.hasOwnProperty.call(PUBLISHING_SUBCOMMANDS, toks[i])) continue;
    const verb = toks.slice(i + 1).find((t) => !t.startsWith('-'));
    out.push({ noun: toks[i], verb: verb ?? null, nounAt: i });
  }
  return out;
}

/**
 * The subcommand gh will ACTUALLY dispatch: the first candidate whose noun is not sitting
 * in a flag's value position. `ghSubcommands` deliberately returns EVERY candidate pair,
 * because for the GATE breadth is the safe direction — one more pair can only make a
 * command MORE likely to be treated as publishing, and `gh --repo gist pr create` must not
 * let a repository name hide the verb.
 *
 * ONE READER, TWO CONSUMERS, OPPOSITE FAIL-SAFE DIRECTIONS — and that is the defect this
 * function exists to fix [MEASURED 2027-01-02, found by Strix on review 3]. The comment
 * further down congratulated itself for making the `-F` disambiguation call the same
 * reader as the gate, which WAS right about tokenization and wrong about selection: for
 * that question breadth fails OPEN, because one more pair can only make the guard MORE
 * likely to stop reading a file. So `gh pr create --title workflow -F body.md` — an
 * ordinary command, in a repository where "workflow" is an everyday word — matched
 * `workflow` as a noun, muted the body-file reader and exited 0 with the file unopened.
 * `main` blocks that command; the commit that added the shared-reader fix did not. A fix
 * is the moment you are least inclined to look again, and this is the second time in this
 * PR that the worst defect was introduced INSIDE the fix for its predecessor.
 *
 * The cure is not to stop sharing — it is to share the token WALK and let each consumer
 * choose its own pair, so the two still cannot disagree about what the tokens are.
 */
/**
 * Is this token a shell REDIRECTION operator rather than a word? Written as a character
 * rule because the enumeration it replaced missed four ordinary spellings; see the note
 * inside `ghDispatched`. Requires a `<` or `>` so that `2`, `&&` and `|` are words or
 * separators, not redirects.
 */
function isRedirectOperator(tok) {
  return typeof tok === 'string' && /^[0-9&]*[<>][<>&|0-9-]*$/.test(tok);
}

function ghDispatched(toks) {
  const cands = ghSubcommands(toks);
  return (
    cands.find((c) => {
      const prev = c.nounAt > 0 ? toks[c.nounAt - 1] : '';
      if (typeof prev !== 'string') return true;
      // A bare `-flag value` consumes the next token, so a noun-shaped value there is a
      // value, not the subcommand: `--title workflow`, `--base api`, `-R api`. An
      // `=`-joined flag (`--title=workflow`) is one token and never reaches here.
      // ...but ONLY a flag that takes its value as the NEXT token. An `=`-joined flag is
      // one token that carries its own value (`--repo=o/r`, `--title=workflow`,
      // `-Fbody=@f`), so the token after it is a real candidate. Treating it as
      // consuming disqualified the GENUINE verb and let a chained `gh api`/`gh workflow`
      // later in the line be picked instead, muting the `-F` body-file reader
      // [MEASURED 2027-01-02, found by review 6]:
      //   gh --hostname=h pr create -F <dirty> ; gh workflow list   main SCANNED, this 0
      //   gh --repo=o/r   pr create -F <dirty> && gh api repos/o/r  main 0, this 0
      // The first row is a regression against main; the second main never blocked. Both
      // are closed by asking what the flag actually consumes rather than how it starts.
      if (prev.startsWith('-') && !prev.includes('=')) return false;
      // A REDIRECTION operand is a filename the shell consumes before gh ever runs, so a
      // file called `api` or `workflow` is not a subcommand either. `gh < api pr create
      // --title x -F secret.md` was ALLOWED by the first draft of this resolver and is
      // SCANNED on main [MEASURED 2027-01-02] — a regression, and the second one this
      // resolver has produced. Found by a reviewer; my own first probe of the same
      // finding used a TRAILING redirect, which `pr` already shadows, and so reported
      // "not reproduced". A probe that tests the easy placement of a shape clears the
      // shape, not the defect.
      //
      // THE FIRST FIX LISTED SIX SPELLINGS AND MISSED FOUR: `&>`, `&>>`, `>|` and `<>`
      // were ALLOWED while main scanned them [MEASURED 2027-01-02, by probing my own fix
      // rather than waiting for the reviewer to probe it]. That is the FOURTH time in
      // this one file that an instance was added where a rule was needed — the header
      // says so about the subcommand table, and I did it again one commit later, inside
      // the fix for a finding whose own lesson was about not stopping at the first
      // shape. So this is a CHARACTER rule, not a list: a token built only of redirect
      // punctuation, which must contain `<` or `>` so that a bare `2` or `&&` is not
      // swept up. It covers every spelling above and `2>&1`, `1>&2`, `2>&-`.
      return !isRedirectOperator(prev);
    }) ?? null
  );
}

/**
 * Whether any token sets a writing HTTP method, in any spelling gh accepts.
 *
 * All five were tried against the live CLI rather than read off its help: GET on a repo
 * returns 200 and every one of these returns 403, so each really does become a POST
 * [MEASURED 2027-01-01]. `-iX POST` is the clustered one — gh bundles shorthands with
 * the LAST taking the value — and that is the THIRD time clustering has opened a hole
 * in this file, after `-dF notes.md`. Matching a trailing `X` in a cluster is the rule;
 * listing `-iX` would have been the instance.
 */
/**
 * A method value with shell quoting removed.
 *
 * ADDED 2027-01-01, from a reviewer's LOW finding on the commit that added `--method`
 * support, MEASURED and confirmed here: `--method="POST"`, `--method='POST'` and
 * `-X"POST"` were ALLOWED while their unquoted spellings were BLOCKED. `unquote` runs on
 * whole TOKENS and strips one quote at each END, but an attached value carries its
 * opening quote INSIDE the token, so the capture was `"POST` and an anchored
 * /^(POST|...)$/ could not match it. The separate-token form was never affected, because
 * there the value IS the token.
 *
 * Every quote is stripped, not only the edges, and that is the broader fix on purpose:
 * the shell concatenates, so `--method=P"OS"T` really does reach gh as `--method=POST`.
 * Edge-stripping would have closed the three reported spellings and left that one open —
 * the same "fix the instance, not the rule" shape this file keeps paying for.
 *
 * PRE-EXISTING, not a regression [MEASURED against the guard as it was before the
 * subcommand table]: `-X"POST"` was allowed there too, and `--method` in any spelling was
 * not recognised at all. Stated because "the fix introduced it" would have been the
 * convenient reading, and it is not what the measurement says.
 *
 * It does NOT see a method assembled by the shell from a variable or a substitution:
 * documented KNOWN LIMIT 1, unchanged.
 */
const methodValue = (s) => s.replace(/['"]/g, '');

function hasMutatingMethod(toks) {
  for (let i = 0; i < toks.length; i += 1) {
    const t = toks[i];
    const joined = /^(?:--method|-[A-Za-z]*X)[=]?(.+)$/.exec(t);
    if (joined && MUTATING_METHOD.test(methodValue(joined[1]))) return true;
    if (
      (t === '--method' || /^-[A-Za-z]*X$/.test(t)) &&
      MUTATING_METHOD.test(methodValue(toks[i + 1] ?? ''))
    ) {
      return true;
    }
  }
  return false;
}

/** Whether a method was named at all, whatever it was. An explicit GET beats inference. */
function hasExplicitMethod(toks) {
  return toks.some(
    (t, i) =>
      /^(?:--method|-[A-Za-z]*X)=/.test(t) ||
      /^-[A-Za-z]*X.+$/.test(t) ||
      ((t === '--method' || /^-[A-Za-z]*X$/.test(t)) && i + 1 < toks.length),
  );
}

/** Whether any parameter is added, which is what turns a `gh api` call into a POST. */
function hasApiParam(toks) {
  return toks.some(
    (t) => API_PARAM_FLAGS.includes(t.split('=')[0]) || API_PARAM_SHORT.test(t),
  );
}

/**
 * Whether a `gh api` call writes: an explicit writing method, or — with no method named
 * at all — any parameter, because gh then defaults to POST.
 */
function apiPublishes(toks) {
  if (hasExplicitMethod(toks)) return hasMutatingMethod(toks);
  return hasApiParam(toks);
}

function isPublishing(cmd) {
  const toks = tokenize(cmd).map(unquote);
  for (const { noun, verb } of ghSubcommands(toks)) {
    if (noun === 'api') {
      if (apiPublishes(toks)) return true;
      continue;
    }
    if (verb && PUBLISHING_SUBCOMMANDS[noun].includes(verb)) return true;
  }
  return false;
}

/**
 * Everything this command would publish: the command text itself (heredocs and
 * `--body "…"` both live here) plus any file named by `--body-file`.
 */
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
  // statSync, not existsSync: existsSync is TRUE for a directory, so a directory name
  // resolved, readFileSync threw EISDIR, and the fail-closed path turned that into a
  // refusal. Measured when this very guard blocked the commit describing it — prose
  // naming a publishing verb put `tests` where a positional path goes. A directory never
  // carried the body, so declining to call it a file removes a false BLOCK and no real
  // one.
  //
  // THREE OUTCOMES, not two, and the third was a REGRESSION this file shipped for one
  // commit [MEASURED 2027-01-01]. An earlier version of this comment claimed isFile()
  // "also excludes a fifo or device, whose read would hang or throw", and therefore cost
  // nothing. Measured against the pre-change file with a writer attached:
  // `gh gist create <fifo>` went from BLOCKED to ALLOWED. readFileSync reads a fifo
  // perfectly well once something writes to it, so the old code scanned it and refused.
  // The claim was comfortable, unmeasured, and shipped in a commit message — the exact
  // failure this guard's own header is about.
  //
  //   'file'    — a regular file. Read it.
  //   'absent'  — resolves to nothing. The caller decides: a FLAG's value is refused
  //               (fail closed), a POSITIONAL is skipped, because a bare token may be a
  //               flag's value or prose and refusing every unrecognised word is the
  //               cry-wolf failure. That asymmetry is documented KNOWN LIMIT 4.
  //   'special' — EXISTS but is not a regular file and not a directory: a fifo, socket,
  //               device. The user named a real object that can carry bytes and that we
  //               will not read. Never skipped, on either path.
  //
  // A directory stays 'absent' rather than 'special': that is what keeps the false block
  // fixed. The line between 'absent' and 'special' is whether the filesystem has an
  // object there at all, which prose and flag values do not.
  for (const c of candidates) {
    let st;
    try {
      st = statSync(c);
    } catch {
      continue;
    }
    if (st.isFile()) return { kind: 'file', path: c };
    if (!st.isDirectory()) return { kind: 'special', path: c };
  }
  return { kind: 'absent', path: null };
}

/**
 * Flags whose value is a PATH holding the text that would be published.
 *
 * ADDED 2027-01-01: `--notes-file`. The gate has matched `gh release create` since
 * this file was written, but `gatherText` read only `--body-file`, so a release's notes
 * were matched as a publish and then scanned only as command text. Measured: a planted
 * `sb_secret_` value in a notes file exited 0 while the same value in a `--body-file`
 * exited 2.
 *
 * A LIST, not one alternation, so adding the next flag is a one-word change — and
 * deliberately a list of flags rather than "any argument ending in .md", which would
 * read files the command never publishes.
 */
const BODY_FILE_FLAGS = ['--body-file', '--notes-file'];

function gatherText(cmd) {
  const parts = [cmd];
  const notes = [];

  /** Add one named file's contents to the scanned text, or record why we could not. */
  // The names that all mean "this process's standard input". ADDED 2027-01-01 after the
  // dash-only refusal below was measured against them: each RESOLVED as an ordinary file
  // and read EMPTY — this process's own stdin is the spent JSON payload — so the guard
  // saw a clean body and allowed the publish. An absence read as a clean reading is the
  // defect LESSONS rule 5 names, and it is the worst possible failure for this file.
  const STDIN_NAMES = new Set(['-', '/dev/stdin', '/dev/fd/0', '/proc/self/fd/0']);

  const readInto = (label, raw) => {
    if (STDIN_NAMES.has(raw)) {
      // `-` is gh's DOCUMENTED "read from standard input" on every one of these flags
      // (`-F, --body-file file  Read body text from file (use "-" to read from standard
      // input)`), so it is an ordinary spelling, not an exotic one.
      //
      // This used to `return` with the comment "stdin: already in the heredoc, captured
      // above". That is true of a heredoc or here-string, whose text IS part of the
      // command string the hook receives — and false of everything else. `< file` and
      // `cat file |` carry only a path; the bytes travel to `gh` down a stream this hook
      // never sees, because its own stdin is the JSON payload. So the premise was
      // narrower than the code, and a piped secret published unscanned.
      //
      // It cannot be closed by READING — the content is not reachable from here — so it
      // is closed by REFUSING, which is this file's stated direction. Deliberately NOT
      // by regex-matching `< file` or `cat f |` to find the source: that half-parser
      // fails OPEN on the next shape (`tee`, `gzip -dc`, process substitution, a path in
      // a variable) while looking like coverage, which is the defect this whole file is
      // about, one level down. Refusing needs no parser and cannot be outflanked.
      //
      // TIGHTENED 2027-01-01, same day: the first version of this allowed `-` whenever
      // the command contained `<<` ANYWHERE, which two characters inside a quoted title
      // satisfied — `cat secret | gh pr create --title 'a << b' --body-file -` exited 0.
      // Strix found it within minutes of the push. A guard a title can switch off is not
      // a guard, and "there is a heredoc somewhere" was never the question.
      //
      // The question is whether stdin is reachable. A pipe or a `<` redirect is POSITIVE
      // EVIDENCE that it is not, so they refuse whatever else the command holds; and
      // quoted runs are blanked before looking for heredoc syntax, because text inside
      // quotes is never syntax. Only a heredoc with neither is treated as visible — and
      // it genuinely is, since the command carries it and the command is scanned.
      const skeleton = cmd.replace(/'[^']*'|"[^"]*"/g, '""');
      const heredoc = /<</.test(skeleton);
      const streamed = /\|/.test(skeleton) || /(?<!<)<(?!<)/.test(skeleton);
      if (heredoc && !streamed) return; // the text is in `cmd`, and `cmd` is scanned
      notes.push(`${label} - reads stdin, whose content this hook cannot see`);
      return;
    }
    const found = resolveCandidate(raw);
    if (found.kind === 'absent') {
      // FAIL CLOSED. We cannot scan what we cannot read, and the cost of guessing
      // wrong is a published key. Note that OUR failure to resolve a path does not
      // mean `gh` will fail too — it resolves MSYS forms differently — so an
      // unreadable file flag is a refusal, never a shrug.
      notes.push(`${label} ${raw} could not be read`);
      return;
    }
    if (found.kind === 'special') {
      notes.push(`${label} ${raw} is not a regular file (fifo, socket or device)`);
      return;
    }
    try {
      parts.push(readFileSync(found.path, 'utf8'));
    } catch (e) {
      notes.push(`${label} ${raw} unreadable: ${e.message}`);
    }
  };

  // `-F` means different things to different subcommands, so the reading is split on it.
  // NARROWED 2027-01-01, after this decided api-ness from the WHOLE command string and so
  // turned the `-F` read off for `gh pr create -F secret.md --title 'see gh api docs'`.
  // That is a REGRESSION this series introduced, not an old gap: it removed coverage that
  // worked, which is the one kind of change a guard must never make quietly. Quoted runs
  // are blanked first, because text inside quotes is not a command.
  //
  // An UNQUOTED `gh api` chained beside a `gh pr create -F` in one string would still
  // misfire. Recorded, not fixed: modelling shell chaining is the structural question
  // this file keeps running into, and it is not settled by another regex.
  const blanked = cmd.replace(/'[^']*'|"[^"]*"/g, '""');
  const isApi = /\bgh\s+api\b/.test(blanked);


  for (const flag of BODY_FILE_FLAGS) {
    const re = new RegExp(`${flag}[=\\s]+("[^"]+"|'[^']+'|\\S+)`, 'g');
    for (const m of cmd.matchAll(re)) readInto(flag, unquote(m[1]));
  }

  // `-F` is gh's own short alias for both of those flags — `-F, --body-file file` on pr
  // and issue, `-F, --notes-file file` on release — so the most ordinary spelling of the
  // flag this guard was built around went unread until 2027-01-01. Measured: the long
  // spelling exited 2 while `-F` on pr, issue and release each exited 0.
  //
  // Excluded on `gh api`, where `-F/--field` is a DIFFERENT flag taking `key=value`.
  // Reading an api field's value as a filename would fail closed on every inline field
  // and get the guard switched off — the cry-wolf direction.
  //
  // WIDENED 2027-01-01, hours after `-F` was added: gh is cobra/pflag, which accepts
  // shorthands BUNDLED into one token with the last taking the value, so `-dF notes.md`
  // is `--draft --body-file notes.md`. The first matcher anchored `-F` to a whitespace
  // boundary, so `-dF file` and `-daF file` matched nothing and published unread while
  // `-F file` and `-Ffile` both blocked. Measured against gh itself rather than assumed
  // about pflag: `gh pr list -tL 1` fails at PARSE time on the unknown `t`, while
  // `-dL 1` parses and reaches the API exactly as `-d -L 1` does.
  //
  // `-F` was taken from gh's help as a NAME while the help's own grammar — these are
  // shorthands, and shorthands cluster — went unread. Third correction of that one
  // shape in a day. A flag matcher has to follow the PARSER's rules, not the spelling
  // of whichever example the docs happen to show.
  //
  // `F` must end the bundle because pflag gives the value to the FINAL shorthand only.
  // A bundle with it elsewhere (`-Fd`) hands pflag `d` as the value; this reads `d` as
  // a path, fails to resolve it and refuses — the same answer gh's own parse implies.
  //
  // AND WHICH FLAG `-F` IS depends on the SUBCOMMAND, not on whether the command is
  // `gh api` [CORRECTED 2027-01-02]. On `pr`/`issue`/`release` it is `--body-file` and
  // its value is a path; on `api` and `workflow run` it is `--field` and its value is
  // `key=value`. This used to test `!isApi`, which is the same rule with one of its two
  // cases missing — so when `workflow run` became a publishing subcommand, a perfectly
  // clean `gh workflow run ci.yml -F notes=@notes.md` was REFUSED: this reader took
  // `notes=@notes.md` for a path, could not resolve it, and failed closed [MEASURED].
  // A false refusal on clean content is the failure this file can least afford — the
  // header's own argument is that a guard which cries wolf gets switched off — and it
  // was introduced by the commit that added the row, not inherited.
  //
  // The subcommand comes from `ghDispatched`, which shares the GATE's token walk, so the
  // two cannot disagree about what the tokens ARE. They deliberately differ about which
  // candidate pair to act on, because their safe directions are opposite — see the comment
  // on `ghDispatched`. Asking the GATE's own `.some(...)` this question was a REGRESSION
  // [MEASURED 2027-01-02]: a flag value spelled `workflow` or `api` muted this reader.
  const dispatched = ghDispatched(tokenize(cmd).map(unquote));
  const fDashIsField = dispatched !== null && (dispatched.noun === 'api' || dispatched.noun === 'workflow');
  if (!fDashIsField) {
    for (const m of cmd.matchAll(/(?:^|\s)-[A-Za-z]*F[=\s]*("[^"]+"|'[^']+'|[^\s]+)/g)) {
      readInto('-F', unquote(m[1]));
    }
  }

  // `gh gist create <path>…` names its content POSITIONALLY, so there is no flag to
  // key on; before 2027-01-01 the file was never opened.
  //
  // This branch is deliberately NOT fail-closed when a token does not resolve, and the
  // asymmetry with the flags above is the whole design. A bare token may be a flag's
  // value (`--desc "ship it"`) rather than a path, and refusing every publish over an
  // unrecognised word is the cry-wolf failure this file's header warns about: the guard
  // gets switched off, and after that the real key gets through. The residual risk is
  // bounded — a path neither we nor `gh` can read publishes nothing, because `gh`
  // refuses the gist itself. A token that DOES resolve and then fails to read is a
  // different thing: a real file we cannot scan, so that one refuses.
  //
  // GENERALISED 2027-01-01, after `gh gist create` was given this branch and
  // `gh release create <tag> <asset>…` was not. Both publish from positional paths, both
  // pass the gate, and the release assets were uploaded without ever being opened.
  // Adding one positional source and not its sibling is the hand-maintained-list defect
  // this repo keeps paying for: it fails SILENTLY and in the safe-looking direction.
  // So the subcommands are a table and the reader is one rule — a third positional
  // source is a row, not a fourth copy of this loop. `skipFirst` exists because a
  // release's first positional is its TAG, not a file.
  //
  // `splitLabel` added 2027-01-01, after review measured the row below it being WRONG.
  // Generalising the gist branch into this table was right; giving both rows the SAME
  // behaviour was not. `path#Label` is a RELEASE spelling — `gh release create v1
  // dist.zip#Installer` names the asset — and `gh gist create` has no such form, so a
  // `#` there is an ordinary character in an ordinary filename. Splitting on it made the
  // guard look for `notes` when the user said `notes#1.md`, find nothing, and skip: a
  // secret published unread, from a filename nobody had to contrive.
  //
  // Worth naming precisely, because the lesson is one level in from the obvious one. The
  // table was the right move and it is still here; the defect was assuming two rows that
  // share a SHAPE (a positional path) share their SYNTAX. A table makes that assumption
  // cheap to write and invisible to read — every row inherits whatever the loop does —
  // which is the cost of the rule over the instance, and the reason each row now states
  // its own syntax rather than taking the loop's.
  // Keyed on (noun, verb) since 2027-01-01, and found through `ghSubcommands` — it used
  // to key on the noun alone and hardcode `create` as the token after it, so
  // `gh gist edit <id> <file>` and `gh release upload <tag> <file>` published files this
  // reader never opened, and an interspersed flag hid even `create` from it.
  // `skipFirst` counts the positionals that are NOT files: a release tag, a gist id.
  const POSITIONAL = [
    { noun: 'gist', verb: 'create', label: 'gist file', skipFirst: 0, splitLabel: false },
    { noun: 'gist', verb: 'edit', label: 'gist file', skipFirst: 1, splitLabel: false },
    { noun: 'release', verb: 'create', label: 'release asset', skipFirst: 1, splitLabel: true },
    { noun: 'release', verb: 'upload', label: 'release asset', skipFirst: 1, splitLabel: true },
  ];

  const toks = tokenize(cmd);
  const named = ghSubcommands(toks.map(unquote));
  for (const { noun, verb, label, skipFirst, splitLabel } of POSITIONAL) {
    const hit = named.find((c) => c.noun === noun && c.verb === verb);
    if (!hit) continue;
    const at = toks.indexOf(verb, hit.nounAt + 1);
    if (at === -1) continue;
    let skipped = 0;
    for (const t of toks.slice(at + 1)) {
      // A bare `-` is not a flag here: it is gh's stdin spelling, handled by readInto.
      if (t === '-') {
        readInto(label, '-');
        continue;
      }
      if (t.startsWith('-')) continue;
      if (skipped < skipFirst) {
        skipped += 1; // the release tag
        continue;
      }
      // `gh release create v1 dist.zip#Installer` labels an asset with a trailing
      // `#text`; the path is what precedes it. Only for release — see splitLabel above.
      const unq = unquote(t);
      const raw = splitLabel ? unq.split('#')[0] : unq;
      const found = resolveCandidate(raw);
      // 'absent' is KNOWN LIMIT 4: a bare token may be a flag's value or prose, and
      // refusing every unrecognised word is the cry-wolf failure. 'special' is NOT that
      // case and is never skipped — the filesystem has a real object there, the user
      // named it as a file to publish, and this hook will not read it. Skipping it was a
      // regression measured on 2027-01-01: `gh gist create <fifo>` had been BLOCKED and
      // became ALLOWED, because a fifo reads fine once something writes to it.
      if (found.kind === 'absent') continue;
      if (found.kind === 'special') {
        notes.push(`${label} ${raw} is not a regular file (fifo, socket or device)`);
        continue;
      }
      try {
        parts.push(readFileSync(found.path, 'utf8'));
      } catch (e) {
        notes.push(`${label} ${raw} unreadable: ${e.message}`);
      }
    }
  }

  // `gh api` passes the gate on a writing method, and the REST way to post a
  // long body is to hand it a FILE: `-F body=@notes.md`, or `--input payload.json`.
  // Neither was read before 2027-01-01 — measured, with the inline value on the same
  // command as the positive control: inline exited 2, both file forms exited 0.
  //
  // Keyed on gh's own `@` marker rather than on the field being named `body`, because
  // `-F note=@file` publishes exactly as far, and an exact list of field names is the
  // kind that fails OPEN for the next name (LESSONS rule 4). A field whose value has no
  // `@` is not a file and is left alone, so an ordinary inline field is never refused.
  //
  // CORRECTED 2027-01-01, same day: this first matched `name=@path` anchored to a
  // preceding space, and the comment here claimed that "covers the attached shorthand
  // (`-Fbody=@f`)". It did not — the anchor required the name to start the token, so
  // `-Fbody=@file` and `--field=body=@file` both exited 0. Strix flagged it on #1663 and
  // was right; a comment asserting coverage it did not have is the same defect as the
  // header that described a guard reading one source. Matching the `=@` marker alone
  // covers every spelling gh accepts — spaced, attached, equals, long and raw-field —
  // with no list to go stale.
  if (isApi || AT_FILE_FLAG.test(blanked)) {
    // WIDENED 2027-01-01: the `["']?` is the whole fix. `-F body="@notes.md"` is
    // ORDINARY shell quoting, not an evasion, and the marker it looks for sits one
    // character further in than this pattern assumed, so the file was never opened.
    // `-F "body=@notes.md"` — the same command quoted one character earlier — was
    // matched throughout, which is how a reader convinces itself the source is covered.
    for (const m of cmd.matchAll(/=["']?@([^\s'"]+)/g)) {
      readInto('gh api field =@', m[1]);
    }
    if (isApi) {
      // `--input` is `gh api`'s own flag; `gh workflow run` takes stdin via `--json`,
      // which this hook cannot see either way (documented KNOWN LIMIT 1).
      for (const m of cmd.matchAll(/--input[=\s]+("[^"]+"|'[^']+'|\S+)/g)) {
        readInto('--input', unquote(m[1]));
      }
    }
  }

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
  PUBLISHING_SUBCOMMANDS,
  ghSubcommands,
  ghDispatched,
  isRedirectOperator,
  hasMutatingMethod,
  apiPublishes,
  methodValue,
  API_PARAM_SHORT,
  AT_FILE_FLAG,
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
