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
 * SIXTEEN ordinary spellings were allowed through [MEASURED 2027-01-01, each against
 * four positive controls that stayed blocked on both sides of the change]:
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
 * anchored to a `gh` token, so `npm run release create` is not a publish. Nine clean
 * publishing commands were re-measured for false blocks: zero, unchanged.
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
 * AND IT IS A PROMISE ABOUT THE RIGHT FILE, NOT MERELY ABOUT READING ONE. Twice measured
 * [2027-01-01]: a reader resolved a name the shell never produced, a clean file of that
 * name sat beside the planted one, and the hook exited 0 having genuinely scanned
 * something — which reads exactly like a clean scan. Every path now comes from ONE
 * word-level walk (`shellWord`/`shellPath`) applied to the whole bash word, never from a
 * regex slice of the raw text with the quoting rules bolted on afterwards.
 *
 * AND A FLAG IS A DECODED WORD TOO, WHICH EVERY READER HERE LEARNED LAST [MEASURED
 * 2027-01-01, filed by review]. The sentence above was true of PATHS and false of the
 * flags that introduce them. bash drops a backslash before an ordinary character and
 * joins adjacent runs, so `\-F`, `-\F`, `\-\-body-file`, `--body\-file`, `--"add"=f.md`
 * and `--a\dd=f.md` are all ordinary content flags -- `printf` prints `[-F][a.md]` for
 * the first -- and none contains its flag as contiguous literal text. The regexes matched
 * nothing, `unreadable` recorded nothing, and a planted key published at exit 0 in six
 * spellings. PRE-EXISTING: main and every commit of this PR fail all six identically.
 * Sixth anchoring mistake on this file, and the cure is the rule the GATE has used since
 * the merge: ask the unquoted array.
 *
 * THE FIX NEEDED FOUR CORRECTIONS, THREE OF THEM FALSE BLOCKS IT CAUSED ITSELF, and that
 * is the part worth reading. A reader that consults the decoded word must still consult
 * everything the raw-text readers consult, and a new reader starts with none of it:
 *   - a COMMENT's words reach no command, and this reader had no comment rule, so a flag
 *     after a real `#` was read as an argument and a clean publish REFUSED;
 *   - the PROSE rule likewise, so `--body "ran $(date) then --body-file nope.md"` was read
 *     as a real flag -- caught by the control written for exactly that false block;
 *   - `shellPath` DECODES what it is handed, so passing it an already-decoded word decoded
 *     twice and mangled `"say\"x.md"`;
 *   - and bash DELETES a line continuation rather than producing an empty word, so taking
 *     the next token literally refused an ordinary `--body-file \<newline>  f.md`.
 * Then the mask had to be asked at the token's first WORD character rather than its first
 * byte, because a backslash is masked on purpose so no regex match can begin there --
 * which filtered `\-F` straight back out and broke two of the assertions the fix existed
 * for. Five rounds of corrections live in the regex readers; none of them transferred by
 * being in the same function.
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
 * THE GATE ASKS THREE QUESTIONS, AND THE THIRD WAS ADDED 2027-01-01. Which subcommand
 * publishes, how the command is SPELT, and -- for `gh api` -- whether it carries
 * CONTENT at all. The first two were revisited; the third was never asked, so
 * `gh api <path> -F body=@secret.md` spelt no method, matched nothing, and exited 0
 * having scanned nothing. gh's own help settles it: the default method is GET "and POST
 * if any parameters were added". Measured against the live CLI rather than read off
 * that help, because the help attaches the switch to request PARAMETERS and leaves
 * `--input` looking like a GET -- with `--input`, and with `-f x=1`, the same endpoint
 * is classified a WRITE, while the bare path returns its JSON. The bare path is the
 * negative control, and without it a 403 from a session policy says nothing at all.
 * An explicit `--method GET` still wins, since that is gh's documented way to send
 * parameters as a query string. PRE-EXISTING; four shapes this file's own probes had
 * recorded as fail-open closed with it.
 *
 * "WHICH SUBCOMMAND PUBLISHES" WAS ANSWERED FOR CANONICAL NAMES ONLY, AND gh DOCUMENTS
 * ALIASES FOR ALL FOUR [MEASURED 2027-01-01, filed by review]. `gh <noun> create --help`
 * prints an ALIASES section naming `gh <noun> new` — pr, issue, release and gist, read
 * from the binary at gh 2.89.0. The gate compared each token against the canonical verbs
 * alone, so four ordinary spellings were judged not-publishing and the hook exited 0
 * having scanned nothing: no reader ran at all. 0/6 on main and on every commit of this
 * branch, 6/6 after, so PRE-EXISTING — and the `gist` half was already written down as a
 * known gap while the other three nouns were not, which is this file's own
 * sibling-shaped hole one level up.
 *
 * THE OBVIOUS FIX WAS MEASURED AND REJECTED, WHICH IS THE REUSABLE PART. Adding `new` to
 * each verb list scores 4/6: the flag readers work, because they never consult the verb,
 * while BOTH positional readers fail open, since `POSITIONAL` is keyed on `gist create`
 * and `release create` and finds `new`. A gate that arms over a reader that skips is the
 * "one end wired" failure in its worse direction — an armed gate reads as coverage, so
 * nobody looks again. The alias is therefore resolved at the one place the verb is
 * recorded, which leaves all four consumers (the gate, the positional reader, the
 * `gist edit` scoping of `-a`, and `isApi`) agreeing by construction. The map was
 * enumerated from the CLI rather than from the report: all 13 publishing verbs and all 5
 * nouns were asked, `new` is the only alias any of them has, so it is one entry and not a
 * per-noun table that would imply a variation the CLI does not have.
 *
 * AND A QUOTED `-` IS STILL STDIN. The positional reader's stdin refusal compared the
 * RAW token while every other branch in that loop worked on the unquoted one, so `"-"`
 * was neither refused nor read as a path: it resolved to nothing and was SKIPPED, and
 * piped content published at exit 0 while the bare `-` refused as the control. The fix
 * first named a const declared eleven lines further down, which threw, and the guard's
 * own fail-CLOSED handler then refused EVERY publish -- so the planted cases still
 * exited 2 and the probe read 8/8 on a guard that was scanning nothing. A CLEAN-file
 * control is what separates a crash from a correct refusal, and it is why one sits
 * beside every planted case in the tests.
 *
 * THE GATE AND THE READER MUST READ THE SAME TOKENS, AND TWICE THEY DID NOT. A merge
 * here put one token walk behind both, "so the two can no longer disagree about what
 * command they are looking at" -- and they still disagreed, one array deeper: the gate
 * was handed the UNQUOTED tokens while the verb was then looked up in the RAW ones, so a
 * quoted verb was judged publishing and then read nothing, and the branch skipped at
 * exit 0. The quoted NOUN blocked, because only the noun went through the unquoted list,
 * and that asymmetry is what pointed at the mismatch. There is now ONE unquoted array.
 *
 * The other half was upstream of both: a DOUBLE-quoted command substitution came back as
 * one token that no pattern could match, so a gh invocation wrapped in one was not a
 * publish at all. bash RUNS what is inside such a run, so it is a command; SINGLE quotes
 * take no substitution and stay one literal token, which is the rule bash uses rather
 * than a heuristic. Both PRE-EXISTING, main fails both, and neither needs an adversary.
 *
 * AN EXCEPTION THAT RAN FIRST, OVER THE WHOLE LINE, UNDID THE CHECK IT QUALIFIED. The
 * gh api gate gained a safe-method exception in the same commit as its content check,
 * and that exception scanned EVERY token and was tested BEFORE the write checks. So any
 * GET-like token anywhere vetoed a real write: a duplicate `-X GET` after an explicit
 * POST published a planted key at exit 0, where the commit before BLOCKED it -- a
 * REGRESSION -- and three further shapes had this gate's own new content check cancelled
 * by a method belonging to a chained command or named in a comment. 4/9 before, 9/9 now.
 *
 * Three rules replaced it, none of them a heuristic. An exception never precedes what it
 * excepts. Flags belong to ONE invocation, so the scan stops at a shell boundary or a
 * comment. And CONTENT OUTRANKS THE METHOD: gh sends a file-backed field on a GET as a
 * query string, which publishes it just the same, so a body and a safe method are not in
 * competition -- which is what removes the last shape, a GET-like string inside a field
 * VALUE, without the gate needing the quote mask at all. Arming costs almost nothing,
 * because arming only means the readers run and on a real read they find no file.
 *
 * THE SAME ANCHORING MISTAKE AT THE OTHER END OF THE TOKEN. The gh matcher allowed a
 * wrapper character only BEFORE the match, so a substitution that RESOLVES to the binary
 * split on whitespace and its second token, with the closing delimiter glued on, matched
 * nothing: four spellings published a planted key at exit 0. PRE-EXISTING, main fails all
 * four. What separates them from the expansion limit below is not how hard they are to
 * parse but whether the token `gh` is VISIBLE in the command text: it is, so a scanner
 * that runs nothing can read it. A shell variable holding it is not, and never will be.
 *
 * ONE END WIRED IS WORSE THAN NEITHER, AND THAT WAS THIS FILE FOR TWO COMMITS. The
 * tokenizer was taught that a substitution inside DOUBLE quotes is a command bash runs,
 * and the quote mask was not. So the gate armed on a quoted `$(gh … --body-file <file>)`
 * while every flag reader skipped its interior as prose: exit 0 after arming, which reads
 * exactly like a clean scan. The POSITIONAL reader worked there all along, because it
 * reads tokens rather than raw text — which is precisely what made this half-wired rather
 * than simply missing. INCOMPLETE FIX, not a regression: the flag shapes fail open
 * identically on the commit before the tokenizer change, measured both ways.
 *
 * The cost is stated rather than implied: a content flag written INSIDE a substitution is
 * now read as real, so `--body "$(echo --body-file nope.md)"` is REFUSED even though bash
 * would publish that command's output and not the file. It fails CLOSED, which is this
 * guard's documented direction where it cannot tell a command from its text, and the
 * interior of a substitution genuinely can be a publishing command. Pinned by a test.
 *
 * THE GATE GUESSED WHICH TOKENS A FLAG CONSUMES, AND A FLAG'S VALUE IS A TOKEN. The verb
 * was "the first token that is not a flag", so `gh pr -R owner/repo create` -- the
 * spelling gh's own help gives -- handed back `owner/repo` as the verb, matched no
 * subcommand, and the gate called an ordinary publish not-publishing. No reader ran at
 * all, which is the widest shape of failure here. Five nouns, both flag spellings, and a
 * quoted path after a `gh api` field marker: 4/12 on main and on the two commits before
 * this one, 12/12 after. BOTH PRE-EXISTING.
 *
 * gh resolves its command by finding a SUBCOMMAND NAME among the arguments, skipping
 * flags and their values, so the verb is now the first token that IS one of the noun's
 * verbs -- the question is answered rather than guessed, for the third time on this file.
 * Over-detecting is free at the gate and nowhere else: arming only means the readers run.
 *
 * The `=@` field reader and the positional reader answer the SAME question -- which name
 * did the shell hand over -- and only one of them had the four rounds of corrections that
 * question took. They share `shellPath` now. A fourth copy of a rule is how the house
 * defect recurs, and this file has already recorded it recurring one commit after naming
 * it.
 *
 * UNMASKING AN INTERIOR IS NOT THE SAME AS READING IT, and a one-bit fix met a
 * two-bit question. The commit above marked the inside of a double-quoted substitution
 * not-prose by JUMPING to its closing delimiter, which records nothing within it -- and
 * the flag readers need `starts` as well as the mask, because that is how they tell a
 * flag which BEGINS a quoted run from one merely written inside prose. A flag quoted as
 * its own argument in there therefore matched neither spelling.
 *
 * The interior is now SCANNED AS A COMMAND: the quote state is pushed, scanning goes on
 * with no quote open, and the state is restored at the matching delimiter. Inner quoted
 * runs get their `starts` like any other, an inner comment masks like any other, and the
 * old depth scan's blind spot closes for free -- it counted parens without knowing about
 * quotes, so a `)` inside an inner quoted argument ended the substitution early.
 *
 * The FLAG readers were also the last path-reading branch without the quoting rule, so a
 * flag path inside a substitution arrived with its `)` attached; a clean decoy of that
 * exact name beside the planted file was scanned instead, which is the wrong-file shape.
 * Three readers, one `shellPath` now.
 *
 * BOTH INCOMPLETE FIXES, NOT REGRESSIONS, and only running the earlier commits says so:
 * 1/10 on main, 3/10 before the unmask, 4/10 with it, 7/10 with the path rule, 10/10 here
 * -- monotonic, so every round improved something and none went backwards.
 *
 * THE SHELL ANSWERS BOTH QUESTIONS THIS FILE KEPT GUESSING AT [MEASURED 2027-01-01].
 * Two readers each looked at one character to decide something bash defines exactly: the
 * verb walk tested a flag's VALUE as a shell operator and took the first verb NAME as the
 * verb, and the path rule tested a token's first character for a quote and then cut at
 * every delimiter. `shellWord` and a candidate list replace both. Neither is a new idea
 * here -- it is the third and fourth place on this file where deleting the guess, rather
 * than tuning it, was the fix.
 *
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
 * 3. CLOSED 2027-01-01, and kept here because its cause is the lesson. This limit read
 *    "an UNQUOTED `gh api` beside a publishing command still mutes the `-F` reader",
 *    and it existed only because that reader was gated on whether the command looked
 *    like an api call at all. It is not a shell-parsing problem and never was: gh tells
 *    a field from a body file by the VALUE's shape, so the reader now runs for every
 *    publishing command and the question that created the limit is gone. A limit whose
 *    stated cause is "splitting on `&&` is itself shell parsing" was describing the
 *    workaround, not the defect -- which is why closing it took a deletion rather than
 *    a parser. The pin for this one now asserts the chained command BLOCKS.
 *
 * 6. A CONTENT FLAG INSIDE AN UNQUOTED VARIABLE. An unquoted expansion undergoes word
 *    splitting, so `C="-F body=@f.md"; gh api <path> $C` reaches gh as real arguments
 *    -- printf prints `[gh][api][r][-F][body=@f.md]` -- while the text this hook is
 *    given holds only `$C`. The same is true of a variable holding the METHOD. MEASURED
 *    2027-01-02, PRE-EXISTING (main scores identically), with the ordinary spelling as
 *    the control that blocks on the same run.
 *
 *    WHY IT IS NOT CLOSED, measured rather than argued. Arming the gate on an
 *    unresolvable argument buys nothing: where the method alone is expanded and the
 *    content flag is visible, the gate ALREADY arms on the content argument and the file
 *    is read (pinned as a control). Where the flag is itself inside the variable there is
 *    nothing for any reader to find, so closing it means REFUSING every `gh api` that
 *    carries an unresolvable argument -- `gh api repos/o/r/pulls $FILTER` included, which
 *    is an ordinary read. Nothing in the text distinguishes the two, so there is no
 *    narrow form, and a refusal that broad is the cry-wolf failure this header warns
 *    about. That trade is the owner's call, as with the lexer correction above.
 *
 *    Its SIBLING closed in the same commit, and the line between them is the one this
 *    header already draws: `--body-file${IFS}f.md` leaves the flag CONTIGUOUS in the
 *    text, so a scanner that runs nothing can still see it and fail closed; `$C` does
 *    not, and never will. Visibility, not parsing difficulty, is what separates a gap
 *    from a limit.
 *
 * 5. A `)` THAT BELONGS TO A `case` PATTERN INSIDE A QUOTED SUBSTITUTION.
 *    NARROWED 2027-01-01: a review reported this together with a `)` inside `${...}`, as
 *    one mis-count. They are not one defect. The brace sibling is mechanical -- a frame
 *    keeps its own brace depth and a `)` held inside one is not a closer -- and it is now
 *    CLOSED, so this limit is the `case` half alone. Reporting two shapes under one cause
 *    is a reason to measure each, not to inherit the harder one's verdict for both. The mask
 *    scans a `"$( ... )"` interior as a command and tracks paren DEPTH, so the `)` of a
 *    case pattern (`case x in x)`) closes the substitution early; everything after it
 *    falls back inside the outer quoted run and is masked as prose, so a content flag
 *    written there is never followed. MEASURED 2027-01-01 with a planted key: exit 0, and
 *    PRE-EXISTING -- main fails it identically. Telling that `)` from a closing one needs
 *    bash's grammar, which is the same structural parse the owner has reserved; the narrow
 *    alternative, distrusting any interior containing `case`, is adding the instance
 *    rather than the rule, which is this file's own house defect. Recorded rather than
 *    half-fixed. NOTE: an earlier round filed this shape as NOT REPRODUCING. That probe
 *    put the real flag OUTSIDE the substitution, where it is read regardless, so it
 *    measured a different arrangement -- the refutation was wrong and is corrected here.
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
 * ── MERGED FROM THE PARALLEL FIX FOR THE SAME REPORT [2027-01-01] ───────────────
 * Two pull requests answered one report. This file is the first one's implementation,
 * which measured STRONGER on the union of both gap lists -- 23/26 against 19/26 -- and
 * the other branch brought two things it lacked, now folded in above:
 *
 *   - A positional path wrapped in a subshell or command substitution kept the closing
 *     paren ON THE PATH, so it did not resolve and limit 4 skipped it. Now stripped.
 *   - A content flag that is only WRITTEN ABOUT is no longer read as one. Matching the
 *     raw command made prose carry the flag and refused clean publishes -- including
 *     the patch that fixes it, whose comments name the flag. Filtered by POSITION, so a
 *     quoted VALUE and a flag after an escaped quote are both still read.
 *
 * Two traps inside that second fix, each found by measurement and each failing OPEN: an
 * unquoted `#` begins a COMMENT, without which the apostrophe in `# don't` opened a
 * quoted run that swallowed the real flag below it; and a scan ending inside an
 * UNTERMINATED quote has lost sync with bash, so the mask is discarded and every match
 * read -- the broader, fail-CLOSED behaviour. The test for the first passed WITHOUT the
 * fix, on the second's fallback, which is a net masking the mechanism under test for the
 * third time on this file; it now uses two apostrophes, which balance.
 *
 * THE REUSABLE PART IS THE SCORING, NOT THE BUGS. The challenger's matrix was built from
 * the shapes IT had fixed, which scored it 23/23 against this file's 20/23 and nearly
 * resolved the merge the wrong way. A matrix written by one implementation's author
 * measures that author's priorities. Build it from the union of both gap lists.
 *
 * A THIRD pull request then landed on this same file while that merge was open, and
 * fixed a bug this branch would have clobbered: the release label split was being
 * applied to GIST filenames, which may legitimately contain `#`. Its `splitLabel`
 * gate is kept and the paren strip composed onto it. The baseline for this one file
 * moved three times in a day -- so re-measure against the CURRENT head, never against
 * the number in your own last report.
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
  // `merge` and `revert` BOTH take `-F, --body-file file`, and a merge commit message is
  // published to the repository permanently [MEASURED 2027-01-01, gh 2.89.0]. Neither was
  // reported: they were found by asking the binary which subcommands accept a content flag
  // instead of patching the ones a report happened to name, which is the only way this list
  // stops being a guess. Four shapes -- both flag spellings on `merge`, the long one on
  // `revert`, and an inline `--body` -- exited 0 having scanned nothing, PRE-EXISTING and
  // identical on main.
  // VERBS THAT PUBLISH INLINE TEXT ONLY, which the earlier enumeration could not see
  // [MEASURED 2027-01-01, gh 2.89.0]. That pass asked which subcommands take a content
  // FILE flag, and found `merge` and `revert`. `close` and `reopen` take `-c, --comment`
  // and no file at all, so they fell outside the question rather than outside the answer:
  // asking the binary is only as good as what you ask it. Enumerating every noun and verb
  // for ANY publishable-content flag also turned up `project item-create` and
  // `item-edit`, which no report has named.
  //
  // These need no new READER: the text is in the command, which is scanned once the gate
  // arms. The gate was the whole gap -- exit 0 having scanned nothing, PRE-EXISTING and
  // identical on main.
  //
  // DELIBERATELY EXCLUDED, both found by the same enumeration and both pinned as controls:
  // `gh secret set -b` stores an ENCRYPTED secret, and refusing it would block the correct
  // remedy for a leaked key -- the cry-wolf failure at its worst. `gh variable set -b`
  // writes repository configuration readable only with write access, not a publication.
  // `--comment` on `gh pr review` is a review MODE and carries no text (the body is in
  // `--body`), which is why the flag is not read as content anywhere: the same spelling is
  // content on one verb and a mode on another, as `-a` already is across nouns.
  pr: ['create', 'edit', 'comment', 'review', 'merge', 'revert', 'close', 'reopen'],
  issue: ['create', 'edit', 'comment', 'close', 'reopen', 'develop'],
  // THE QUESTION WAS NARROWER THAN THE ANSWER FOR THE THIRD TIME [MEASURED 2027-01-01,
  // gh 2.89.0, filed by review]. The first pass asked which subcommands take a content
  // FILE flag; the second asked for the comment/body/notes/message spellings. Neither
  // asked for `--description`, `--readme`, `--homepage` or a bare `--title`, so three
  // nouns that publish text to a public surface were never named. Re-enumerated for ANY
  // flag carrying human-readable text: `label create/edit -d`, `repo create/edit
  // -d/-h`, and `project create/edit/copy`. 7/14 before, 14/14 after, and PRE-EXISTING --
  // main and every commit of this branch fail all seven identically.
  //
  // These publish INLINE, so they need no reader: the text is in the command, which is
  // scanned once the gate arms. Over-detecting is free at the gate, and the positional
  // reader has no entry for these nouns, so a repository or label name is never opened
  // as a path.
  //
  // `project gh` is NOT a verb: it appeared in the enumeration because the noun's help
  // text names the tool, and `gh project gh --help` just prints that help. Checking the
  // binary is what kept a parse artifact of my own script out of this table.
  project: ['item-create', 'item-edit', 'field-create', 'create', 'edit', 'copy'],
  label: ['create', 'edit'],
  repo: ['create', 'edit'],
  // `edit` rewrites the notes of a PUBLISHED release; `upload` adds asset FILES to one.
  // Both were absent while `create` was present — the same sibling-shaped hole this
  // file's header already records twice (release assets unopened beside release notes
  // read; a gist positional branch given no release twin). Third occurrence: the
  // structure, not the entry, is what keeps being wrong.
  release: ['create', 'edit', 'upload'],
  gist: ['create', 'edit'],
  // `gh workflow run` takes `-F key=value` "respecting @ syntax" and `--json` from stdin
  // [read from gh 2.89.0's help], so a dispatch can carry a file's contents to GitHub.
  // MERGED 2027-01-02 from main's #1670, which is the only shape of its twelve this branch
  // did not already cover: measured, main blocks `-F notes=@f.md` and `--field notes=@f.md`
  // here and this branch failed BOTH open. The union matrix is what found it -- the other
  // direction of the same check showed main failing 19 of this branch's 66 probes.
  workflow: ['run'],
  // ENUMERATED FROM gh 2.89.0, NOT FROM A REPORT [MEASURED 2027-01-02]. Asking every noun
  // and verb which FLAGS read standard input turned this up, and no review has named it:
  // `gh agent-task create [<task description>]` publishes a description, and takes it from
  // a file with `-F, --from-file`. The noun was absent here, so the gate never armed and NO
  // reader ran -- and the INLINE spelling proves the gap was the gate, since text on the
  // command line is scanned the moment it arms. PRE-EXISTING: main is identical.
  'agent-task': ['create'],
  api: [],
};

/**
 * gh's own documented aliases, mapped to the verb they mean.
 *
 * ENUMERATED FROM THE BINARY, not from the report that named them [MEASURED 2027-01-01,
 * gh 2.89.0]: every verb in the table above and every noun was asked for its ALIASES
 * section, and `new` is the ONLY alias any of them has -- `gh pr new`, `gh issue new`,
 * `gh release new`, `gh gist new`, all four meaning `create`, with `edit`, `comment`,
 * `review`, `upload` and `api` having none. So this is one entry and not a per-noun
 * table: a table would imply a variation the CLI does not have, and the report named
 * only the shape, never how wide it was.
 *
 * It is a LIST and says so, for the same reason `BODY_FILE_FLAGS` is: there is no rule
 * to discover here, because the aliases are Cobra's and the CLI only states them in its
 * help. A second alias arriving is the event that makes this wrong.
 */
const VERB_ALIASES = { new: 'create' };

/** The HTTP methods that write. GET and HEAD publish nothing. */
const MUTATING_METHOD = /^(POST|PATCH|PUT)$/i;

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

// The same patterns with their leading word-boundary removed, DERIVED rather than
// written out, so a new FORBIDDEN entry cannot quietly miss one. Only `gatherText`
// uses them, and only inside a token that begins with `-`; see the comment there for
// why the boundary is kept everywhere else.
const FORBIDDEN_UNANCHORED = FORBIDDEN
  .filter((f) => f.re.source.startsWith('\\b'))
  .map((f) => new RegExp(f.re.source.slice(2), f.re.flags));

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
// A backslash inside a DOUBLE-quoted run escapes the character after it, so `"say\"x.md"`
// is ONE token bash hands over as `say"x.md`. Matching `[^"]*` ended the run at that inner
// quote and split the token in two, so neither half resolved and the file was never opened
// [MEASURED 2027-01-01; PRE-EXISTING -- every earlier commit splits it the same way]. The
// quote MASK has walked backslashes from the start, so this was the tokenizer and the mask
// disagreeing about the same character. SINGLE quotes take no escapes in bash, so that
// alternative is unchanged.
// A run must CLOSE ON ITS OWN LINE, and a quote that never closes is an ordinary
// character -- which is what the old whitespace-delimited rule did by accident, and what
// keeps an apostrophe in a comment from opening a run that swallows the real flag below
// it. The mask's desync fallback stays the backstop for genuinely unbalanced quotes.
// `\\\n` FIRST, because `.` does not match a newline and `[^\s"']` excludes one, so a word
// carrying a line continuation was SPLIT IN TWO here -- upstream of shellWord, which is why
// teaching that walk the rule was not enough on its own [MEASURED 2027-01-01]. bash deletes
// the pair before word splitting, so `no\<newline>tes.md` is the single word `notes.md`.
// AN ANSI-C RUN PROCESSES BACKSLASH ESCAPES AND A PLAIN SINGLE-QUOTED ONE DOES NOT, AND
// THIS WALK KNEW ONLY THE SECOND [MEASURED 2027-01-01]. bash keeps an ANSI-C run open past
// an escaped quote, so a dollar-quoted value holding one is a single word -- `printf`
// prints `[--title][a' # b][-X][POST]`. Without the first alternative below the word split
// at that quote, a bare `#` became its own token, `isShellBoundary` read it as a comment,
// and the `gh api` invocation was cut before its method and its field file: the gate said
// NOT publishing and no reader ran at all. A REGRESSION of this branch -- main blocks it,
// because main does not scope the invocation -- and the FIFTH fail-open that scoping has
// produced of this shape. Found while probing a mask finding whose own fix was already in:
// `gatherText` read the file correctly while `isPublishing` refused to arm, which is how
// the walk rather than the mask was located. The plain single-quoted alternative is kept
// as it was, because there a backslash really is literal and the run really does close.
/**
 * Every DOUBLE-quoted run in one word, as bash reads them: a backslash escapes the next
 * character, and a single-quoted run is literal, so a double quote inside one opens
 * nothing. Returns the index of each run's opening and closing quote.
 */
function quotedRuns(text) {
  const runs = [];
  let q = null;
  let open = -1;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (q !== "'" && ch === '\\') { i += 1; continue; }
    if (q === null && (ch === '"' || ch === "'")) { q = ch; open = i; continue; }
    if (q !== null && ch === q) {
      if (q === '"') runs.push({ open, close: i });
      q = null;
      open = -1;
    }
  }
  return runs;
}

const TOKEN_RE = /(?:\$(?:\\\n)*'(?:\\[\s\S]|[^'\\\n])*'|"(?:\\[\s\S]|[^"\\\n])*"|'[^'\n]*'|\\[\s\S]|[^\s"']|['"])+/g;

/**
 * A DOUBLE-quoted run holding a command substitution is not a literal string: bash RUNS
 * what is inside it, so a quoted `$(...)` wrapping a gh invocation is a gh invocation.
 * The old tokenizer returned that whole run as ONE token, which no pattern could match,
 * so the gate answered "not publishing" and the hook exited 0 having scanned nothing --
 * on a command with no evasion in it [MEASURED 2027-01-01; PRE-EXISTING, main fails it].
 *
 * SINGLE quotes are left whole, because bash performs no substitution inside them: the
 * text really is a literal there. That asymmetry is the rule bash uses, not a heuristic,
 * which is the distinction this file keeps being punished for blurring.
 *
 * Unlike a body flag fed from a substitution, this content is not an expansion the guard
 * cannot see: the command is right there in the text. Expanding it also lets the
 * positional reader open a substituted path it could not reach before.
 */
/**
 * A token with every backslash-newline removed, plus a map back to the raw offsets.
 *
 * bash deletes that pair EVERYWHERE, double quotes included -- `printf` prints
 * `[--title][ahib]` for `a"$\`+newline+`(echo hi)"b`, and it RUNS the substitution. The
 * caller below tests raw bytes for the substitution marker, so a continuation between
 * the dollar and the paren hid one: the interior was never lifted, the gate never armed,
 * and nothing was scanned at all [MEASURED 2027-01-01, filed by review].
 *
 * `shellWord` learned this rule one commit earlier and this consumer did not, which is
 * this repo's house defect arriving in the fix for its own previous instance. The map is
 * what keeps `starts` honest: the comment mask is indexed against the RAW command, so an
 * offset taken from the stripped copy would point at the wrong character.
 */
/**
 * The index of the first character at or after `i` that bash keeps -- it deletes every
 * backslash-newline pair, so a lookahead that reads the raw next byte is asking a
 * question about the text rather than about the command.
 *
 * THREE consumers ask it: `shellWord`'s dollar lookaheads, the tokenizer's lift of a
 * quoted substitution, and the quote mask's own. Each was written separately and each
 * was wrong in turn -- so it is one function now, and a fourth is a call.
 */
function skipContinuations(s, i) {
  let j = i;
  while (s[j] === '\\' && s[j + 1] === '\n') j += 2;
  return j;
}

function stripContinuations(s) {
  let text = '';
  const at = [];
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === '\\' && s[i + 1] === '\n') { i += 1; continue; }
    at.push(i);
    text += s[i];
  }
  return { text, at };
}

function tokenize(cmd) {
  const out = [];
  /**
   * Which output tokens came from INSIDE a quoted substitution. bash runs that interior
   * as its own command, so an operator there ends the INNER command and says nothing
   * about the outer one -- and this array flattens the two together.
   *
   * A REGRESSION OF THIS BRANCH [MEASURED 2027-01-01, filed by review]. Unwrapping the
   * interior was added so the gate could see a `gh` inside it; `isShellBoundary` was not
   * told the difference, so a `&&` within an ordinary `--template "$(echo a && echo b)"`
   * truncated the `gh api` invocation before its own `-X POST -F body=@file`, and a
   * planted key published at exit 0. main BLOCKS it, because main does not scope the
   * invocation at all -- the scoping exists to stop a GET-like token elsewhere on the
   * line vetoing a real write, which is the SECOND fail-open that scoping has produced
   * of exactly this shape. Only running main told a regression from a standing gap, and
   * the flattering reading was available.
   *
   * Marked rather than dropped: the interior must still ARM the gate, as the whole-token
   * quoted form already does. Only the boundary test changes.
   */
  const inner = new Set();
  let depth = 0;
  let inBacktick = false;
  let arith = 0;
  // Where each output token STARTS in `cmd`. Only the flag-token reader uses it, to skip
  // a token that lies inside a comment -- a word bash never passes to any command.
  const starts = [];
  for (const m of cmd.matchAll(TOKEN_RE)) {
    const t = m[0];
    // A DOUBLE-QUOTED SUBSTITUTION IS A COMMAND WHEREVER IN THE WORD IT SITS [MEASURED
    // 2027-01-01]. This lift required the TOKEN to begin with a double quote and then
    // sliced off its first and last characters, so it only ever saw a word that is one
    // whole quoted run. bash joins a word's runs, so `x"$(gh pr create ... )"y` holds the
    // same command and the gate never armed on it -- and `gatherText` reads the file
    // perfectly well, so the gate was the only thing missing: a one-sided gap where the
    // reader already works. PRE-EXISTING, on main as well, and the longest-standing filed
    // finding on this branch.
    //
    // Generalised rather than given a second case: every double-quoted run IN the word is
    // found with bash's own quoting rules, and any run holding a substitution has its
    // interior lifted. The whole-token spelling is that walk's first run, so it is no
    // longer a separate branch.
    const joined = stripContinuations(t);
    const runs = quotedRuns(joined.text);
    const lift = runs.filter((r) => /\$\(|`/.test(joined.text.slice(r.open + 1, r.close)));
    if (lift.length > 0) {
      for (const r of lift) {
        for (const inn of joined.text.slice(r.open + 1, r.close).matchAll(TOKEN_RE)) {
          const at = r.open + 1 + inn.index;
          inner.add(out.push(inn[0]) - 1);
          starts.push(m.index + (joined.at[at] ?? at));
        }
      }
      // The word itself is ALSO an argument of the outer command unless it is nothing but
      // the one run. Over-detecting at the gate is free -- arming only means the readers
      // run -- and under-detecting is what this entry is about, so the word is kept.
      if (!(lift.length === 1 && lift[0].open === 0 && lift[0].close === joined.text.length - 1)) {
        out.push(t);
        starts.push(m.index);
      }
      continue;
    }
    if (depth > 0 || inBacktick || arith > 0) inner.add(out.length);
    out.push(t);
    starts.push(m.index);
    // bash runs the interior of an UNQUOTED substitution as its own command too, and that
    // interior is NOT one token -- it is already split across the stream, so nothing above
    // lifts or marks it. Accumulate the nesting each word opens and closes, and mark every
    // token that falls inside one. Clamped at 0, because an ordinary subshell wrapper
    // closes a paren this walk never saw open.
    const w = shellWord(t);
    depth = Math.max(0, depth + w.substDelta);
    // Paired, so an odd count flips the state and an even one leaves it. The previous
    // commit carried the dollar-paren form across tokens and said in its own message that
    // backticks were left to the positional rule: this repo's house defect, one commit on,
    // in the fix that named it. An operator inside a backtick substitution ends the INNER
    // command exactly as it does inside the other spelling.
    if (w.backticks % 2 === 1) inBacktick = !inBacktick;
    // AN OPERATOR INSIDE A SPACED ARITHMETIC EXPANSION IS ARITHMETIC, NOT SYNTAX [MEASURED
    // 2027-01-02, gh 2.89.0 and bash, filed by review]. bash resolves `$[1 | 2]` to 3 and
    // hands the content flag after it over unchanged -- printf prints
    // [--title][3][--body-file][f.md] -- and all of `&&`, `||`, `|` and `&` are valid
    // arithmetic there, while `;` is NOT and so cannot run at all. This walk splits words on
    // whitespace, so each of those arrived as a bare token, `isShellBoundary` read it as
    // syntax, and the `gh api` invocation was cut before its method and its field file: a
    // planted key published at exit 0 in FOUR spellings.
    //
    // A REGRESSION against main, which blocks all four because it does not scope the
    // invocation at all -- the FIFTH fail-open that one scoping has produced of this shape,
    // and only running main tells that from a standing gap. The `>` and `<` spellings could
    // never fail: they are not in SHELL_BOUNDARY, so a probe of those alone measures nothing,
    // which is how the first pass here scored 1 fail-open where there were 4. Clamped at 0,
    // because an ordinary `]` in a filename closes a frame this walk never saw open.
    arith = Math.max(0, arith + (w.arithDelta ?? 0));
  }
  out.inner = inner;
  out.starts = starts;
  return out;
}

// bash JOINS adjacent runs into one word, so a token can hold several: `cre"ate"` is the
// word `create`. Stripping one leading and one trailing quote was right only for a token
// that is a single run, and wrong for every joined one. shellWord already walks quotes and
// escapes for the path readers, so there is one rule now instead of two that disagree.
const unquote = (s) => shellWord(s).literal;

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
/**
 * The `gh` token, in the spellings a shell produces. `toks.indexOf('gh')` wanted the
 * token to BE `gh`, which regressed the operator-adjacent fix this PR's own history
 * credits to `8872d9e` [MEASURED 2027-01-01, on the union of both branches' gap lists].
 * A wrapper or an operator is glued to the token by the shell -- `(gh`, `true&&gh`,
 * `true;gh`, a backticked `gh` -- and a path-qualified `/usr/bin/gh` is the same command
 * too: main scored 1/6 on these and refused to read the positional file at all, so a
 * planted key published at exit 0 in five of six spellings.
 *
 * Anchored at the END, with the only legal predecessors being a wrapper character or a
 * path separator, so `though` is not a gh invocation.
 */
const GH_TOKEN = /(?:^|[(`;&|])(?:.*[/\\])?gh(?:\.exe)?$/i;

/**
 * THE SAME ANCHORING MISTAKE AT THE OTHER END OF THE TOKEN [MEASURED 2027-01-01].
 * GH_TOKEN allows a wrapper character only BEFORE the match, so a substitution that
 * RESOLVES to the binary split on whitespace into two tokens and the second, `gh)`,
 * matched nothing: the gate never armed and a planted key published at exit 0 in four
 * spellings -- `$(which gh)`, `$(command -v gh)`, the backticked form and the quoted
 * one. PRE-EXISTING; main fails all four identically.
 *
 * The distinction that makes this fixable, and keeps it apart from the expansion limit
 * the header documents: here the token `gh` is VISIBLE in the command text, so a scanner
 * that declines to run anything can still read it. A shell variable holding the binary,
 * and a name assembled by another command, are NOT visible and stay out of reach of any
 * such scanner -- they are the limit, not an oversight, and the tests pin both directions.
 *
 * Trailing delimiters are cut rather than matched one spelling at a time. Over-cutting is
 * free at the gate: arming only means the readers run, and the noun-and-verb lookup below
 * still has to find a publishing subcommand, so an ordinary `echo $(which gh)` arms
 * nothing. `high)` does not become a gh invocation, because the character before `gh`
 * must still be a wrapper or a path separator.
 */
// THE OPERATOR RUNS WINDOWS, AND THIS MATCHER DID NOT KNOW THE BINARY'S NAME THERE
// [MEASURED 2027-01-01, filed by review, PRE-EXISTING -- main fails both]. It wanted a
// token ending in a literal `gh`, with a path prefix only as `[^\s]*\/`. So `gh.exe` and
// a quoted install path containing spaces matched nothing, the gate called an ordinary
// publish not-publishing, and NO reader ran at all -- the widest failure available here,
// on the one platform `resolveCandidate` exists for. The path part now takes either
// separator and any character, and `.exe` is optional and case-insensitive; the match is
// still anchored at the token's END behind a separator or wrapper, so a word that merely
// ends in `gh` does not arm it. The token is UNQUOTED first, because a quoted path is one
// word to bash and the old `replace` stripped only TRAILING quotes -- sharing a matcher is
// not sharing a view of which spelling reaches it.
// Only the pattern changed. Unquoting the token here was tried and REMOVED: reverting it
// turned ZERO tests red, because the existing trailing-quote strip plus the widened path
// part already read a quoted install path. Count the red assertions -- an addition that
// measures nothing is surface area, not coverage.
/**
 * ANSI-C AND LOCALE QUOTING OF THE BINARY, AND THE GATE DID NOT KNOW EITHER [MEASURED
 * 2027-01-01, filed by review]. `$'gh'` and `$"gh"` are ordinary bash -- printf prints
 * [gh][pr][create] for both -- but the `$` made the token match nothing, so an ordinary
 * publish was judged NOT publishing and no reader ran at all, the widest failure here.
 * PRE-EXISTING: main fails both identically, as does every commit of this branch.
 *
 * `shellWord` cannot answer this one: it does not know ANSI-C quoting, so it returns
 * `$gh` for the first spelling. The rule is bash's own -- a `$` immediately before a
 * quote is part of the QUOTING, not of the word -- so it is stripped with the quotes
 * rather than matched as a prefix. Leading quotes go too, which the path branch already
 * swallowed whenever a separator followed; a word that merely ENDS in gh still fails,
 * because nothing can consume the characters before it, and a test pins that.
 */
const bareBinary = (t) => t.replace(/\$(?=['"])/g, '').replace(/^['"]+/, '').replace(/[)`'"]+$/, '');
const isGhToken = (t) => GH_TOKEN.test(t) || GH_TOKEN.test(bareBinary(t));

/**
 * Whether a token's value does not exist until bash runs it: a command substitution, a
 * backtick, a variable, a braced expansion, the special parameters, arithmetic. The rule is
 * `shellWord`'s, so the four consumers of that walk cannot disagree about it.
 */
function isUnresolved(token) {
  return shellWord(token).expands;
}

/**
 * The publishing nouns a token could be. A name matches itself; an unresolvable expansion
 * could be any of them, and saying so arms the gate rather than letting the command through
 * unread. Everything else is not a noun.
 */
function nounCandidates(tok, rawTok) {
  if (Object.prototype.hasOwnProperty.call(PUBLISHING_SUBCOMMANDS, tok)) return [tok];
  return isUnresolved(rawTok ?? tok) ? Object.keys(PUBLISHING_SUBCOMMANDS) : [];
}

function ghSubcommands(toks, raw = toks) {
  const out = [];
  // WHICH SPELLING THE MATCHER IS HANDED, for the third time on this file [MEASURED
  // 2027-01-01]. The binary was looked up in the UNQUOTED array alone, and `unquote`
  // does not know ANSI-C quoting: it returns `$gh` for `$'gh'`, so the quoting marker
  // the matcher needs was already gone before it looked. Both spellings are tested now
  // -- the unquoted one for a quoted install path, whose quotes `unquote` removes
  // correctly, and the raw one for a marker only it still carries. Fixing `bareBinary`
  // alone left the gate exactly as broken, which is what pointed here.
  const ghAt = toks.findIndex((t, i) => isGhToken(t) || isGhToken(raw[i] ?? t));
  if (ghAt === -1) return out;
  for (let i = ghAt + 1; i < toks.length; i += 1) {
    // A NOUN OR VERB SUPPLIED BY AN EXPANSION NEVER ARMED THE GATE [MEASURED 2027-01-01,
    // filed by review]. bash resolves a substitution, a variable, a braced one and the
    // special parameters before gh ever runs, so `gh pr $(echo create) --body-file <file>`
    // is an ordinary publish -- printf prints [gh][pr][create][--title][t]. The walk looked
    // each token up by NAME, so such a token matched no noun and no verb, the gate called
    // the command not-publishing, and NO READER RAN AT ALL: the widest failure available
    // here. Five spellings, PRE-EXISTING on main and on every commit of this branch.
    //
    // Unlike a content PATH, this needs no expansion resolved. The guard cannot know which
    // verb it is, but it does not have to: over-detecting at the gate is free, because
    // arming only means the readers run, and under-detecting is this entry. So an
    // unresolvable token stands for EVERY candidate in its position -- the fail-CLOSED
    // direction, where a path reader instead refuses (`shellPath` returns null on
    // `expands`) because resolving the literal text would scan the wrong file.
    const nounsHere = nounCandidates(toks[i], raw[i]);
    if (nounsHere.length === 0) continue;
    for (const nounName of nounsHere) {
    // THE VERB WAS "THE FIRST TOKEN THAT IS NOT A FLAG", AND A FLAG'S VALUE IS A TOKEN
    // [MEASURED 2027-01-01, filed by review]. `gh pr -R owner/repo create` -- the
    // spelling gh's own help gives for that flag -- handed `owner/repo` back as the verb,
    // which is in no subcommand's list, so the gate called an ordinary publish
    // not-publishing and NO reader ran at all. Five nouns, both flag spellings, exit 0 on
    // a planted key; PRE-EXISTING, 4/12 identically on main and on the two commits
    // before this one, so it is a standing gap and not a regression of either.
    //
    // Guessing which tokens a flag consumes is the same defect as guessing the
    // subcommand, one argument along: over-detect and a reader is skipped, under-detect
    // and the gate misses. So the question is not asked. gh resolves its command by
    // looking for a SUBCOMMAND NAME among the arguments, skipping flags and their values
    // (verified against the binary: `gh pr -R o/r create --help` prints the same help as
    // `gh pr create --help`, with the bare spelling as the control). This does the same:
    // the verb is the first token that IS one of this noun's publishing verbs.
    //
    // Over-detecting is free HERE and nowhere else: arming only means the readers run,
    // and a command with no content flag then reads nothing and allows. `gh pr list
    // --search create` arms the gate and exits 0, which a control pins -- the cost is a
    // few wasted microseconds, against a gate that saw nothing at all.
    // AND THE SAME GUESS CAME BACK ONE TOKEN ALONG [MEASURED 2027-01-01, filed by
    // review]. Two questions were still being answered by looking at one token at a
    // time. (1) A flag's VALUE was tested as a shell operator, so `gh pr -R ';' create`
    // -- a quoted argument, which bash never treats as syntax -- ENDED the walk, the
    // verb came back null, and the gate called an ordinary publish not-publishing: no
    // reader ran at all, the widest failure available here. (2) The FIRST verb name
    // found was taken as THE verb, so `gh release -R edit create v1 <file>` resolved to
    // `edit` and the positional reader, which looks up `release create`, found nothing
    // and never opened the asset. Four shapes, exit 0 on a planted key, and PRE-EXISTING
    // -- 9/15 identically on main and on every commit of this branch.
    //
    // Both stop being guesses the same way. A delimiter that BEGINS inside quotes is an
    // argument, which is the rule `shellWord` already applies one level down, so the
    // walk is handed the raw tokens as well. And every verb candidate is recorded rather
    // than the first: the gate arms if any of them publishes, and the positional reader
    // finds the pair it is looking for wherever it sits. Over-detecting is free HERE and
    // nowhere else -- arming only means the readers run, and a command with no content
    // flag then reads nothing and allows, which a control pins.
    const verbs = PUBLISHING_SUBCOMMANDS[nounName];
    let found = 0;
    for (let j = i + 1; j < toks.length; j += 1) {
      if (endsCommandAt(toks, raw, j)) break; // a later command's verb is not this one's
      // THE ALIAS IS RESOLVED HERE, AT THE ONE PLACE THE VERB IS RECORDED, AND NOT BY
      // ADDING `new` TO EVERY LIST ABOVE [MEASURED 2027-01-01, filed by review]. Adding
      // it to the lists arms the gate and leaves `POSITIONAL`, which looks up
      // `gist create` and `release create`, finding nothing -- so a gist or release
      // asset would publish after the gate had armed, which is the "one end wired"
      // failure this file records four times and the worse half of it: a gate that arms
      // reads as coverage, so nobody looks again. Normalising instead means all four
      // consumers -- the gate, the positional reader, the `gist edit` scoping of `-a`,
      // and `isApi` -- see the canonical verb and cannot disagree about it.
      //
      // Positionally sound because an alias occupies the same argument slot as the verb
      // it replaces: `gh release new v1 <file>` skips `v1` exactly as `create` does.
      // An unresolvable verb stands for every publishing verb of this noun, so the
      // POSITIONAL reader -- which looks up `gist create` and `release create` -- finds the
      // pair as well. Arming the gate while that reader still skipped would be the "one end
      // wired" failure this file records five times, and its worse half: an armed gate
      // reads as coverage, so nobody looks again. The cost is pinned rather than implied --
      // a READ verb supplied by an expansion now has its positional resolved, so
      // `gh gist $(echo list) <file>` is refused if that file holds a secret.
      if (isUnresolved(raw[j] ?? toks[j])) {
        for (const verb of verbs) {
          out.push({ noun: nounName, verb, nounAt: i, verbAt: j });
          found += 1;
        }
        continue;
      }
      const verb = VERB_ALIASES[toks[j]] ?? toks[j];
      if (verbs.includes(verb)) {
        out.push({ noun: nounName, verb, nounAt: i, verbAt: j });
        found += 1;
      }
    }
    if (found > 0) continue;
    // ONE EXPANSION CAN SUPPLY BOTH THE NOUN AND THE VERB, AND THEN NO VERB TOKEN IS LEFT
    // TO FIND [MEASURED 2027-01-02, filed by review 74]. bash word-splits an unquoted
    // substitution, so `gh $(echo pr create) <flag> <file>` reaches the CLI as the ordinary
    // words `[gh][pr][create][...]` -- printf prints exactly that, and `bash -n` accepts it.
    // The entry above taught this walk that an unresolvable token stands for every NOUN, and
    // separately for every VERB, but each half assumed the OTHER half was a token of its
    // own: with both inside one substitution the verb search found nothing, the walk fell
    // through to `verb: null`, and the gate called an ordinary publish not-publishing -- so
    // NO READER RAN AT ALL, the widest failure available here. PRE-EXISTING: main fails all
    // four spellings, and so does every commit of this branch.
    //
    // Measured, not assumed: `gh $(echo pr) create ...` and `gh pr $(echo create) ...` both
    // ARM, which is what located this -- the gap is exactly the case where one expansion
    // covers both slots. A first attempt read the verb token's cut word instead and moved
    // NOTHING (3/7 before and after); it was reverted rather than left looking like
    // coverage, because the token it wanted is inside the substitution and never reaches
    // this comparison.
    //
    // So where the noun itself is unresolved, every verb of that noun is a candidate too.
    // Over-detecting is free HERE and nowhere else: arming only means the readers run, and
    // a command carrying no content flag then reads nothing and allows. The QUOTED spelling
    // is NOT this shape and must not arm on it -- bash keeps it one word and the CLI answers
    // `unknown command "pr create"`, so it cannot publish; a control pins that it stays 0.
    // KNOWN COST, MEASURED RATHER THAN ARGUED AWAY: the QUOTED spelling arms here too, and
    // bash does not word-split a quoted substitution, so it yields ONE word that the CLI
    // rejects with `unknown command`. That command publishes nothing, so refusing it is a
    // cry-wolf cost -- 0 before this change, 2 after -- and a test pins it so the cost is
    // visible rather than implied.
    //
    // Narrowing the branch to unquoted tokens was WRITTEN AND MEASURED, and it moved
    // NOTHING: the tokenizer lifts a quoted substitution's interior, so by this point the
    // two spellings are indistinguishable here and `bareStart` reads the lifted word either
    // way. It was removed rather than left looking like a distinction it does not make --
    // an addition no assertion can tell apart is surface area. Telling them apart would
    // mean carrying the lift's own quoting through to this walk, which is a change to the
    // tokenizer and its consumers, not to this branch.
    if (isUnresolved(raw[i] ?? toks[i])) {
      for (const verb of verbs) {
        out.push({ noun: nounName, verb, nounAt: i, verbAt: -1 });
      }
      continue;
    }
    // verbAt travels with the verb so the positional reader cannot look it up again and
    // disagree -- the mistake this file already made twice, once with a regex beside a
    // token walk and once with two spellings of the same token list.
    out.push({ noun: nounName, verb: null, nounAt: i, verbAt: -1 });
    }
  }
  return out;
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
function hasMutatingMethod(toks) {
  for (let i = 0; i < toks.length; i += 1) {
    const t = toks[i];
    const joined = /^(?:--method|-[A-Za-z]*X)[=]?(.+)$/.exec(t);
    if (joined && MUTATING_METHOD.test(joined[1])) return true;
    if ((t === '--method' || /^-[A-Za-z]*X$/.test(t)) && MUTATING_METHOD.test(toks[i + 1] ?? '')) {
      return true;
    }
  }
  return false;
}

const SAFE_METHOD = /^(GET|HEAD|OPTIONS)$/i;

/** Where one command ends: bash starts a new one here, and a `#` token starts a comment. */
const SHELL_BOUNDARY = /^(?:&&|\|\||;|\||&|\)|#.*)$/;

/**
 * The tokens belonging to ONE invocation: from its subcommand up to the next shell
 * boundary. Flags do not cross that line -- a `curl -X GET` chained after a gh api call
 * says nothing about the gh api call, and reading the whole line let it speak for one.
 */
/**
 * A token ENDS this invocation only where bash would read it as syntax: quoted, it is an
 * argument. Shared with the verb walk, which had this fixed one commit earlier while this
 * -- its sibling, four lines long, asking the identical question -- kept the old rule.
 *
 * MEASURED 2027-01-01, filed by review: `gh api <path> --template '#x' -X POST -F
 * body=@<file>` is ordinary gh usage, and the quoted `#x` truncated the invocation before
 * its write flags, so the gate saw neither a method nor a content argument and exited 0.
 * A REGRESSION of this branch, not a standing gap -- main blocks all three spellings,
 * because the invocation scoping that truncates is itself something this branch added to
 * stop a GET-like token elsewhere in the line vetoing a real write. Measuring main is what
 * told the two apart.
 *
 * "Adding the instance instead of the rule" is this file's house defect, and this is the
 * fourth time it has recurred after being named -- here one commit after the fix whose
 * rule it needed. A lesson in a header is not a mechanism; one function is.
 */
// A REGRESSION OF THE `unquote` UNIFICATION, filed by review and measured: routing
// unquoting through shellWord means an ESCAPED delimiter now unquotes to a bare operator,
// and this test only asked whether the RAW token began with a QUOTE. So `--template \;`
// -- an ordinary argument bash hands to gh -- ended the invocation, the `gh api` write
// flags after it were never seen, and a planted key published at exit 0. main and the
// commit before block it. Asking for a leading quote was a guess standing in for the
// question shellWord already answers, for the fifth time on this file: a delimiter is
// syntax only where it is neither quoted NOR escaped.
function isShellBoundary(unq, raw) {
  return shellWord(raw ?? unq).bareStart && SHELL_BOUNDARY.test(unq);
}

// Does token `j` end the command being read? `raw.inner` marks tokens lifted out of a
// quoted substitution by tokenize(): bash runs that interior as its OWN command, so an
// operator there ends the INNER command and not this one.
//
// BOTH WALKS ASK THIS, AND ONLY ONE WAS TAUGHT IT [MEASURED 2027-01-01, filed by review].
// invocationTokens learned the rule one commit ago; ghSubcommands, which asks the identical
// question and sits a few lines away, kept the bare test -- so an operator inside a quoted
// substitution written between `gh <noun>` and its verb (which is where gh's own help puts
// `-R owner/repo`) ended the verb search early. The gate then armed on nothing and NO READER
// RAN, the widest failure available here. Adding the instance instead of the rule is this
// repo's house defect, so there is one predicate now and a third caller is a call.
function endsCommandAt(toks, raw, j) {
  const inner = raw.inner ?? new Set();
  return !inner.has(j) && isShellBoundary(toks[j], raw[j]);
}

function invocationTokens(toks, from, raw = toks) {
  const inner = raw.inner ?? new Set();
  const end = toks.findIndex((t, i) => i > from && endsCommandAt(toks, raw, i));
  return toks.slice(from, end === -1 ? toks.length : end);
}

/** An explicit `--method GET`: gh's documented way to send parameters as a query string. */
function hasExplicitSafeMethod(toks) {
  for (let i = 0; i < toks.length; i += 1) {
    const t = toks[i];
    const joined = /^(?:--method|-[A-Za-z]*X)[=]?(.+)$/.exec(t);
    if (joined && SAFE_METHOD.test(joined[1])) return true;
    if ((t === '--method' || /^-[A-Za-z]*X$/.test(t)) && SAFE_METHOD.test(toks[i + 1] ?? '')) {
      return true;
    }
  }
  return false;
}

/**
 * Any argument that gives `gh api` a request body, in the spellings gh documents:
 * the field flags (long, short and clustered) and `--input`. Their mere presence makes
 * the request a publish, with no method flag anywhere in the command.
 */
function hasContentArgument(toks) {
  return toks.some(
    (t) =>
      t === '--input' ||
      t.startsWith('--input=') ||
      t === '--field' ||
      t === '--raw-field' ||
      t.startsWith('--field=') ||
      t.startsWith('--raw-field=') ||
      /^-[A-Za-z]*[fF]$/.test(t) ||
      /^-[A-Za-z]*[fF]=?\S*=/.test(t),
  );
}

function isPublishing(cmd) {
  const raw = tokenize(cmd);
  const toks = raw.map(unquote);
  for (const hit of ghSubcommands(toks, raw)) {
    const { noun, verb } = hit;
    if (noun === 'api') {
      // A METHOD SPELLING IS NOT THE ONLY WAY gh api PUBLISHES [MEASURED 2027-01-01].
      // The gate asked only how the method was SPELT, and `gh api <path> -F body=@f.md`
      // spells none at all: gh's own help says the default method is GET "and POST if
      // any parameters were added", so the publish is implicit in the content flags.
      //
      // Measured against the live CLI rather than read off the help, because the help
      // attaches that switch to request PARAMETERS and leaves `--input` looking like a
      // GET -- so the obvious reading is that `--input` does not publish. It does: with
      // `--input`, and with `-f x=1`, this session's GitHub policy classifies the same
      // endpoint as a WRITE, while the bare path returns its JSON as a GET. That bare
      // path is the negative control, and without it the 403 says nothing at all -- a
      // mistake this file records one level up.
      //
      // So the test is CONTENT, not spelling: an explicit non-mutating method still
      // wins, because `--method GET` is the documented way to send parameters as a
      // query string.
      // THE SAFE-METHOD EXCEPTION IS AN EXCEPTION, AND IT WAS BOTH GLOBAL AND FIRST
      // [MEASURED 2027-01-01, filed by review against the commit that added it]. It
      // scanned EVERY token and ran BEFORE the write checks, so any GET-like token
      // anywhere vetoed a real write: a duplicate `-X GET` after an explicit POST
      // published a planted key at exit 0, where the commit before this one BLOCKED it.
      // A REGRESSION, and it also cancelled this gate's own new content check in three
      // more shapes -- a chained command carrying its own method, and a method named in
      // a trailing comment -- so the veto was losing more than it was meant to win.
      //
      // Two rules, both of them bash's rather than guesses: an exception never precedes
      // the thing it excepts, so a mutating method wins outright; and flags belong to ONE
      // invocation, so the scan stops at a shell boundary or a comment. `gh` itself takes
      // the LAST method flag, which the ordering already honours for the write direction.
      //
      // CONTENT OUTRANKS THE METHOD, which removes the last shape without needing to know
      // whether a flag is real or prose. A GET-like token written inside a field value --
      // `-f title="use -X GET here"` -- is split into bare `-X` and `GET` tokens by the
      // tokenizer, so scoping cannot tell it from an argument, and the fix looked like it
      // needed the quote mask the content readers use. It does not: a safe method and a
      // BODY are not in competition. gh sends a file-backed field on a GET as a query
      // string, which publishes its contents just the same, so content means SCAN.
      //
      // That costs almost nothing in false blocks, which is why it is safe to be blunt
      // here: arming the gate only means the readers run, and on an ordinary
      // `--method GET -f state=open` they find no file, no forbidden value, and exit 0.
      // The exception now applies only where there is no content at all.
      const own = invocationTokens(toks, hit.nounAt, raw);
      if (hasMutatingMethod(own) || hasContentArgument(own)) return true;
      if (hasExplicitSafeMethod(own)) continue;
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
const BODY_FILE_FLAGS = ['--body-file', '--notes-file', '--from-file'];

/**
 * WHICH NAME THE SHELL ACTUALLY HANDED TO `gh`, for a token that may carry its own quotes.
 *
 * This rule was written for the positional reader over four measured rounds, and the `=@`
 * field reader -- which answers the SAME question one argument along -- had none of it.
 * It is one function now, because adding the instance instead of the rule is this file's
 * house defect and a fourth copy of four rounds of corrections is how it recurs.
 *
 * The rule is bash's own, and `shellWord` below is where it lives: a quote character is
 * not part of the value, a backslash protects the character after it, and a delimiter is
 * syntax only where it is neither quoted nor escaped. Cut at the FIRST such delimiter,
 * never from the end: an operator that continues the token leaves the path buried
 * mid-token (`f.md)|cat`).
 */
const SHELL_DELIM = ')`;&|<>';
// Inside DOUBLE quotes bash treats a backslash as an escape ONLY before these; before any
// other character BOTH characters are literal, which is how every Windows path survives
// `"C:\\Users\\x"`. Outside quotes a backslash escapes anything; inside single quotes nothing
// does. Measured against bash, not taken from the manual.
const DQ_ESCAPES = '$`"\\\n';

/**
 * The token as bash would hand it over: its literal value, and where its value would END
 * if a delimiter in it is really syntax.
 *
 * This replaces a `/^["']/` test plus a `split` on delimiter characters, which answered
 * the question by looking at the token's FIRST character and then at every delimiter
 * regardless of context. Measured consequences of that guess, both PRE-EXISTING on main:
 * an ESCAPED delimiter (`f\;.md`, an ordinary file named `f;.md`) was cut to a path that
 * does not exist, so a CLEAN file of that name was REFUSED; and a quote INSIDE a token
 * (`pre"fix.md"`) ended the old `=@` capture early, so the guard resolved a clean `pre`
 * sitting beside the planted `prefix.md` and allowed the publish -- a scan of the wrong
 * file, which reads exactly like a clean scan.
 *
 * Both are the same defect as every other one on this file: a heuristic standing in for a
 * question the shell already answers. A quote character is not part of the value, a
 * backslash protects the character after it, and a delimiter is syntax only where it is
 * neither quoted nor escaped. One walk answers all three, so the cases stop competing.
 */
/**
 * One ANSI-C escape inside a `$'...'` run, starting at `from` (the character AFTER the
 * backslash). Returns the text bash produces and the index just past the escape, or null
 * for an escape bash does not recognise -- there the caller keeps bash's own fallback of
 * dropping the backslash. Every mapping here was read off `printf`, not from memory.
 */
const ANSI_SIMPLE = { a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };
function ansiEscape(token, from) {
  const ch = token[from];
  if (ch === undefined) return null;
  if (Object.prototype.hasOwnProperty.call(ANSI_SIMPLE, ch)) {
    return { text: ANSI_SIMPLE[ch], next: from + 1 };
  }
  const hex = /^x([0-9a-fA-F]{1,2})/.exec(token.slice(from));
  if (hex) return { text: String.fromCharCode(parseInt(hex[1], 16)), next: from + 1 + hex[1].length };
  const uni = /^([uU])([0-9a-fA-F]{1,8})/.exec(token.slice(from));
  if (uni) {
    const max = uni[1] === 'u' ? 4 : 8;
    const digits = uni[2].slice(0, max);
    return { text: String.fromCodePoint(parseInt(digits, 16)), next: from + 1 + digits.length };
  }
  const oct = /^([0-7]{1,3})/.exec(token.slice(from));
  if (oct) return { text: String.fromCharCode(parseInt(oct[1], 8)), next: from + oct[1].length };
  return null;
}

function shellWord(token) {
  let literal = '';
  let cutAt = -1;
  let hasSubst = false;
  // Net change in BARE substitution nesting contributed by this word, for the tokenizer's
  // boundary test. Only `q === null` counts: inside DOUBLE quotes the tokenizer already
  // lifts the interior out and marks it, and inside SINGLE quotes bash substitutes nothing.
  // A word reports its own opens and closes; the running depth, and its clamp, belong to the
  // caller that accumulates them.
  let substDelta = 0;
  let arithDelta = 0;
  let arithOpenAt = -1;
  // Bare backticks in this word. A backtick substitution PAIRS rather than nests, so the
  // caller tracks parity, not depth -- counting it as a depth would make two of them read
  // as nested and leave the state stuck open. Only `q === null` counts, to match how the
  // dollar-paren form is counted: inside double quotes the tokenizer already lifts and
  // marks the interior, and inside single quotes bash substitutes nothing.
  let backticks = 0;
  let q = null;
  // Whether the word's FIRST character was bare -- neither quoted nor escaped. A `;` is
  // syntax; `\;` and `';'` are the argument `;`, and bash hands both to the command.
  let bareStart = null;
  // ANSI-C AND LOCALE QUOTING, WHICH THIS WALK NEVER KNEW [MEASURED 2027-01-01, filed by
  // review]. bash treats `$` before a quote as part of the QUOTING, not of the word:
  // `$'gist'` is the word `gist` and `$"edit"` is `edit` (printf prints
  // [gh][gist][edit][ID][-a][f.md]). This returned `$gist`, so EVERY consumer reading the
  // unquoted array missed it -- the noun, the verb, `isApi`, and the binary itself.
  //
  // The commit before worked around it for the binary ALONE, by testing the raw spelling
  // in the gate. That is this file's "one end wired" defect committed by its own author:
  // the gate then armed on `$'gh' api ... -F body` + marker while `isApi` still said no,
  // so the field reader never ran. PRE-EXISTING in OUTCOME -- main exits 0 on all four
  // shapes too, because its gate does not arm at all -- so not a regression, which only
  // running main could establish.
  //
  // Fixed where the rule belongs, once, so the four consumers cannot disagree again.
  // Inside an ANSI-C run bash also processes backslash escapes, unlike an ordinary
  // single-quoted run, so that difference is tracked rather than flattened.
  let ansiC = false;
  for (let i = 0; i < token.length; i += 1) {
    const ch = token[i];
    // The quote may be a continuation away: bash deletes the pair, so a dollar, a
    // backslash-newline and then a quoted run is still ANSI-C or locale quoting and the
    // word is its contents -- `printf` prints `[--title][a b]`. Reading the raw next byte
    // met the backslash, the run was never opened as quoting, and the word kept a literal
    // dollar: a CLEAN publish was REFUSED in both quote styles [MEASURED 2027-01-01, filed
    // by review]. THIRD dollar lookahead in this one function to need the rule, after the
    // two fixed one commit ago -- the house defect inside the fix for its own previous
    // instance, so all three go through `skipContinuations` now.
    const quoteAt = skipContinuations(token, i + 1);
    if (q === null && ch === '$' && (token[quoteAt] === "'" || token[quoteAt] === '"')) {
      if (bareStart === null) bareStart = false;
      q = token[quoteAt];
      ansiC = q === "'";
      i = quoteAt;
      continue;
    }
    // A LINE CONTINUATION IS REMOVED OUTRIGHT, NOT ESCAPED TO A NEWLINE [MEASURED
    // 2027-01-01, filed by review]. bash deletes `\\` + newline before word splitting, so
    // `--body-file no\\<newline>tes.md` reaches gh as the ordinary `notes.md` -- `printf`
    // prints `[notes.md]`, in both the bare and the double-quoted spelling. This walk took
    // the escape branch and put a literal newline IN the name, so the path did not resolve
    // and a CLEAN publish was REFUSED. Fail-closed, so not a leak, but it is the cry-wolf
    // cost this guard's header warns about: a guard that refuses ordinary commands gets
    // switched off. PRE-EXISTING -- main refuses it identically.
    if (q !== "'" && ch === '\\' && token[i + 1] === '\n') {
      if (bareStart === null) bareStart = false;
      i += 1;
      continue;
    }
    if ((q !== "'" || ansiC) && ch === '\\' && i + 1 < token.length
        && (q !== '"' || DQ_ESCAPES.includes(token[i + 1]))) {
      if (bareStart === null) bareStart = false;
      if (ansiC) {
        // INSIDE AN ANSI-C RUN THE ESCAPE IS DECODED, NOT MERELY STRIPPED [MEASURED
        // 2027-01-01, filed by review]. The commit that taught this walk ANSI-C QUOTING
        // stopped at the quotes: `$'notes\\x2emd'` is the word `notes.md` to bash, and
        // stripping the backslash alone gave `notesx2emd`, so a clean publish was REFUSED.
        // One end wired again -- the quoting half landed and the escaping half did not.
        // These are the spellings `printf` was asked to confirm, hex, octal and unicode
        // included; an unknown escape keeps bash's own behaviour of dropping the
        // backslash, which is what the branch below already did.
        const dec = ansiEscape(token, i + 1);
        if (dec !== null) { literal += dec.text; i = dec.next - 1; continue; }
      }
      literal += token[i + 1]; // escaped: part of the NAME, never syntax
      i += 1;
      continue;
    }
    if (q === null && (ch === '"' || ch === "'")) {
      if (bareStart === null) bareStart = false;
      q = ch;
      continue;
    }
    if (q !== null && ch === q) { q = null; ansiC = false; continue; }
    // A WORD HOLDING AN UNQUOTED SUBSTITUTION HAS NO PATH A SCANNER CAN READ, AND
    // CUTTING AT ONE RESOLVED A DECOY [MEASURED 2027-01-01, filed by review]. bash turns
    // `f`true`.md` into `f.md`; the backtick is in SHELL_DELIM, so the cut was exactly
    // `f`, and a CLEAN file of that name beside the planted one was scanned while gh
    // published the secret -- exit 0 after genuinely reading a file, the wrong-file shape
    // again. The `$(` spelling already failed CLOSED, because its cut resolves to
    // nothing; that difference is luck, not coverage. A substitution's value does not
    // exist until bash runs, so no non-executing scanner can ever read it: the cut is
    // withheld and the word fails closed, which is the documented direction here. A bare
    // `)` does NOT set this, so a subshell-wrapped positional still resolves.
    // A BACKTICK IS PAIRED, AND TREATING EVERY ONE AS AN OPENER BROKE THREE OLD PROBES
    // [MEASURED 2027-01-01]. An unpaired TRAILING backtick is the CLOSER of a
    // substitution wrapping the whole command -- a gist-create invocation wrapped in backticks
    // hands the path token as the name plus a delimiter -- so withholding the cut there
    // lost the path entirely and a planted key published at exit 0, in three shapes that
    // had been green for commits. It opens a substitution INSIDE this word only when a
    // partner follows it in the same word; `$(` needs no such test, since it only ever
    // opens one. Caught by probes written for other shapes: the sweep rule earning its
    // keep for the second time on this file.
    //
    // CORRECTED 2027-01-01, by review, against the commit above: "a partner in the same
    // WORD" is the wrong test, because a substitution whose body contains a SPACE has its
    // partner in a later token -- `f` + backticks around `echo x` + `.md` is one word to
    // bash (printf prints [fx.md]) and two tokens to this tokenizer. No token then held a
    // pair, so the cut ran, the path became a bare `f`, and a clean decoy of that name
    // beside the planted file was scanned: the publish was ALLOWED.
    //
    // A REGRESSION of that commit in the direction that matters. main REFUSES the flag
    // spelling -- a false block, because it withholds the cut and the unresolvable path
    // then fails closed -- while this branch allowed it. Measured both ways rather than
    // assumed: calling it a standing gap would have been the flattering reading.
    //
    // The test that holds is POSITIONAL, not about pairing at all. A backtick at the very
    // END of a token is the closer of a substitution wrapping the command, which is the
    // shape the commit above was written for. A backtick ANYWHERE ELSE opens one, whether
    // or not its partner landed in this token, and an unresolvable substitution is the
    // documented expansion limit: fail CLOSED, which is where main sat.
    // A SUBSTITUTION INSIDE DOUBLE QUOTES IS STILL A SUBSTITUTION. This asked
    // `q === null`, so an expansion inside a double-quoted run was never flagged at all.
    // bash expands inside double quotes and takes a single-quoted run literally, and an
    // ANSI-C run likewise, so the test is whether we are inside a SINGLE-quoted run.
    //
    // This half and the refusal in `shellPath` are one fix: measured separately, each is
    // a no-op -- detecting the expansion without refusing still resolved the literal, and
    // refusing without detecting it never fired. That is this file's "one end wired"
    // shape, caught here by measuring each half instead of shipping it.
    //
    // The CUT below keeps `q === null`, because a delimiter inside quotes is part of the
    // name -- measured separately four rounds earlier and unchanged.
    // Also a continuation away. This is the test that actually MARKS a command
    // substitution, and the previous commit fixed the two dollar tests below it and not
    // this one -- so a continued arithmetic expansion was called a plain name, its literal
    // text resolved, and a clean decoy of exactly that name beside the real file was
    // scanned while gh published the secret. The plain spelling blocks, which located it.
    if (q !== "'" && ((ch === '`' && i !== token.length - 1)
        || (ch === '$' && token[skipContinuations(token, i + 1)] === '('))) hasSubst = true;
    // A PARAMETER EXPANSION IS AN EXPANSION TOO, AND ONLY COMMAND SUBSTITUTION WAS MARKED
    // [MEASURED 2027-01-01]. bash resolves these at run time, so the word has no name a
    // scanner can read: the PID, a named variable, a braced one, a positional and the
    // special parameters. Unmarked, the word unquoted to its LITERAL text, and a clean file
    // of exactly that name beside the real one was scanned while gh published elsewhere --
    // exit 0 after genuinely reading a file.
    //
    // This also CORRECTS a refutation recorded in CLAUDE.md. `$VAR` and `${VAR}` were filed
    // earlier and measured as refusing; they refuse only because the literal text does not
    // usually name a file, which is luck rather than coverage. With a decoy present at that
    // name all four spellings resolved it. PRE-EXISTING: main does the same.
    //
    // Inside SINGLE quotes bash expands nothing, and that includes an ANSI-C run, so those
    // names stay literal and are still read -- the control that decides this fix.
    //
    // `[` IS IN THIS CLASS BECAUSE `$[expr]` IS AN EXPANSION TOO [MEASURED 2027-01-01, gh
    // 2.89.0 and bash, filed by review]. It is the deprecated arithmetic form and bash
    // still resolves it -- `printf` prints `[--body-file][2.md]` for `$[1+1].md` -- so the
    // word has no name a scanner can read. Left out, the literal text was resolved and a
    // clean decoy of exactly that name was scanned while gh published the real file: the
    // wrong-file shape, exit 0 after genuinely reading something. The entry above
    // enumerated the expansions a dollar can begin and missed this one, which is the same
    // defect it records one spelling along. PRE-EXISTING -- main and every commit of this
    // branch fail it identically.
    // THE LOOKAHEAD READ THE RAW BYTE, AND A CONTINUATION IS NOT A BYTE BASH KEEPS
    // [MEASURED 2027-01-01, filed by review]. bash deletes a backslash-newline outright,
    // so `$\<newline>V.md` is the expansion `$V.md` -- `printf` prints `[--body-file]
    // [zz.md]`. This walk already deletes the pair a few lines up, but both dollar tests
    // peeked at `token[i + 1]`, met the backslash, and called the word a plain name: the
    // literal text was resolved and a CLEAN decoy of that name beside the real file was
    // scanned. The rule is the one the walk already applies; it simply had not reached
    // the two places that look FORWARD rather than consume.
    //
    // A REGRESSION of this branch in outcome, and only running main says so: main cannot
    // resolve that literal at all, so it fails CLOSED, while the continuation handling
    // added here made the name resolvable. 7/10 before on every commit of this branch,
    // against main's 9/10; 10/10 after.
    const after = token[skipContinuations(token, i + 1)] ?? '';
    if ((q === null || q === '"') && ch === '$'
        && /[A-Za-z0-9_{[$!?*@#-]/.test(after)) hasSubst = true;
    if (q === null && ch === '$' && after === '(') substDelta += 1;
    else if (q === null && ch === ')') substDelta -= 1;
    // `$[` opens bash's deprecated ARITHMETIC expansion, and the operators inside it are
    // arithmetic rather than shell syntax. Same shape as the substitution frame above, so it
    // is accumulated the same way rather than given a rule of its own -- two rules answering
    // one question is this file's house defect. Unlike `$(`, brackets NEST inside it.
    if (q === null && ch === '$' && after === '[') {
      arithDelta += 1;
      arithOpenAt = skipContinuations(token, i + 1);
    } else if (q === null && ch === '[' && i !== arithOpenAt && arithDelta > 0) {
      // INSIDE an arithmetic expansion a `[` opens an ARRAY SUBSCRIPT, whose `]` closes the
      // subscript and not the expansion: `$[a[0] | 1]` is ONE expansion and its `|` is
      // arithmetic. Counting every `]` as a closer ended the frame a token early, so the
      // operator was read as shell syntax and the gh api invocation was cut before its write
      // flags [MEASURED 2027-01-02]. The `[` that `$[` itself consumed is not a subscript.
      arithDelta += 1;
    } else if (q === null && ch === ']' && arithDelta > 0) arithDelta -= 1;
    if (q === null && ch === '`') backticks += 1;
    if (q === null && cutAt === -1 && SHELL_DELIM.includes(ch)) cutAt = literal.length;
    if (bareStart === null) bareStart = true;
    literal += ch;
  }
  return {
    literal,
    cut: hasSubst || cutAt === -1 ? literal : literal.slice(0, cutAt),
    bareStart: bareStart === true,
    arithDelta,
    // A WORD HOLDING AN EXPANSION HAS NO NAME A SCANNER CAN READ, AND RESOLVING ITS
    // LITERAL TEXT SCANNED A DECOY [MEASURED 2027-01-01, filed by review]. bash joins the
    // runs and expands, so `f` + a double-quoted substitution + `.md` is the single word
    // `fx.md` (printf prints [fx.md]); this walk unquoted it to the literal text, a CLEAN
    // file of exactly that name existed beside the planted one, and it was scanned while
    // gh published the secret -- exit 0 after genuinely reading a file.
    //
    // A REGRESSION of this branch in the direction that matters: main REFUSES that
    // command, by failing closed on a name it cannot resolve, and this branch ALLOWED it.
    // Only running main separates those, and the flattering reading was available.
    //
    // The intent was always to fail closed here; it held only because the literal text
    // does not usually name a real file. That is luck, not coverage -- the same sentence
    // this header already writes about the `$(` spelling -- so PATH readers now refuse
    // such a word outright instead of resolving it. This says nothing about an inline
    // VALUE holding an expansion, which stays as it is: refusing those would refuse
    // `--body "$(date)"`, and the header reserves that decision.
    expands: hasSubst,
    substDelta,
    backticks,
  };
}

function shellPath(token, splitAt = null, after = null) {
  const word = shellWord(token);
  // null, not a name: the caller must refuse rather than resolve. Distinct from '', which
  // means "no field here" and is a caller's business.
  if (word.expands) return null;
  let { literal, cut } = word;
  // `after` lets a caller pass the WHOLE word and name the marker the path follows, so
  // the quote and escape rules are applied to the word bash actually built rather than to
  // a regex slice of the raw text. When the cut falls before the marker, gh received no
  // field at all, so there is nothing to prefer and the literal stands alone.
  if (after) {
    const tail = (s) => {
      const i = s.indexOf(after);
      return i === -1 ? null : s.slice(i + after.length);
    };
    const l = tail(literal);
    if (l === null) return '';
    literal = l;
    cut = tail(cut) ?? l;
  }
  if (splitAt) {
    literal = literal.split(splitAt)[0] ?? '';
    cut = cut.split(splitAt)[0] ?? '';
  }
  // No unquoted, unescaped delimiter: there is nothing to cut, which is what makes the
  // quoted and escaped cases correct without a rule of their own. Otherwise prefer the
  // cut -- that is the word gh received -- and keep the literal as a fallback for when
  // the cut resolves to nothing, where it can only add coverage.
  if (cut === literal) return literal;
  return resolveCandidate(cut).kind === 'absent' ? literal : cut;
}

function gatherText(cmd) {
  const parts = [cmd];
  const notes = [];

  // The command as BASH words, which is the only representation that shows a flag the
  // shell assembles from escaped or quoted runs. `readFlagTokens` below is its only
  // consumer; every regex reader keeps reading the raw text.
  const rawTokens = tokenize(cmd);
  const unqTokens = rawTokens.map(unquote);
  const tokenStart = rawTokens.starts ?? [];

  /** Add one named file's contents to the scanned text, or record why we could not. */
  // The names that all mean "this process's standard input". ADDED 2027-01-01 after the
  // dash-only refusal below was measured against them: each RESOLVED as an ordinary file
  // and read EMPTY — this process's own stdin is the spent JSON payload — so the guard
  // saw a clean body and allowed the publish. An absence read as a clean reading is the
  // defect LESSONS rule 5 names, and it is the worst possible failure for this file.
  const STDIN_NAMES = new Set(['-', '/dev/stdin', '/dev/fd/0', '/proc/self/fd/0']);

  const readInto = (label, raw) => {
    if (raw === null) {
      // The word holds an expansion bash resolves and this hook cannot: there is no name
      // to open, so refuse. Reading its literal text scanned a decoy -- see `shellWord`.
      notes.push(`${label} names a shell expansion this hook cannot resolve`);
      return;
    }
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
  // ONE WALK DECIDES THIS, NOT A SECOND REGEX [MEASURED 2027-01-01]. `/\bgh\s+api\b/`
  // wanted `api` to follow `gh` immediately, so a global flag between them -- which is
  // where gh's own help puts `-R owner/repo` -- left the READER saying "not an api call"
  // while the token-based GATE said it was: the call was judged publishing and its
  // `--input` file was never opened, at exit 0. The same disagreement this file has now
  // recorded three times, each time between a token walk and a regex over raw text, and
  // each time fixed by deleting the regex rather than by teaching it one more spelling.
  //
  // Prose is still safe: a mention inside a quoted value stays ONE token, which cannot
  // end in `gh`, so it never matches.
  // Which commands read a FIELD's `@file`, not which command is `api`. gh's help for
  // `gh workflow run` says its `-F, --field` respects @ syntax "(see gh help api)", and
  // workflow inputs are shown on the run, so on a public repository they are published.
  // MERGED 2027-01-02: adding the table row alone did NOT close those two shapes, because
  // the field reader sat behind this gate -- the one-end-wired shape this file records,
  // caught here by re-running the probe after the row rather than by assuming.
  const AT_FILE_FIELDS = new Set(['api', 'workflow']);
  const isApi = ghSubcommands(tokenize(cmd).map(unquote)).some((c) => AT_FILE_FIELDS.has(c.noun));

  // A flag INSIDE a quoted run is prose, not a flag. MERGED 2027-01-01 from the parallel
  // fix for this same report: matching the raw command meant that merely WRITING about a
  // flag carried it, so a body whose TEXT named one read the following word as a path,
  // failed to resolve it, and refused a clean publish. Measured: exit 2 on prose with no
  // file anywhere -- and again while merging, when this very patch was refused because
  // its own comments mention the flag. That is the cry-wolf failure this file's header
  // warns about, and it would have refused the pull request documenting the change.
  //
  // The filter is by POSITION, not a re-parse: the same matches as before, minus those
  // whose flag BEGINS inside a quoted run. A quoted VALUE is untouched, because the flag
  // itself sits outside the quotes. Escapes are honoured, so a quoted run containing an
  // escaped quote ends where bash ends it and a real flag after it is still seen -- the
  // case that made the raw match worth keeping in the first place.
  // Two things this scan must get right, both found by MEASURING it rather than reading
  // it, and both failing OPEN when wrong -- which is why neither is left to judgement:
  //
  //   - An unquoted `#` that starts a word begins a COMMENT. Without this, the
  //     apostrophe in `# don't` opened a quoted run that swallowed the rest of the
  //     command, and a real flag after it was skipped as prose. That regression was
  //     introduced by this very filter and caught by the shape list; the raw match it
  //     replaces was immune only because it ignored quoting altogether.
  //   - A scan that ENDS inside an unterminated quote has lost sync with bash. Every
  //     divergence between a hand-written quote scanner and a shell found on this file
  //     so far ends exactly that way, so rather than guess, the mask is discarded and
  //     every match is read -- i.e. the older, broader behaviour, which fails CLOSED.
  //     The next divergence does not need to be named in advance to be caught.
  const { mask: inQuotes, starts: quoteStarts, comments: inComment } = (() => {
    const mask = new Uint8Array(cmd.length);
    const starts = new Uint8Array(cmd.length); // 1 = a quoted run's content begins here
    // COMMENT TEXT ALONE, reported apart from `mask` because the two have different
    // consumers and one of them cannot use the other's answer. `mask` mixes comments with
    // quoted runs, which a reader must still read; a comment's words are never passed to
    // any command at all. The token reader below needs exactly this half.
    const comments = new Uint8Array(cmd.length);
    let q = null;
    let runAt = -1;
    // Index of the character just after an escaped one: that character is part of the
    // word, so a separator test must not read it as a word boundary.
    let afterEsc = -1;
    // Whether the open single-quote run is ANSI-C (`$'...'`). bash processes backslash
    // escapes there and NOT in a plain `'...'`, so the two cannot share one test.
    let ansiQ = false;
    const subs = []; // open substitutions inside double quotes, innermost last
    // A `#` INSIDE `${...}` IS NOT A COMMENT [MEASURED 2027-01-01, filed by review]. bash
    // parses a parameter expansion there, where `#` is an operator (`${#x}`, `${x#pat}`)
    // or a literal in a pattern, and only `}` ends it: `x="q #z"; printf "[%s]\n" --title
    // ${x#* #} --body-file f.md` prints `[--title][z][--body-file][f.md]`, so the flag
    // after it is an ordinary flag. The comment rule below fired on the `#` that follows a
    // space inside the braces, masked to end of line, and dropped that real content flag --
    // exit 0 on a planted key, in both flag spellings.
    //
    // A REGRESSION OF THIS BRANCH, and only running main says so: main carries NO comment
    // mask at all, so it reads every match and blocks both shapes. The mask exists to stop
    // a flag written in a comment being read as real, which was a measured false block --
    // so this is the cost of that feature, not a gap that was always there. Calling it
    // pre-existing was the flattering reading and was available.
    let braceDepth = 0;
    for (let i = 0; i < cmd.length; i++) {
      const ch = cmd[i];
      if ((q !== "'" || ansiQ) && ch === '\\') {
        // AN ESCAPED CHARACTER IS PART OF THE WORD, AND MASKING IT AS PROSE HID A REAL
        // FLAG [MEASURED 2027-01-01, filed by review]. bash drops a backslash before an
        // ordinary character, so `\\--body-file f.md` is the flag `--body-file` -- printf
        // prints `[--body-file][f.md]`. This marked BOTH characters as prose, so the
        // reader's match began on a masked index, was filtered out as text, and a planted
        // key published at exit 0. main blocks it, by failing CLOSED on a path it cannot
        // resolve rather than by reading the right file, so this is a REGRESSION of the
        // commit that added the prose filter. The backslash itself is still masked: it is
        // syntax, not a flag character, and leaving it masked keeps a match from starting
        // there. Fifth time a matcher here was anchored to the author's spelling instead
        // of to what the shell produces.
        mask[i] = 1;
        if (i + 1 < cmd.length) { i += 1; afterEsc = i + 1; }
        continue;
      }
      // A SUBSTITUTION INSIDE DOUBLE QUOTES IS A COMMAND, NOT PROSE, and this mask called
      // it prose [MEASURED 2027-01-01, filed by review]. The tokenizer was taught that
      // asymmetry two commits back and the mask was not, so the gate armed on a quoted
      // `$(gh ... --body-file <file>)` while every flag reader skipped the interior as
      // prose and the hook exited 0 having scanned nothing -- the POSITIONAL reader works
      // there, because it reads tokens rather than the raw text, so one half of that fix
      // was wired and the other was not. LESSONS rule 2: one wired end turns a uniform
      // gap into false coverage. INCOMPLETE FIX, not a regression -- the flag shapes fail
      // open identically on the commit before the tokenizer change, measured both ways.
      //
      // Single quotes stay masked, because bash performs no substitution inside them.
      // That is bash's own rule, which is why it keeps the literal case correct rather
      // than merely safer -- the same sentence the tokenizer carries.
      // UNMASKING BY JUMPING OVER THE INTERIOR LEFT IT UNREAD IN A DIFFERENT WAY
      // [MEASURED 2027-01-01, filed by review against the commit above]. A forward scan to
      // the closing delimiter marks the interior not-prose but records nothing INSIDE it,
      // and the readers need more than one bit: `starts` is how they tell `"--body-file"
      // path` (the flag begins a quoted run) from a flag merely written inside prose. With
      // no run recorded, a flag quoted as its own argument inside the substitution matched
      // neither spelling and its file was never opened. INCOMPLETE FIX, not a regression:
      // 1/10 on main, 3/10 before the unmask, 4/10 with it, 7/10 with the path rule, 10/10
      // here -- monotonic, so each round improved and none went backwards.
      //
      // So the interior is SCANNED AS A COMMAND rather than skipped: the quote state is
      // pushed, scanning continues with no quote open, and the state is restored at the
      // matching delimiter. Inner quoted runs then get their `starts` like any other, and
      // an inner comment is masked like any other. That also fixes the depth scan's own
      // blind spot for free -- it counted parens without knowing about quotes, so a `)`
      // inside an inner quoted argument ended the substitution early. Here the closing
      // delimiter is only recognised while no inner quote is open, which is bash's rule.
      // The paren may be a continuation away: bash deletes the pair, so this IS `$(`.
      // Without this the interior stayed masked as prose, every flag reader skipped it,
      // and a publishing command written inside one published unscanned. The tokenizer
      // had the same raw-byte test, and fixing only that one left this reader behind --
      // the half-wired shape this file records, caught by a probe rather than by review.
      if (q === '"' && ch === '$' && cmd[skipContinuations(cmd, i + 1)] === '(') {
        const open = skipContinuations(cmd, i + 1);
        for (let k = i; k <= open; k += 1) mask[k] = 1;
        subs.push({ restore: q, kind: 'paren', depth: 1 });
        q = null; i = open; continue;
      }
      if (q === '"' && ch === '`') {
        mask[i] = 1;
        subs.push({ restore: q, kind: 'tick' });
        q = null; continue;
      }
      if (q === null && subs.length > 0) {
        const top = subs[subs.length - 1];
        if (top.kind === 'tick') {
          if (ch === '`') { mask[i] = 1; q = top.restore; subs.pop(); continue; }
        } else if (ch === '$' && cmd[i + 1] === '{') {
          // A `)` INSIDE `${...}` IS NOT THIS SUBSTITUTION'S CLOSER [MEASURED 2027-01-01,
          // filed by review]. `${y:-)}` is a parameter expansion whose `)` is the default
          // VALUE, so counting it closed the substitution early, put everything after it
          // back inside the quoted run, and masked a real content flag as prose -- a
          // planted key published at exit 0 while the guard reported a clean command.
          //
          // The brace counter a commit earlier added for COMMENTS cannot serve here: it
          // runs further down the loop, and a `$` met inside a substitution never reaches
          // it. So the depth belongs to the FRAME, which is also what makes nesting work.
          top.brace = (top.brace ?? 0) + 1;
          i += 1;
          continue;
        } else if (ch === '}' && (top.brace ?? 0) > 0) {
          top.brace -= 1;
          continue;
        } else if (ch === '(') {
          top.depth += 1;
        } else if (ch === ')' && (top.brace ?? 0) === 0) {
          top.depth -= 1;
          if (top.depth === 0) { mask[i] = 1; q = top.restore; subs.pop(); continue; }
        }
      }
      if (q) {
        mask[i] = 1;
        if (i === runAt) starts[i] = 1;
        if (ch === q) { q = null; ansiQ = false; }
        continue;
      }
      // ANSI-C AND LOCALE QUOTING, WHICH THIS MASK NEVER KNEW [MEASURED 2027-01-01, filed
      // by review]. `shellWord` learned this rule two commits ago and the mask did not, so
      // the two walks disagreed about one character: inside `$'...'` bash processes
      // backslash escapes, so `$'a\' # b'` is the single word `a' # b` and the flag after
      // it is ORDINARY -- `printf` prints `[--title][a' # b][--body-file][f.md]`. Reading
      // it as a plain single-quoted run closed the run at the escaped quote, the `#` that
      // followed opened a comment, and a real content flag was masked away: a planted key
      // published at **exit 0** in both flag spellings.
      //
      // A REGRESSION OF THIS BRANCH, and measuring main is what says so: main BLOCKS both,
      // because main carries no comment mask and reads every match -- while failing the
      // plain-quote control this branch passes, which is the false block the mask was added
      // to remove. **Second leak out of that same feature**, after the `${...}` one, and the
      // same trade each time: a fix for a cry-wolf failure opens a hole of its own unless it
      // models the shell rather than the spelling in front of it.
      // `$$` IS THE PID, NOT A QUOTE PREFIX [MEASURED 2027-01-01, filed by review]. bash
      // consumes both characters as the special parameter, so the quote after them opens a
      // PLAIN run where a backslash does not escape: `$$'a\' # b'` is the word `<pid>a\`
      // and the ` # ` after it starts a real COMMENT, so bash passes NO later flag at all --
      // `printf` prints `[--title][<pid>a\]` and nothing else. Reading that quote as ANSI-C
      // held the run open past the escape, left the comment unmasked, and a flag the shell
      // never passes was read as real: a clean publish REFUSED, in both flag spellings.
      //
      // A REGRESSION of the commit that taught this mask ANSI-C quoting -- the commit before
      // it allows both. main refuses them too, by its own different mechanism (it has no
      // comment mask and reads every match), so measuring only main would have called this
      // pre-existing. THIRD cost out of this one feature, after the `${...}` leak and the
      // ANSI-C one: every time, from modelling the spelling in front of the author rather
      // than what bash consumes.
      if (ch === '$' && cmd[i + 1] === '$') { i += 1; continue; }
      // FOURTH COST OUT OF THIS ONE FEATURE, and the quote may be a CONTINUATION away
      // [MEASURED 2027-01-01, filed by review]. bash deletes a backslash-newline before
      // anything else, so a dollar, a continuation and a quoted run is still ANSI-C or
      // locale quoting: `printf` prints the same word with the pair and without it. The
      // raw-byte lookahead met the backslash, the run was never opened as ANSI-C, so it
      // closed at an ESCAPED quote, the `#` after it was read as a comment, and a real
      // content flag further along the line was masked away -- a planted key published at
      // exit 0. `shellWord` learned this rule one commit ago and the mask is a separate
      // walk: WHICH REPRESENTATION each consumer reads, for the fifth time on this file.
      const quoteAt = skipContinuations(cmd, i + 1);
      if (ch === '$' && (cmd[quoteAt] === "'" || cmd[quoteAt] === '"')) {
        for (let k = i; k <= quoteAt; k += 1) mask[k] = 1;
        i = quoteAt;
        q = cmd[i];
        ansiQ = q === "'";
        mask[i] = 1;
        runAt = i + 1;
        continue;
      }
      if (ch === '"' || ch === "'") { q = ch; mask[i] = 1; runAt = i + 1; continue; }
      // `x\ #y` is ONE word, so its `#` opens no comment -- measured against bash, which
      // prints `[x #y]`. Reading only the PREVIOUS CHARACTER saw a space and masked the
      // rest of the line, dropping a real content flag after it: exit 0 on a planted key,
      // where main blocks. The separator has to be bare, which is the same rule the
      // boundary test above just had to learn.
      // BASH'S WORD SEPARATORS, NOT JAVASCRIPT'S `\s` [MEASURED 2027-01-01, filed by
      // review]. JS `\s` matches a non-breaking space, a form feed and U+FEFF; bash
      // splits on space, tab and newline alone, so `x\u00a0#y` is ONE word -- `printf`
      // prints `[x #y]` -- and its `#` opens no comment. Masking from there dropped the
      // real content flag after it: exit 0 on a planted key. PRE-EXISTING since the
      // comment mask arrived; main fails CLOSED here instead, refusing the clean
      // publish, so this branch traded a false block for a leak on one valid character.
      // Fourth time a matcher has been anchored to the author's idea of a separator
      // rather than to what the shell produces.
      // `|` AND `(` ARE NOT ALWAYS OPERATORS, AND INSIDE `[[ =~ ]]` THEY ARE REGEX
      // [MEASURED 2027-01-01, filed by review]. A `#` after either was read as opening a
      // comment, which masked to end of line and dropped a real content flag further
      // along the SAME line: exit 0 on a planted key, in both spellings, where main
      // blocks. bash's own word separators are space, tab and newline; `;` and `&`
      // unambiguously end a command wherever they are unquoted. After a genuine pipe a
      // `#` really does begin a comment, so dropping `|` and `(` costs the mask that
      // case -- it now reads such a comment's text as real, which is the fail-CLOSED
      // direction this guard documents and the direction main takes here.
      // Tracked here, where the quote branches above have already `continue`d, so a `${`
      // inside quotes is never counted -- inside a quoted run a `#` cannot open a comment
      // anyway. Depth, not a flag, because `${x:-${y}}` nests. The interior is left
      // UNMASKED on purpose: bash expands it, so a content flag written there is read as
      // real, which is the fail-CLOSED direction this guard documents.
      // Also a continuation away, and measured separately: the first probe of this used a
      // braced expansion with no space before its `#`, where no comment can open whatever
      // the mask does, so it reported the shape as absent. It is not.
      if (q === null && ch === '$') {
        const braceAt = skipContinuations(cmd, i + 1);
        if (cmd[braceAt] === '{') { braceDepth += 1; i = braceAt; continue; }
      }
      if (q === null && braceDepth > 0 && ch === '}') { braceDepth -= 1; continue; }
      if (ch === '#' && braceDepth === 0
          && (i === 0 || (i !== afterEsc && / |\t|\n|[;&]/.test(cmd[i - 1])))) {
        const nl = cmd.indexOf('\n', i);
        const end = nl === -1 ? cmd.length : nl;
        // a flag written in a comment is not used
        for (; i < end; i++) { mask[i] = 1; comments[i] = 1; }
        continue;
      }
    }
    // Unterminated: out of sync with bash, so discard BOTH and read every match. An
    // unterminated SUBSTITUTION counts too -- the scan ended inside one, so everything
    // after it was attributed to the wrong nesting level, which is the same loss of sync
    // as an unclosed quote and takes the same older, broader, fail-CLOSED behaviour.
    const desynced = q !== null || subs.length > 0;
    // `comments` survives a desync: losing quote sync says nothing about where a comment
    // began, and blanking it would hand the token reader a comment's words as arguments.
    return desynced
      ? { mask: new Uint8Array(cmd.length), starts, comments }
      : { mask, starts, comments };
  })();

  // ONE reader for "a flag whose value is a path", shared by every content flag below.
  //
  // IT WAS WRITTEN TWICE, AND THE SECOND COPY DID NOT GET THE QUOTED-FLAG FIX [MEASURED
  // 2027-01-01, filed by review]. That fix landed on `--body-file` / `--notes-file` while `--input`, three
  // lines from the end of this same function, kept the older regex -- so a quoted `--input`
  // followed by a path, ordinary quoting with no evasion in it, published a planted key
  // at exit 0 in BOTH quote styles, while the bare spelling blocked as the control.
  // ADDING THE INSTANCE INSTEAD OF THE RULE IS THIS FILE'S HOUSE DEFECT, named twice in
  // this header already, and it recurred one commit after the fix it describes. There is
  // now one reader: a new content flag is a CALL, not a copy.
  //
  // The report that named `-F ... =@path` alongside it was HALF RIGHT, and measurement is
  // what separated the halves: that reader matches the `=@` MARKER rather than the flag,
  // so quoting the flag cannot hide it. Both spellings blocked, before and after. A fix
  // there would have been a change with no defect under it.
  // A LINE CONTINUATION SEPARATES A FLAG FROM ITS VALUE, AND THE GAP DID NOT KNOW IT
  // [MEASURED 2027-01-01, filed by review]. bash removes `\\` + newline outright, so a
  // flag continued onto the next line reaches gh as the ordinary pair -- printf proves
  // it. The gap wanted `[=\\s]+`, which the backslash is not, so the reader matched
  // nothing and a planted key published at exit 0. A REGRESSION: main blocks it, by
  // failing CLOSED. The default now accepts the continuation as the separator it is.
  const readFlagValue = (flag, label = flag, gap = '(?:[=\\s]|\\\\\\n)+', skip = null) => {
    // WHETHER A QUOTE AFTER THE FLAG BELONGS TO THE FLAG OR TO THE VALUE IS DECIDED BY
    // WHERE THE QUOTED RUN BEGINS, not by what follows the quote. Three attempts, two of
    // them measured fail-opens, all because that question was answered from the wrong
    // evidence [2027-01-01]:
    //   - consume it always -> `-F"my notes.md"` lost the value's own opening quote, the
    //     value matched only to the space, and a CLEAN file was refused (false block);
    //   - consume it when a space or `=` follows -> `-F" p.md"` read the quote as the
    //     flag's closer and ate the leading space, so the guard resolved `p.md` while gh
    //     published ` p.md`. With a clean decoy beside it that is exit 0 on a planted key,
    //     scanning a DIFFERENT FILE than the one published -- the worst shape here,
    //     because the guard reports a real scan of the wrong thing;
    //   - and leaving it out entirely -> `"-F" path` never matched at all (main and the
    //     pre-lookahead commit both fail open on that one, measured).
    // Every version of a character-peeking separator fails open somewhere. The run
    // boundary is already tracked for the prose filter, so use it: the quote closes the
    // FLAG only when the flag itself BEGINS a quoted run; otherwise it opens the VALUE's
    // run and must be left for the value group. No lookahead, and both spellings read.
    // A VALUE IS A WHOLE BASH WORD, WHICH MAY BE SEVERAL JOINED RUNS [MEASURED
    // 2027-01-01, filed by review]. These groups matched ONE run, so `--body-file
    // "x"y.md` -- which bash hands gh as the single word `xy.md` -- captured `"x"`,
    // resolved a CLEAN decoy named `x` beside the planted file and allowed the publish,
    // while a clean joined name was REFUSED because the prefix does not exist. Moving in
    // BOTH directions is the signature of a wrong model rather than a threshold, for the
    // fourth time on this file. The tokenizer learned joined words in `TOKEN_RE`; this
    // reader did not -- one end wired is worse than neither, and the rule simply never
    // reached here. PRE-EXISTING: main and every commit of this branch fail both ways.
    const forms = [
      // `"--body-file" path` AND `"-Fpath"` -- the flag begins a quoted run, so a quote
      // right after it can only be that run's CLOSER, and the run may instead close after
      // the value. Hence the quote is optional here, and mandatory nowhere. Requiring it
      // broke `"-Fpath"` (whole token quoted) into a fail-open, caught by a probe written
      // two commits earlier rather than by any new insight -- which is the argument for
      // re-running every old probe after a change to shared parsing, not just the one for
      // the shape in hand.
      { re: new RegExp(`${flag}["']?[=\\s]*((?:"(?:\\\\[\\s\\S]|[^"\\\\])*"|'[^']*'|(?:\\\\[\\s\\S]|[^\\s\\\\'"])+)+)`, 'g'), quotedFlag: true },
      // `-F"path"`, `--body-file path`, `--body-file=path` -- the flag is bare.
      { re: new RegExp(`${flag}${gap}((?:"(?:\\\\[\\s\\S]|[^"\\\\])*"|'[^']*'|(?:\\\\[\\s\\S]|[^\\s\\\\'"])+)+)`, 'g'), quotedFlag: false },
    ];
    for (const { re, quotedFlag } of forms) {
      for (const m of cmd.matchAll(re)) {
        // A flag inside a quoted run is PROSE -- unless it begins that run, in which case
        // the quotes delimit the flag itself and it is an argument.
        if (inQuotes[m.index] && !quoteStarts[m.index]) continue;
        // ...and that same bit says which of the two spellings this is.
        if (Boolean(quoteStarts[m.index]) !== quotedFlag) continue;
        // THE THIRD READER OF A PATH, AND THE ONE THAT NEVER GOT THE RULE [MEASURED
        // 2027-01-01, filed by review]. The positional reader and the `=@` reader both cut
        // a shell delimiter off an unquoted path; this one kept it, so a flag path inside
        // a substitution arrived as `f.md)`. With a CLEAN decoy of that exact name beside
        // the planted `f.md`, the guard resolved the decoy and allowed the publish -- the
        // wrong-file shape, which reads exactly like a clean scan. INCOMPLETE FIX, not a
        // regression: main and the two commits before fail it identically (1/10, 3/10,
        // 4/10, this 5/10 -- monotonic, so every round improved and none regressed).
        const value = shellPath(m[1]);
        // Not a path at all: another reader's job. See the -F call site. A null value is
        // an expansion, which readInto refuses -- never a field assignment.
        if (value !== null && skip && skip.test(value)) continue;
        readInto(label, value);
      }
    }
  };

  /**
   * A FLAG IS A DECODED WORD, AND EVERY READER ABOVE ASKS THE RAW TEXT [MEASURED
   * 2027-01-01, filed by review]. bash drops a backslash before an ordinary character,
   * so `\\-F`, `-\\F`, `\\-\\-body-file` and `--body\\-file` are the ordinary flags --
   * `printf` prints `[-F][a.md]` for the first -- and it JOINS runs, so `--"add"=f.md`
   * and `--a\\dd=f.md` are the word `--add=f.md`. None of those spellings contains the
   * flag as contiguous literal text, so the regexes matched nothing, `unreadable` recorded
   * nothing, and a planted key published at **exit 0** in six spellings. PRE-EXISTING:
   * main and every commit of this branch fail all six identically.
   *
   * Sixth time on this file that a matcher has been anchored to the spelling in front of
   * its author rather than to what the shell produces, and the cure is the one the gate
   * already uses: ask the UNQUOTED array, which is `shellWord` applied to every token.
   * The regex readers keep their five rounds of quote-position corrections -- this pass
   * only adds the spellings raw text cannot show, and `readInto` dedupes nothing, so a
   * flag both of them see is simply read twice from the same file.
   *
   * It cannot invent a flag out of prose: a flag written inside a title is ONE token whose
   * decoded word is a sentence, which neither equals a flag nor begins with `flag=`. A
   * token that IS exactly the flag, quoted, is already read as real by the reader above --
   * treating it as prose was the measured fail-open `"--body-file" notes.md` -- so this
   * agrees with that rule rather than competing with it.
   */
  const readFlagTokens = (flags, { short = null, skip = null, label = null } = {}) => {
    // The value comes from the RAW token, never from the decoded one: `shellPath` decodes
    // what it is given, so handing it an already-decoded word DECODES IT TWICE. Measured:
    // `--body-file "say\"x.md"` decodes to `say"x.md`, whose stray quote then opened a run
    // that never closed, the path came back mangled, and a CLEAN publish was REFUSED --
    // a false block my own fix introduced, caught by a probe written for something else.
    const pathAt = (j) => (rawTokens[j] === undefined ? null : shellPath(rawTokens[j]));
    for (let i = 0; i < unqTokens.length; i += 1) {
      const word = unqTokens[i];
      if (word === null) continue;
      // A COMMENT'S WORDS REACH NO COMMAND. This reader asks the token array, which has no
      // comments removed, so a content flag written after a real `#` was read as an
      // argument and a clean publish REFUSED -- the cry-wolf failure the comment mask was
      // added to prevent, reintroduced one level along by a reader that did not consult
      // it. "One end wired" committed by the author of the entry that names it.
      // THE MASK IS ASKED AT THE FIRST WORD CHARACTER, NOT AT THE TOKEN'S FIRST BYTE.
      // A token can open with shell syntax -- `\\-F`, `"--body-file"` -- and the mask marks
      // a backslash as prose ON PURPOSE, so that a regex match cannot begin there. Asking
      // at the raw start therefore filtered `\\-F` and `\\-\\-body-file` straight back out,
      // breaking two of the very assertions this fix was written for: the reader read the
      // decoded word and then consulted the mask at a byte the decoded word does not have.
      const st = (() => {
        const base = tokenStart[i];
        if (base === undefined) return undefined;
        const t = rawTokens[i] ?? '';
        let k = 0;
        // A `$` THAT BEGINS ANSI-C OR LOCALE QUOTING IS PART OF THE QUOTING, NOT OF THE
        // WORD [MEASURED 2027-01-01, filed by review]. This walk finds the token's first
        // WORD character, because a backslash is masked on purpose and a quote belongs to
        // the run rather than to the flag. It skipped backslashes and quotes and stopped at
        // a `$`, so for `$'--body-file'` it landed on the dollar -- which the mask marks as
        // part of the quoting -- and every ANSI-C-spelled content flag was dropped as
        // prose. bash consumes the pair, so the word begins INSIDE the run.
        //
        // The contiguous spelling blocked anyway, by the REGEX reader, because its raw text
        // happens to hold `--body-file` as literal characters. Coverage that depends on
        // another reader getting it right is not coverage -- this file records that twice
        // -- and here it hid the defect for four rounds: split runs and hex escapes decode
        // to the same flag and leave no contiguous literal for that reader to find.
        while (k < t.length) {
          if (t[k] === '\\' || t[k] === '"' || t[k] === "'") { k += 1; continue; }
          if (t[k] === '$') {
            const q = skipContinuations(t, k + 1);
            if (t[q] === "'" || t[q] === '"') { k = q + 1; continue; }
          }
          break;
        }
        return base + k;
      })();
      if (st !== undefined) {
        if (inComment[st]) continue;
        // ...AND THE PROSE RULE, which is the same one the regex readers apply: a flag
        // inside a quoted run is text unless it BEGINS that run, in which case the quotes
        // delimit the flag itself. Without it this reader read `--body "ran $(date) then
        // --body-file nope.md"` as a real flag -- the cry-wolf false block the position
        // filter was added to prevent, caught by its own control. A token lifted out of a
        // substitution keeps the mask's answer for where it sits, so the interior stays
        // readable exactly as the header documents.
        if (inQuotes[st] && !quoteStarts[st]) continue;
      }
      let rest = null;
      let hit = null;
      // bash DELETES a line continuation, producing no word at all, so the next real
      // token is the value. Taking the empty word instead resolved nothing and REFUSED a
      // clean `--body-file \\<newline>  f.md` -- ordinary formatting, and the second false
      // block of this fix.
      const next = (j) => {
        let k = j + 1;
        while (k < unqTokens.length && unqTokens[k] === '') k += 1;
        return k;
      };
      for (const flag of flags) {
        if (word === flag) { hit = flag; rest = pathAt(next(i)); break; }
        // DECODE ONCE. `word` is already decoded, so slicing it and handing the slice to
        // shellPath decoded a SECOND time: a name holding a backslash or a quote was
        // stripped to a shorter one, and a clean file of THAT name was read as well.
        // shellPath's `after` exists for exactly this -- hand it the whole RAW word and
        // name the marker the path follows, so the quote and escape rules are applied
        // once, to the word bash actually built. [MEASURED 2027-01-01, filed by review]
        // A SEPARATOR BASH PRODUCES IS STILL A SEPARATOR [MEASURED 2027-01-02]. `${IFS}`
        // expands to whitespace, so `--body-file${IFS}f.md` is ONE token here and TWO
        // words to bash -- printf prints `[--body-file][f.md]` -- and gh receives the
        // ordinary flag and path pair. The flag is CONTIGUOUS and visible in the text, so
        // this is not the unreadable-expansion class the header documents as out of
        // reach: it is a separator no character class anticipated, which is the third
        // time a matcher here was anchored to the author's idea of one. Neither spelling
        // matched, nothing was recorded, and a planted key published at exit 0.
        // The value is built at run time, so the only correct answer is the documented
        // fail-CLOSED one: record it as unreadable rather than resolve the literal text,
        // which would scan a file named with a dollar in it. PRE-EXISTING -- main fails
        // these identically.
        if (word.startsWith(flag) && /^[$`]/.test(word.slice(flag.length))) {
          readInto(label ?? flag, null);
          hit = flag;
          rest = null;
          break;
        }
        if (word.startsWith(`${flag}=`)) {
          hit = flag;
          rest = shellPath(rawTokens[i] ?? word, null, `${flag}=`);
          break;
        }
      }
      if (hit === null && short) {
        // Clustered and attached short forms, e.g. `-dF notes.md` and `-Fnotes.md`.
        const m = short.exec(word);
        if (m) {
          hit = label ?? m[0];
          // Same single decode for the attached short value. The marker is the flag
          // prefix of the DECODED word, and `after` looks for it in shellPath's own
          // decoding of the raw token, so a flag spelt across quoted runs still matches.
          const marker = word.slice(0, word.length - (m[1] ?? '').length);
          rest = m[1] === '' ? pathAt(next(i)) : shellPath(rawTokens[i] ?? word, null, marker);
        }
      }
      if (hit === null) continue;
      // The same lexical skip the regex reader applies, so the two agree about what is a
      // field assignment rather than a path.
      if (typeof rest === 'string' && skip && skip.test(rest)) continue;
      readInto(label ?? hit, rest);
    }
  };

  for (const flag of BODY_FILE_FLAGS) {
    // The `["']?` closes a flag quoted as its own argument. MEASURED 2027-01-01: `"--body-file"
    // notes.md` is ORDINARY quoting that bash hands to gh as one flag, and without this the
    // regex needed `=` or a space immediately after the flag, met the closing quote instead,
    // and never matched at all -- so a planted key published at exit 0, in BOTH quote styles,
    // with no evasion whatever. Pre-existing, not introduced by the position filter below:
    // the same two shapes fail open on the base this file was merged from. Found only because
    // the guard refused an unrelated edit and the question "what else does the quote break?"
    // was asked; it is not in the 26-case matrix this PR scored itself on, which is that
    // matrix's third lesson in a day about being written by the author of the fix.
    readFlagValue(flag);
  }

  // Same flags, read as decoded WORDS: see readFlagTokens.
  readFlagTokens(BODY_FILE_FLAGS);
  {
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
  {
    // THE READERS WERE NEVER IN COMPETITION, AND GATING THIS ONE ON THE SUBCOMMAND WAS A
    // FAIL-OPEN I INTRODUCED [MEASURED 2027-01-01, filed by review against the commit
    // that introduced it]. Deciding `isApi` from the shared token walk made ANY token
    // spelled like the api noun count -- a flag's VALUE included -- so an ordinary
    // `--title api -F <file>` was judged an api call and this reader never ran: a planted
    // key published at exit 0 where the commit before BLOCKED it. A REGRESSION, 7/8 to
    // 6/8, on a shape that needs no evasion at all.
    //
    // BOTH directions of that guess cost a fail-open -- over-detecting skips this reader,
    // under-detecting skips the --input one -- which is the signal that the guess itself
    // was the defect rather than its threshold. Same conclusion this file reached about
    // the safe-method exception an hour earlier, and the same fix: delete the question.
    //
    // gh tells the two apart by the VALUE's shape, not by the subcommand: `-F key=value`
    // sets a field, `-F path` names a body file. So this reader runs for every publishing
    // command and steps aside for a field assignment, which the `=@` reader opposite
    // already covers. Nothing here depends on identifying the subcommand any more.
    //
    // The cost, said out loud rather than left implicit: a body-file path that itself
    // contains `=` is stepped over. That is narrower than the hole it replaces, and it is
    // pinned by a test so it cannot widen unnoticed.
    // THROUGH THE SHARED READER, not its own regex -- the third and last copy, retired
    // 2027-01-01 in the same hour the second one was. Its own boundary wanted start-of-
    // string or whitespace before the flag, so a flag quoted as its own argument was
    // preceded by a quote instead and matched nothing: a planted key published at exit 0
    // in both quote styles, measured, with the bare spelling blocking as the control.
    // That is the same defect as the sibling reader's, one screen away, found one round
    // later because the report that named them together was only half measured.
    //
    // Two things this flag needs that the long ones do not, which is why `sep` exists
    // rather than a fourth copy. Its separator is OPTIONAL (`-Ffile` is one token to
    // pflag, and shorthands cluster with the value going to the FIRST value-taking flag,
    // so the letter run is LAZY: measured on gh 2.89.0, `-L1L2`, `-dL1L2` and `-L=1L2`
    // all report `invalid argument "1L2"`, which is the whole remainder after that flag
    // and shows `=` consumed as a separator. A greedy run cut at the LAST matching letter,
    // so `-FaFb.md` resolved `b.md` and the `=` spelling resolved `=x.md`). And
    // its boundary is a LOOKBEHIND, so `m.index` lands on the flag itself and the
    // quoted-run filter inside the reader can tell an argument from prose -- which also
    // removes a false block this reader had, since a flag written inside a title was
    // read as a real one before.
    readFlagValue(`(?<=^|[\\s"'])-[A-Za-z]*?F`, '-F', '[=\\s]*', /^[A-Za-z0-9_.[\]-]+=/);
    readFlagTokens([], {
      short: /^-[A-Za-z]*?F=?(.*)$/,
      label: '-F',
      skip: /^[A-Za-z0-9_.[\]-]+=/,
    });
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
  // `gh gist edit` HAS CONTENT FLAGS OF ITS OWN, AND THIS GUARD KNEW NEITHER [MEASURED
  // 2027-01-01, filed by review]. `--add <file>` publishes a local file's contents.
  // Measured over 8 gist spellings with a clean control each: main 4/8, and every commit
  // of this branch 4/8 -- so PRE-EXISTING, not a regression of anything here.
  //
  // The four that blocked did so BY THE POSITIONAL READER'S MISTAKE: it does not know
  // the flag takes a value, over-read the next token as a positional and resolved it.
  // Coverage that depends on a reader being wrong is not coverage -- it is a green
  // reading of something else, and it disappears the moment that reader is corrected.
  // So the flag is read as a flag, through the same `readFlagValue` every other content
  // flag uses; a fifth flag is a call, not a copy.
  //
  // THE LONG FLAG RUNS FOR EVERY PUBLISHING COMMAND AND THE SHORT ONE DOES NOT, which is
  // gh's rule and not a heuristic. No other publishing subcommand documents `--add`,
  // so reading it always costs nothing and keeps the fail-CLOSED direction even where the
  // gate cannot name the subcommand -- the failure mode that cost this file two rounds
  // when a reader was put behind a subcommand guess. `-a` cannot be unscoped: it is
  // `--assignee` on `gh pr create`, so reading a username as a path would REFUSE a clean
  // publish, the cry-wolf cost this header warns about. The price is stated rather than
  // implied: if the gate cannot resolve `gist edit`, the short spelling is not read.
  readFlagValue('--add', 'gist file');
  readFlagTokens(['--add'], { label: 'gist file' });

  // `skipFirst` counts the positionals that are NOT files: a release tag, a gist id.
  const POSITIONAL = [
    { noun: 'gist', verb: 'create', label: 'gist file', skipFirst: 0, splitLabel: false },
    { noun: 'gist', verb: 'edit', label: 'gist file', skipFirst: 1, splitLabel: false },
    { noun: 'release', verb: 'create', label: 'release asset', skipFirst: 1, splitLabel: true },
    { noun: 'release', verb: 'upload', label: 'release asset', skipFirst: 1, splitLabel: true },
  ];

  const toks = tokenize(cmd);
  // ONE unquoted array, used for BOTH the gate's lookup and the verb's index
  // [MEASURED 2027-01-01]. `ghSubcommands` was handed `toks.map(unquote)` while the verb
  // was then searched in the RAW array, so `gh gist "create" f.md` -- ordinary quoting
  // that bash and gh treat exactly like the bare spelling -- was judged publishing by the
  // gate and then read nothing: `indexOf('create')` never matched `"create"`, the branch
  // `continue`d, and a planted key published at exit 0. The quoted NOUN blocked, because
  // only the noun went through the unquoted list, which is what pointed at the mismatch.
  //
  // This is the gate/reader disagreement the merge commit claimed to have removed, one
  // array deeper: the two were reading the same tokens in different spellings. Keeping a
  // single unquoted array is what actually removes it -- indices still line up with
  // `toks`, so the positional loop below keeps the RAW token it needs for its quoting
  // rule. PRE-EXISTING: main fails these three shapes too.
  const unqToks = toks.map(unquote);
  const named = ghSubcommands(unqToks, toks);
  // The SHORT spelling of the flag above, scoped because gh gives that letter a
  // different meaning elsewhere. Clustered and attached forms come free: the pattern is
  // the one the field reader already uses, lookbehind boundary included, so a quoted
  // flag still reaches the quoted-run filter.
  // A FLAG CAN MEAN "THE CONTENT IS ON STDIN", AND THE PATH-SHAPED NAMES DO NOT COVER IT
  // [MEASURED 2027-01-02, gh 2.89.0, filed by review 68 for the first row and found by
  // enumeration for the second]. STDIN_NAMES holds `-`, `/dev/stdin` and its siblings: names
  // that arrive where a PATH is expected. These two are FLAGS, so nothing reached that
  // refusal -- the gate armed, no reader found a name, and the hook exited 0 on content it
  // cannot see, while the `-` spelling of the same unscannable content refuses. The same
  // content refused in one spelling and allowed in another is the fail-open direction.
  //
  //   gh workflow run <file> --json   "Read workflow inputs as JSON via STDIN" (gh's help,
  //                                    and its own example pipes into it); inputs are shown
  //                                    on the run, which is why `workflow run` publishes.
  //   gh gist create -f, --filename   "a filename to be used when reading from standard
  //                                    input" -- the flag exists only to name stdin content.
  //
  // SCOPED PER VERB, and that is the assertion that decides the design rather than a
  // preference: `--json` on every other verb is `Output JSON with the specified fields`, so
  // an unscoped refusal reaches every command that DOES arm the gate: deleting the scope
  // turns 16 tests red, chiefly the `gh api` field and method-value suite and `gist edit`.
  // Not `gh pr list --json number`, which a first comment here named and which the GATE
  // already allows before this function runs -- measured, because a claim about what a
  // control measures is a claim like any other.
  for (const [noun, verb, flag, label] of [
    ['workflow', 'run', 'json', 'workflow inputs'],
    ['gist', 'create', 'filename', 'gist file'],
  ]) {
    if (!named.some((c) => c.noun === noun && c.verb === verb)) continue;
    // AN EXPANSION GLUED TO THE FLAG ENDS IT TOO, AND ITS VALUE DECIDES [MEASURED
    // 2027-01-02, filed by review 75 against the commit that added the cut]. bash joins a
    // word's runs, so an EMPTY expansion glued to this flag yields exactly the flag --
    // printf prints it for the bare, braced and substituted spellings alike -- while a
    // non-empty one yields a word that is not the flag at all. The value decides, and no
    // scanner that declines to run the command can read it, so this is an EXPANSION and not
    // a spelling: the documented direction is fail CLOSED, as it already is for a content
    // path holding one.
    //
    // The previous commit taught this reader that a bare OPERATOR ends the flag and stopped
    // there; an expansion is not a delimiter, so the cut never reached it -- this file's
    // house defect, in the fix for its own previous instance, measured at 5 fail-opens.
    // PRE-EXISTING in the same shape on main, which fails 7 of these 8.
    //
    // KNOWN COST, stated rather than implied: a NON-empty glued expansion is refused too,
    // though the CLI would receive an unknown flag and read nothing from standard input.
    // Telling the two apart means evaluating the expansion, which this hook never does.
    // The SHORT spelling already behaved this way -- it anchors at the token's start, so
    // what follows the letter never mattered -- and a control pins that it still does.
    const long = new RegExp(`(?<=^|[\\s"'])--${flag}(?=$|[=\\s"'$\`])`);
    // THE DECODED WORD, NOT THE RAW ONE. `toks` and `rawTokens` are both tokenize(cmd) here,
    // so the first version of this loop read the raw array twice and never saw `unqToks`,
    // built two lines above -- this file's house defect, in the reader added to fix the last
    // one. Quoted spellings matched only because the lookbehind class admits a quote, which
    // is coverage by accident and disappears the moment that class changes. A short flag's
    // letter run is not a token boundary either: `-fNAME` and `-pfNAME` are ordinary pflag,
    // which gives a cluster's value to the first value-taking flag in it [MEASURED
    // 2027-01-02, gh 2.89.0]. Escaped, split-run and attached spellings all published piped
    // content at exit 0 before this.
    const short = flag === 'filename' ? /^-[A-Za-z]*f/ : null;
    // NO OPTION TERMINATOR HERE, AND THAT IS THE MEASUREMENT, NOT AN OVERSIGHT [MEASURED
    // 2027-01-02]. The commit before this one applied the positional reader's `--` rule to
    // this loop, to stop a file literally named `-f` being refused. It searched the WHOLE
    // command for the first `--`, and that is wrong twice over: pflag terminates flag parsing
    // only for the command the `--` appears in, so an ordinary `gh pr list -- foo && gh gist
    // create -f x` lost its refusal; and a `--` consumed as a flag's VALUE is no terminator at
    // all -- `gh gist create --desc -- -f` answers "flag needs an argument: 'f' in -f", so gh
    // read that `-f` as a live flag. SIX fail-opens against ONE false block removed: 9/10
    // before the rule, 3/10 with it. Scoping to the invocation fixes only the first half; the
    // second needs a table of which short flags take values, which this guard does not have
    // and which is the same table the `-d -f` KNOWN COST already waits on. So the refusal is
    // unscoped and the false block is recorded as a cost with a pinned test, which is this
    // file's documented fail-CLOSED direction -- a leak traded for a refusal is the wrong
    // way round here, and a file named `-f` is pathological where a chained gh command is not.
    // AND THE WORD CUT AT ITS FIRST BARE OPERATOR, because bash splits there and this
    // tokenizer splits on whitespace alone [MEASURED 2027-01-02]. `gh workflow run wf.yml
    // --json;cat` reaches gh as a bare `--json` -- printf prints [--json] -- while the token
    // here is `--json;cat`, whose next character defeats the lookahead. `shellWord().cut`
    // already answers exactly this question for the path readers, and it keeps a QUOTED `;`
    // as part of the value, so `"--json;x"` is still the single argument bash makes of it.
    const hit = unqToks.some((u, i) => long.test(u) || long.test(toks[i] ?? u)
      || long.test(shellWord(toks[i] ?? u).cut)
      || (short !== null && short.test(u)));
    if (hit) notes.push(`${label} come from standard input, which this hook cannot read`);
  }

  if (named.some((c) => c.noun === 'gist' && c.verb === 'edit')) {
    readFlagValue(`(?<=^|[\\s"'])-[A-Za-z]*?a`, 'gist file', '[=\\s]*');
    // pflag gives a cluster's value to the FIRST value-taking flag and consumes a
    // following `=` as a separator, so the letter run is LAZY and the `=` is eaten --
    // the rule its `-F` sibling was given two hundred lines up, which never reached
    // here. MEASURED 2027-01-02: greedy cut `-aXaY.md` to `Y.md` (gh reads `XaY.md`)
    // and kept the `=` of `-a=f.md`, so a clean decoy of that name was scanned while
    // the real file published. PRE-EXISTING -- main fails the same shapes.
    readFlagTokens([], { short: /^-[A-Za-z]*?a=?(.*)$/, label: 'gist file' });
  }
  // ONE JOB PER (row, RECORD), because a row had to choose ONE record and the scan then
  // ran to the end of the whole command to cover the rest [MEASURED 2027-01-02]. Taking
  // every record with a real verb index also SUBSUMES the synthetic-shadowing fix this
  // replaces: a `verbAt: -1` entry is simply not a job, so it can no longer shadow a
  // resolvable one, and the four cross-boundary shapes stay closed. See the bounded scan
  // below -- these two halves only work together, measured separately before shipping.
  const positionalJobs = [];
  for (const row of POSITIONAL) {
    for (const c of named) {
      if (c.noun === row.noun && c.verb === row.verb && c.verbAt !== -1) {
        positionalJobs.push({ row, at: c.verbAt });
      }
    }
  }
  for (const { row, at } of positionalJobs) {
    const { noun, verb, label, skipFirst, splitLabel } = row;
    // PREFER A RECORD THAT CARRIES A REAL VERB INDEX, because a synthetic one shadowed it
    // [MEASURED 2027-01-02, filed by review 76 against the commit that added them]. The
    // noun+verb expansion fix pushes an entry per verb with `verbAt: -1`, deliberately, so
    // this reader gets no slot. Taking the FIRST match then skipped a real positional: the
    // verb search stops at a shell boundary, so in `gh $(echo) && gh gist create <file>`
    // -- ordinary bash, and an EMPTY expansion leaves the first command as a bare `gh`,
    // which prints help -- the unresolved token yields synthetic entries for every noun,
    // the real record from the SECOND command is pushed after them, and `find` returned
    // the synthetic one. `verbAt === -1` then `continue`d and the asset was never opened:
    // a planted key published at exit 0 in four spellings.
    //
    // A REGRESSION of this branch, and only running the earlier commits says so: the
    // commit before the synthetic entries blocks all four, and so does main.
    //
    // My own first probes reported this as NOT REPRODUCING across twelve shapes, because
    // not one of them crossed a command boundary -- and without a boundary the verb search
    // from the earlier position is a SUPERSET of the search from the later one, so a
    // synthetic entry and a real record for the same noun cannot coexist. That structural
    // argument is true and was not the reported arrangement. *Reproduce a reported shape
    // as reported before believing a refutation of it.*
    let skipped = 0;
    // pflag's OPTION TERMINATOR: after a bare `--`, every remaining token is a positional,
    // however it is spelt. MEASURED on gh 2.89.0 -- `gh pr list -- -L abc` answers
    // `unknown arguments ["-L" "abc"]`, where the same command without `--` answers
    // `invalid argument "abc" for "-L"`. So a file whose name begins with `-` is passed
    // exactly this way, and the dash-skip below was reading it as a flag and stepping over
    // it: a planted key published at exit 0 for gist create, gist edit, release create and
    // release upload. PRE-EXISTING -- main and every commit of this branch fail the same
    // five shapes. Found in a reviewer's STATUS LINE rather than in a filed finding.
    let afterMarker = false;
    // STOP AT THIS COMMAND'S BOUNDARY. The scan ran to the end of the WHOLE command, so a
    // later, unrelated command's file was resolved and scanned: `gh gist create clean.md
    // && cat secret.md` publishes nothing secret and was REFUSED, in five spellings
    // [MEASURED 2027-01-02]. PRE-EXISTING -- main and every commit of this branch refuse
    // the same five -- and it is the cry-wolf cost this header warns about, met by its own
    // author fourteen times this session, every one a later command naming a repo file.
    //
    // `endsCommandAt` is the predicate the gate and the verb walk already share, so a
    // quoted or escaped delimiter is an argument and a substitution interior is not this
    // command's syntax. Bounding ALONE would be a FAIL-OPEN -- the second of two publishes
    // was only ever read by the over-read -- which is why the job list above is the other
    // half and neither shipped without it.
    const spanEnd = toks.findIndex((t, i) => i > at && endsCommandAt(unqToks, toks, i));
    for (const t of toks.slice(at + 1, spanEnd === -1 ? toks.length : spanEnd)) {
      // UNQUOTE BEFORE COMPARING, exactly as the stdin branch below already does:
      // `"--"`, `'--'` and `\-\-` are all bash's option terminator, and comparing the
      // RAW token missed every one. MEASURED 2027-01-02: the marker went unrecognised,
      // the dash-skip then stepped over the dash-named file, and a planted key published
      // at exit 0 in four shapes. An INCOMPLETE FIX of the commit that added this loop,
      // not a regression -- main fails the BARE spelling too, which is the control that
      // tells those apart. Same anchoring mistake as the branch below, in the same loop,
      // in the same commit: sharing a rule is not sharing its history.
      if (!afterMarker && unquote(t) === '--') {
        // The marker itself is syntax: not a positional, so it must not consume a skipFirst
        // slot (a release tag) and must not be resolved as a path.
        afterMarker = true;
        continue;
      }
      // A bare `-` is not a flag here: it is gh's stdin spelling, handled by readInto.
      // UNQUOTE BEFORE COMPARING [MEASURED 2027-01-01]. This read the RAW token, so
      // `"-"` and `'-'` -- ordinary quoting of gh's documented stdin spelling -- were
      // neither refused as stdin nor read as a path: they fell through to the positional
      // reader, resolved to nothing and were SKIPPED, so piped content published at exit
      // 0 while the bare `-` refused as the control. PRE-EXISTING: main fails the same
      // three shapes. Every other branch in this loop already works on `unq`; this one
      // line did not, which is the anchoring mistake of this file in its smallest form.
      // `unquote(t)`, not the `unq` below: that const is declared eleven lines down, and
      // naming it here threw a temporal-dead-zone ReferenceError. The guard's own
      // fail-CLOSED handler then refused EVERY publish, so the planted cases still
      // exited 2 and the first probe of this fix read 8/8 -- green because nothing was
      // scanned at all. The CLEAN-file controls are what caught it, which is the whole
      // reason they are in the probes.
      if (unquote(t) === '-') {
        readInto(label, '-');
        continue;
      }
      if (!afterMarker && t.startsWith('-')) continue;
      if (skipped < skipFirst) {
        skipped += 1; // the release tag
        continue;
      }
      // `gh release create v1 dist.zip#Installer` labels an asset with a trailing
      // `#text`; the path is what precedes it. Only for release — see splitLabel above.
      const unq = unquote(t);
      // A gist or release wrapped in a subshell or a command substitution leaves the
      // closing paren ON THE PATH, so it did not resolve and this branch skipped it --
      // measured exit 0 on a planted key. MERGED 2027-01-01 from the parallel fix, and
      // composed with the label split above rather than replacing it: a GIST filename
      // keeps its own `#`.
      //
      // CORRECTED 2027-01-01, same day, by review: the strip ran UNCONDITIONALLY and
      // after `unquote`, so `gh gist create "notes (1)"` -- a filename whose own name
      // ends in `)` -- was truncated to `notes (1`, resolved to nothing, and the
      // positional branch skipped it. Exit 0 on a planted key, in a shape with no
      // evasion in it; a backtick-terminated name went the same way. The test written
      // for this very strip used `report (final).md`, which ends in `d`, so the strip
      // never ran in it: A TEST OF A TRANSFORMATION MUST USE AN INPUT THE
      // TRANSFORMATION ACTUALLY TOUCHES, or it measures the untouched path.
      //
      // The literal name was tried FIRST, with the strip as a fallback. That fixed this
      // case and was WRONG as stated -- it claimed to need "no rule about quoting" and
      // to be unable to lose either case, and it lost the case where a clean file named
      // `h.md)` exists beside the planted `h.md`. See the quoting rule below, which is
      // what decides it. The sentence kept from that commit is the one that still holds:
      // this hook should scan the file that publishes, not a sibling of it.
      const base = splitLabel ? unq.split('#')[0] : unq;
      // WIDENED 2027-01-01, filed by review against the commit that added it: the strip
      // was anchored to the END of the token, so a wrapper followed DIRECTLY by an
      // operator left its delimiter mid-token -- `(gh gist create f);` arrives as `f);`,
      // which ends in `;` and was not stripped at all. Measured: exit 0 on a planted key
      // for a subshell and for a command substitution, while the same shapes with a
      // space before the operator blocked, because there the token does end in `)`.
      // A direct twin of the case the strip was written for, and the reviewer's word for
      // it is the right one.
      //
      // Safe to widen because the literal name is tried FIRST: these characters cannot
      // appear in an unquoted path anyway, and a quoted path that contains one resolves
      // literally before the strip is ever consulted.
      // CUT AT THE FIRST delimiter, do not strip from the END. Anchoring to the end was
      // the same mistake a third time [MEASURED 2027-01-01]: an operator that CONTINUES
      // the token leaves the path buried mid-token -- `(gh gist create f.md)|cat` arrives
      // as `f.md)|cat`, which ends in `t`, so a trailing strip removed nothing and the
      // file was never opened. Pipes, redirects (`>out`, `2>/dev/null`) and chained
      // commands all take that shape, and so does an unquoted `f.md|cat` with no wrapper
      // at all. PRE-EXISTING, not a regression: main scores 2/10 on these shapes and the
      // commit before the widening scores 2/10, this base 3/10 -- the widening fixed the
      // one operator that ends the token and left the seven that do not. Over-cutting is
      // free only because the literal token is tried FIRST, so a filename that genuinely
      // contains one of these characters still resolves.
      // (the cut itself now lives in shellPath, with this reasoning.)
      // WHICH CANDIDATE THE SHELL ACTUALLY HANDS OVER IS DECIDED BY QUOTING, and trying
      // the literal first was a heuristic standing in for that question [MEASURED
      // 2027-01-01, filed by review against the commit that introduced it]. With a clean
      // decoy named `h.md)` sitting beside the planted `h.md`, the literal resolved, the
      // cut was never consulted, and the guard scanned the decoy: exit 0 after genuinely
      // reading a file, which is the same wrong-file shape as the separator fail-open in
      // the flag reader, one level down. A REGRESSION, measured on four wrapper shapes:
      // the commit before literal-first scores 6/7 and literal-first 3/7 (main 2/7, for
      // the different reason that it cuts nothing).
      //
      // The comment above used to claim literal-first "needs no rule about quoting and
      // cannot lose either case". Both halves were wrong, and the rule it declined to
      // write is the one bash uses: a `)` or `|` inside QUOTES is part of the name, and
      // outside them it is shell syntax that never reached gh. `tokenize` keeps the
      // token's own quotes, so that question is already answered here.
      //
      // Quoted: the literal only. The cut is not a fallback for it -- bash hands gh the
      // name with its delimiters, so a cut path is a file that does NOT publish, and
      // scanning it is the wrong-file failure again with the sides swapped.
      // Unquoted: the cut, since that is what gh receives; the literal stays a fallback
      // for when the cut resolves to nothing, where it can only add coverage.
      const raw = shellPath(t, splitLabel ? '#' : null); // the one rule, escapes and interior quotes included
      // An expansion in a POSITIONAL is left as KNOWN LIMIT 4 rather than refused: a bare
      // token may be a flag's value or prose, and refusing every unrecognised word is the
      // cry-wolf failure this header names. Recorded as still open, not quietly closed.
      //
      // BUT THAT IS TRUE OF A VARIABLE AND NOT OF A SUBSTITUTION, and the difference is
      // INCIDENTAL [MEASURED 2027-01-02]. `gh gist create $F` is skipped, as written. A
      // COMMAND substitution is not: the tokenizer lifts its interior so the gate can see
      // a `gh` in it, which also exposes the interior's words as tokens, and this reader
      // then resolves one of them. So `$(echo f.md)` BLOCKS -- by reading the file the
      // interior happens to NAME, not by any rule about expansions. Measured with a decoy:
      // naming the planted file exits 2, naming a clean one exits 0, naming nothing exits 0.
      // Coverage by accident, for the fifth time on this file: it reads whatever the
      // interior spells, so it is neither a refusal nor a guarantee, and a reader of
      // limit 4 alone would not predict that this shape blocks at all.
      if (raw === null) continue;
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
  if (isApi) {
    // WIDENED 2027-01-01: the `["']?` is the whole fix. `-F body="@notes.md"` is
    // ORDINARY shell quoting, not an evasion, and the marker it looks for sits one
    // character further in than this pattern assumed, so the file was never opened.
    // `-F "body=@notes.md"` — the same command quoted one character earlier — was
    // matched throughout, which is how a reader convinces itself the source is covered.
    // A QUOTE WAS ALLOWED BEFORE THE MARKER AND NOT AFTER IT [MEASURED 2027-01-01, filed
    // by review]. The value group refused a quote, so `-F body=@"notes.md"` matched
    // nothing at all and the file published unscanned at exit 0 -- in both quote styles
    // and on the long `--field` spelling, with the bare marker blocking as the control.
    // That is the NATURAL spelling for a path containing a space, so it needs no evasion;
    // PRE-EXISTING, 4/12 identically on main and on the two commits before this one.
    //
    // An earlier report paired this reader with the quoted-FLAG fail-opens and was half
    // right: quoting the flag cannot hide this one, because the match is anchored to the
    // `=@` marker rather than to the flag. Measuring each half separately is what kept
    // that verdict honest -- and is also why the other half came back a round later.
    // The capture takes the WHOLE remaining word and lets `shellWord` decide what of it
    // is the value. It used to stop at the first quote character, so `=@pre"fix.md"` --
    // ordinary bash that publishes `prefix.md` -- was read as `pre`, and a clean decoy of
    // that name was scanned instead while the planted file published at exit 0.
    for (const t of tokenize(cmd)) {
      if (!shellWord(t).literal.includes('=@')) continue;
      readInto('gh api field =@', shellPath(t, null, '=@'));
    }
    readFlagValue('--input');
    readFlagTokens(['--input']);
  }

  // A value GLUED to a short flag is ordinary usage -- pflag documents `-d<value>` and
  // `-b<value>` -- and every FORBIDDEN prefix but two is anchored with `\b`, which does
  // NOT exist between the flag's letter and the value's first character: `d` and `s` are
  // both word characters. So an inline secret attached to a short flag matched nothing
  // and the publish was ALLOWED [MEASURED 2027-01-01, filed by review]. PRE-EXISTING:
  // main and every commit of this branch fail it identically, on the old nouns as well
  // as the new ones, and on the hex-key and OpenAI-key shapes as well as this project's
  // own. The review read it as a defect of the nouns added two commits ago; it is the
  // anchor, one level up, and only running the old nouns says so.
  //
  // The anchor is KEPT everywhere else, and that is the whole reason this is scoped
  // rather than deleted: without it `task-` followed by twenty alphanumerics is an
  // OpenAI-key match, which is a false block on an ordinary word, and a guard that
  // refuses ordinary words gets switched off. Inside a token that BEGINS with `-` no
  // such word exists -- a flag NAME is never one of these prefixes plus twenty
  // characters -- so there the anchor buys nothing and costs the match.
  //
  // What is appended is the matched RUN, not a guess at where the flag ends: the flag
  // and its value are one bash word and nothing in the text says where the split is
  // (a clustered `-abd<value>` puts it three letters along). `scan` stays the single
  // decision about what counts as a secret and names the hit itself.
  // AND THE SAME STEP READS INLINE CONTENT AS RAW TEXT, WHERE BASH READS A WORD
  // [MEASURED 2027-01-01, filed by review]. bash joins a word's quoted and unquoted runs
  // and drops a backslash before an ordinary character, so a value split across them
  // reaches gh CONTIGUOUS while the raw command text holds the separator, and no pattern
  // spans it. Seven spellings published a planted value at exit 0 -- in both quote styles,
  // mixed, bare, backslash-split, behind a short flag, in a title, and for the hex shape.
  //
  // The ATTACHED spelling blocked, and that asymmetry is what located the fix rather than
  // a new mechanism: the loop below already reads the UNQUOTED tokens, where the joining
  // has happened, and was scoped to `-`-leading tokens for the anchor reason above. The
  // ANCHORED patterns need no such scope -- a contiguous match in a word bash really
  // builds is a real hit -- and they add no cry-wolf surface, because the whole raw
  // command is scanned already, so a contiguously written secret refuses today either way.
  // PRE-EXISTING: main fails these and the attached spelling too.
  for (const t of unqTokens) {
    for (const f of FORBIDDEN) {
      const m = f.re.exec(t);
      if (m) parts.push(m[0]);
    }
    if (!t.startsWith('-')) continue;
    for (const re of FORBIDDEN_UNANCHORED) {
      const m = re.exec(t);
      if (m) parts.push(m[0]);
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
  hasMutatingMethod,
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
