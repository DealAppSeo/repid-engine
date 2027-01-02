# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## READ `LESSONS.md` FIRST — it is shared with XC, GA and the swarm

**THIS REPO IS TRUE NORTH. `LESSONS.md` is the file every agent on this system reads
first**, and it is injected verbatim into every XC/GA dispatch. If you are working in
any sibling repo, that is still the file — come back here for it.

**Operating contract:** read [`HARNESS.md`](HARNESS.md) — the rails (bounded contracts · blast-radius lanes · dual-encoding · loops & graphs) — before planning or cutting work.

**This file deliberately does NOT list the other repos.** It did until 2026-09-08, as a
five-row table of sibling entry points, and that table was already wrong when it merged:
`DealAppSeo/trustrails-dev` is live and was not in it. **The shape was the defect, not
the missing row.** The Trust\* ecosystem spans TrustShell, TrustMarket, TrustRepID,
TrustRails, TrustTrader, TrustCRE, TrustEscrow and TrustMedical on this same
HAL / RepID / ERC-8004 / x402 harness, plus whatever third parties build via TrustMarket.
A per-repo list of all siblings is N tables of N rows: adding a surface means editing
every other repo, and forgetting fails **silently and in the safe-looking direction** —
the new surface is simply unlisted, nothing breaks, and an agent landing there sees no
pointer. That is the exact defect the table was added to fix, reintroduced one level up.
Same lesson as the hand-maintained jest `roots` list under **Test layout**: *prefer a
discovery rule to a list anywhere this pattern appears.*

**So: a star, not a mesh.** Every repo names true north and nothing else. One line per
repo, a new surface touches only itself, no table exists to go stale. To learn which
repos exist, read the session's own source list or ask — never a checked-in inventory.

### Two tiers, and this is the internal one

| tier | who | where |
|---|---|---|
| **Internal** — operating log, dated, changes without notice | our agents (CC, XC, GA, the swarm) | **`LESSONS.md`**, then this file |
| **Published** — the contract we keep | outside developers building on the ecosystem | **`hyperdag-protocol/BUILDERS.md`** |

Decided by Sean 2026-09-08. Origin — a TrustShell agent, a TrustMarket agent, a direct
integration — is an **authorization** input, not a third documentation tier: per-origin
docs on every surface is the same N-tables trap. Capability belongs to the principal, not
the door it entered through; if it varied by surface, the surface would become the attack
surface and the most open door would be the one everyone picked.

**Never answer an outside builder from this file or `LESSONS.md`.** They are public and
readable, but they are a working log, not a promise — much of both exists to stop one
specific past mistake recurring. Answer from `BUILDERS.md`; if it does not cover the
question, that is a gap in `BUILDERS.md` to fix.

[`LESSONS.md`](LESSONS.md) at the repo root holds the operating rules every agent on this
system works under. It is **injected verbatim** into every XC/GA/Codex dispatch by
`scripts/dispatch/run-agent.mjs`, and it is the one place a lesson is durable across
*all* of them.

**Why it is there and not here.** This repo holds 116 dated report files, and until
2026-08-05 this file referenced none of them. `reports/2026-07-31/SCHOOL_OF_HARD_KNOCKS`
already recorded "unverified inference — again, **third occurrence**"; the same class
recurred twice more that day. Filing a lesson does not prevent its recurrence. Only
putting it in front of the worker does.

**Why one file in git, rather than each surface keeping its own.** There are five
memory stores here — living-docs, `~/.claude` project memory, the claude-mem plugin,
`reports/`, and these CLAUDE.md files — and **XC and GA can read none of them.** The
dispatch preamble is the only channel that reaches those two. A file in git is the only
store every reader can see, and it is the only one where a disagreement surfaces as a
version-control conflict instead of two copies quietly drifting apart.

**Adding to it:** it has a hard 6000-character cap enforced by
`tests/lessons-injectable.test.ts`. The cap is the mechanism, not tidiness — an
un-injectable file becomes the 117th report nobody reads. A new lesson must replace or
generalise an existing one. Narratives stay in `reports/<date>/`.

## What this is

`repid-engine` is the behavioral reputation scoring backend, Apache-2.0 licensed (`LICENSE`), for the HyperDAG Protocol Trust* ecosystem (`trustrepid.dev` · github.com/DealAppSeo/hyperdag-protocol). It is an Express API that mutates agent reputation (`repid`) scores in Supabase and stubs out an EAS / ERC-8004 / ZKP attestation pipeline.

> ## ⚠ THIS REPOSITORY IS **PUBLIC**
>
> Verified 2026-08-04: `gh api repos/DealAppSeo/repid-engine --jq .visibility` → **`public`**.
>
> This line previously read *"Private, proprietary — not for public distribution."*
> **That was false**, and `INFRA_INVENTORY.md` repeats the same error. Every agent that
> read this file inherited the wrong premise — including one that published a detailed
> account of a committed production key, naming the file and the project, in a public
> pull request body.
>
> **Consequences that are not optional:**
> - Everything in this repo, every PR title, body and comment, and every commit message
>   is world-readable and permanent. A published secret cannot be withdrawn.
> - State FINDINGS, not inventories. *"A production key was committed and must be
>   rotated"* is actionable. The key, the project id, the row counts and the service
>   names are an incident.
> - Secrets in git HISTORY are public even after the file is deleted from `HEAD`.
>   Deletion is not rotation.
> - `scripts/hooks/publication-guard.js` **stops accidents, not adversaries** — the
>   claim was narrowed to exactly that by Sean on 2027-01-01, after six rounds of
>   review, and the hook's own header carries the reasoning and the four measured
>   limits. It blocks the shapes it can recognise in the sources it knows how to open.
>   It cannot recognise prose, so the judgement about metrics and identifiers is yours.
>   **Do not cite it as the control that stops a determined leak.** For that, the
>   file-scanning controls (`gitleaks` over the push range, `resident-secrets` over the
>   tree) and a rotated key are what stand up; a hook inside the agent's own process is
>   the wrong place to stand against someone who controls that process's input.
>   **It recognises Supabase's CURRENT formats as of 2027-01-01, and did not before.**
>   Its Supabase pattern was the legacy JWT shape (`eyJ….eyJ…`) alone, so it returned
>   ALLOWED for an `sb_secret_…` value — the one string the section below names as
>   never-commit — while `src/config.ts` had already moved to that format. The same gap
>   ran through the other two controls, because both are gitleaks and gitleaks ships no
>   Supabase rule; `.gitleaks.toml` now carries one, covering the range scan and the
>   resident-secrets tree scan together. `sb_publishable_…` is deliberately NOTED and
>   not blocked: it is public by design and ships in browser bundles.
>   **Three controls recognising the old format is not three controls.** They were not
>   independent — one prefix list and one scanner — and nothing said so out loud.
>   **It also reads MORE THAN ONE content source as of 2027-01-01, and did not before.**
>   Two questions live in that hook — which commands publish, and where their text comes
>   from — and only the first was kept current. It matched `gh release create`,
>   `gh gist create` and `gh api -X POST` from the start, while reading exactly one flag,
>   `--body-file`. So a release's notes file, a gist's file and a `-F body=@file` were
>   matched as publishes, scanned as command text, and allowed: **not a gap in coverage
>   but a false one**, since the hook promises in its own header to fail CLOSED on a body
>   it cannot read, and for those it did not look at all. Measured, with `--body-file` as
>   the positive control. It now reads `--notes-file`, gist positionals, `name=@path`
>   fields and `--input`, plus `gh release create` positional assets and a `=@` marker
>   behind ordinary shell quotes — those last two added 2027-01-01 after review, and
>   both reachable without any evasion at all. The release one is worth the line: the
>   gist positional branch was written for exactly that shape and its sibling two lines
>   away in the same list was not given one, so release ASSETS went unopened while
>   release NOTES were read. **Adding the instance instead of the rule is this repo's
>   house defect one level in**; the subcommands are now a table over one loop.
>   **Ask of any scanner: which SOURCES does it open, not only which SHAPES does it
>   know.** Both halves go stale, and the source half goes stale silently against the
>   command list in the same file.
>   **And there was a THIRD question, upstream of both, wrong in sixteen places
>   [MEASURED 2027-01-01].** Shapes and sources only matter once the hook has decided to
>   look, and that decision — `isPublishing` — was five regexes of the form
>   `\bgh\s+pr\s+create\b`. Each answered two things at once: which subcommand
>   publishes, and how the command is SPELT. Only the first was ever revisited, so
>   sixteen ordinary spellings were classified as NOT publishing and the hook exited 0
>   having scanned nothing at all — no pattern, no source, no note, no trace. Four
>   method spellings (`--method POST`, `--method=POST`, `-X=POST`, the clustered
>   `-iX POST`); six where a flag sits between `gh` and its subcommand, which is where
>   gh's own help puts `-R owner/repo`; and six subcommands never named, among them
>   `gh pr review`, `gh release edit`, `gh release upload` and `gh gist edit`. Not one
>   needs an adversary or an unusual shell. **A gate failing silently is worse than a
>   reader failing silently**, because the reader at least leaves a note. The fix is a
>   subcommand table plus one token walk (`ghSubcommands`) that the gate and the
>   positional reader both call, so the two can no longer disagree about what command
>   they are looking at — the disagreement that left release ASSETS unopened.
>   **`-iX POST` is the third clustering hole in this one file**, after `-dF notes.md`;
>   three occurrences of one shape is a missing rule, not bad luck. And the `-R` row was
>   nearly dismissed as invalid usage because a probe of it failed — with an HTTP 403
>   from this session's GitHub policy, identical WITHOUT the flag. **A negative control
>   only controls if the path you are reading passes through the mechanism you are
>   testing**; `gh -Q x/y pr create` answering "unknown shorthand flag" is what settled
>   it.
>   **Then probing the FIX found twelve more, making twenty-eight [MEASURED the same
>   day].** Three `gh api` shapes with parameters and NO method flag — gh defaults to
>   POST there, which its own help states and its own worked example uses, so the new
>   gate missed the commonest write shape by keying on the method FLAG; two where gh is
>   named by path (`/usr/bin/gh`, `./gh`); and seven subcommands carrying a body,
>   comment or description, among them `gh pr merge`, which takes a FILE and writes into
>   permanent history. **A structural fix is not a finished fix** — replacing the regexes
>   with a table is what made these one-line rows instead of twelve more regexes, but
>   writing the better structure is the moment you are least inclined to look again, and
>   the worst of the twelve was the same mistake committed *inside* the fix for it.
>   The table grows on EVIDENCE: every row was checked against gh's help for a body flag,
>   and `gh gist rename`, `gh release delete` and `gh secret set` are deliberately absent
>   with tests asserting the absence, so it reads as a decision. **And the first probe
>   mis-labelled four of its own rows** as bypasses by feeding them clean text — with
>   nothing secret there is nothing to block, so exit 0 was right. A crude probe label
>   invents findings as readily as it hides them.
>   **What it does NOT see is now four measured, pinned limits, not a vague caveat.**
>   The old wording here — "content named nowhere in the command, which is the shape of
>   the hook, not a to-do" — was true and far too comfortable: it implied the only gap
>   was content the command never mentions. Measured, the gaps include content the
>   command mentions plainly, in spellings the regexes misread — an unquoted heredoc the
>   shell expands before `gh` runs, an escaped quote that desynchronises the guard's own
>   quote-blanking (which defeated the fix written for it one round earlier), an
>   unquoted chained `gh api` that mutes the `-F` reader, and an unresolvable positional
>   that is skipped by design rather than refused. `tests/publication-guard.test.ts`
>   asserts all four still behave as the header describes, in BOTH directions: a limit
>   that closes turns the suite red, and so does a fifth limit added to the header with
>   no test behind it. That pin exists because **a stale caveat is worse than none** —
>   it sends a reader to a control that no longer covers what they think it does.
>   **CodeQL is the one control on this repo that is NOT gitleaks-shaped, and it paid for
>   itself on 2027-01-01**: it alone flagged an incomplete backslash escape (HIGH,
>   `js/incomplete-sanitization`) in a test helper for this guard, which escaped spaces in
>   a path and left backslashes alone. A path containing one therefore resolved to a file
>   that does not exist, so the test pinning the escape fix was passing on a fail-CLOSED
>   read rather than on the parse it claimed to measure — green for the wrong reason, in
>   the test written to measure exactly that distinction. Neither Strix nor the three
>   secret controls saw it, because none of them reads code for this class. **A second
>   scanner of a DIFFERENT shape is worth more than a third of the same shape.**
>   **A LEXER WOULD NOT CLOSE ALL THE REMAINING SHAPES, WHICH CORRECTS THE STANDING
>   RECOMMENDATION** [MEASURED 2027-01-01]. Nine review rounds all prescribed replacing the
>   hand-written parsing with a shell-aware lexer. Most open shapes are SPELLINGS a lexer
>   would read: `$'--body-file'`, a backslash-newline inside the flag. But `$FLAG` and
>   `--body "$(cat f)"` are EXPANSIONS — their value does not exist until bash runs, so no
>   scanner that declines to execute the command can ever see that content, however well it
>   parses. The fix there is the opposite of parsing harder: fail CLOSED when a
>   content-bearing argument still holds `$(`, a backtick or `$NAME`, as the stdin refusal
>   and the unterminated-quote fallback already do. That refuses `--body "$(date)"`, so it
>   is Sean's call. **Adopting a prescription because a reviewer repeated it nine times is
>   the same error as trusting a label**; "fixed by the lexer" would be false in the
>   familiar safe-looking direction.
>   **THE BASELINE MOVED, AND THE COMPARISON WAS GRADED BY ITS OWN AUTHOR — the durable
>   lesson of this merge** [MEASURED 2027-01-01]. Two pull requests answered the same
>   report. The second, graded on a 23-case matrix built from the shapes IT had fixed,
>   scored 23/23 against this base's 20/23, and its own PR body claimed it was "strictly
>   better than main". On the UNION of both branches' gap lists the real numbers were
>   **19/26 against 23/26**: this base was the stronger of the two, because it also read
>   release POSITIONAL assets, clustered short flags and every stdin spelling — seven
>   shapes the challenger failed open on and had never tested. The merge was very nearly
>   resolved the wrong way round on that number. **A matrix written by one implementation's
>   author measures that implementation's priorities, not coverage**; build it from the
>   union of both gap lists, or from the shapes an attacker has, and never from your own
>   fix list. The second branch did contribute two things this base lacked, now merged: a
>   positional path wrapped in a subshell or command substitution (the closing paren stayed
>   on the path, so it silently did not resolve), and the false block below.
>   **A flag that is only WRITTEN ABOUT must not be read as a flag.** Matching the raw
>   command text meant prose naming a content flag carried it: the next word was read as a
>   path, failed to resolve, and a clean publish was REFUSED. That is the cry-wolf failure
>   this guard's header warns about, and it is not hypothetical — it refused the very patch
>   that fixes it, because the patch's comments mention the flag. Flags are now filtered by
>   POSITION: a match whose flag begins inside a quoted run is prose. Two traps that cost a
>   round each, both failing OPEN: an unquoted `#` starts a COMMENT, and without that the
>   apostrophe in `# don't` opened a quoted run that swallowed the real flag below it; and
>   a scan that ends inside an UNTERMINATED quote has lost sync with bash, so the mask is
>   discarded and every match read — the older, broader, fail-CLOSED behaviour. **The test
>   for the comment case passed WITHOUT the comment fix**, because one unbalanced quote
>   tripped the fallback instead — a safety net masking the mechanism under test, for the
>   third time on this file. It now uses two apostrophes, which balance, so only the
>   comment fix can keep it green (LESSONS rule 5).
>   **The rule is "the flag BEGINS a quoted run", not "the flag is outside quotes"** — and the
>   difference was a fail-open on a command with no evasion in it at all [MEASURED 2027-01-01].
>   `"--body-file" notes.md` is ordinary quoting that bash hands to `gh` as one flag. The
>   reader wanted `=` or a space immediately after the flag, met the closing quote, and never
>   matched, so a planted key published at **exit 0 in both quote styles**. It is PRE-EXISTING,
>   not a cost of the prose filter: the base this merged from fails open on the same two
>   shapes. Two things about how it was found are the reusable part. It surfaced only because
>   the guard **refused an unrelated edit** and that prompted asking what else the quote
>   handling breaks — a false block is worth investigating for what it reveals, not just
>   silencing. And it is absent from the 26-case matrix this work scored itself on, for the
>   third time in one day: **a matrix cannot find what its author did not already suspect**, so
>   a score of 26/26 is a statement about the matrix, never about the guard.
>   **A TEST OF A TRANSFORMATION MUST USE AN INPUT THE TRANSFORMATION TOUCHES** [MEASURED
>   2027-01-01, filed by review]. The same work added a strip of a trailing `)` or backtick
>   from a positional path, for a subshell-wrapped gist. It ran unconditionally and after
>   unquoting, so `gh gist create "notes (1)"` — a file whose own name ends in `)` — was
>   truncated, resolved to nothing, and was skipped: **exit 0 on a planted key**. The test
>   written for that very strip used `report (final).md`, which ends in `d`, so the strip
>   never ran in it; it measured the untouched path and could not have caught this however
>   many times it passed. The literal name is now tried first and the strip is a fallback,
>   which needs no rule about quoting and loses neither case. **The reviewer that found it
>   was a bot, and it was right** — which is the counterweight to the entry above: bot
>   findings are checked, not believed, and on this file four were refuted by measurement
>   and two confirmed the same way. The verdict comes from the probe, not from who filed it.
>   **THE HOUSE DEFECT RECURRED ONE COMMIT AFTER THIS HEADER NAMED IT, IN THE FIX ITSELF**
>   [MEASURED 2027-01-01]. The quoted-flag fix was applied to the long body and notes flags
>   and not to `--input`, the sibling reader three lines from the end of the same function, which
>   kept the older regex. So a quoted `--input` followed by a path — ordinary quoting with no
>   evasion in it — published a planted key at **exit 0 in both quote styles**, while the bare
>   spelling blocked as the control. Adding the instance instead of the rule is named twice
>   above, and the second naming did not prevent the third instance: **a lesson in a header is
>   not a mechanism.** There is now ONE reader that every content flag calls, so a fourth flag
>   is a call rather than a copy, and `tests/publication-guard.test.ts` pins it with a clean
>   file alongside the planted one — without that control, a guard that refused every quoted
>   flag on sight would pass too. The same report named `-F ... =@path` beside it and was
>   **half right**: that reader matches the `=@` marker rather than the flag, so quoting the
>   flag cannot hide it, measured both ways. Fixing that half would have been a change with no
>   defect under it — which is why each half of a finding is measured separately.
>   **AND THE HALF LEFT UNMEASURED WAS THE NEXT ROUND'S FINDING** [MEASURED 2027-01-01]. The
>   same report named the SHORT alias beside the two above; the `=@` half was refuted, and that
>   verdict was allowed to stand for the whole report. It should not have: the short alias kept
>   a third copy of the reader, whose boundary wanted start-of-string or whitespace before the
>   flag, so a quoted flag token was preceded by a quote, matched nothing, and published a
>   planted key at **exit 0 in both quote styles**. **Refuting one half of a finding does not
>   refute the other half** — measure each, or the unmeasured one comes back a round later with
>   the same shape it always had. It now goes through the shared reader (a lookbehind boundary,
>   so the quoted-run filter can see the flag), which also removed a false block: a flag written
>   inside a title was read as a real one before.
>   **The positional strip had the same anchoring bug one level down**, filed the same day
>   against the commit that added it: it matched only at the END of a token, so a wrapper
>   followed DIRECTLY by an operator left its delimiter mid-token — `(… );` arrives as `…);`,
>   which ends in `;`. The same shapes with a space before the operator blocked, because there
>   the token does end in a paren, so the tests written for the strip could not have caught it.
>   **Twice in one file, a matcher was anchored to the spelling in front of the author rather
>   than to what the shell produces.** Widening it is safe only because the literal name is
>   tried first — that ordering, added the commit before, is what makes over-stripping free.
>   **THE FIX FOR THAT FAIL-OPEN CARRIED A FALSE BLOCK IN THE SAME EXPRESSION** [MEASURED
>   2027-01-01]. To read a flag quoted as its own argument, the reader was allowed an optional
>   quote straight after the flag. It took that quote unconditionally, so an ATTACHED quoted
>   value whose path contains a space — `-F"my notes.md"`, ordinary quoting with no evasion —
>   lost its opening quote: the value matched only as far as the space, resolved to nothing,
>   and a CLEAN file was REFUSED, where the commit before allowed it. A quote belongs to the
>   FLAG only when a space or `=` follows it, which is a lookahead, so both cases now pass.
>   **Each of the last three rounds found the defect in the previous round's fix, not in the
>   gap that was reported** — the useful habit is asking what else a change breaks rather than
>   only whether it blocks what it was written for, which is how the quoted-flag fail-open
>   surfaced too. And **the tests written for this fix were mostly undiscriminating**: of the
>   five, reverting the fix turns exactly ONE red, because the two `--body-file=` cases keep
>   their own quote and never exercise the changed code. That is the transformation/input
>   lesson three paragraphs up, reproduced in the tests for the very commit that cites it — so
>   they are labelled as controls rather than left looking like measurements. **Count the red
>   assertions; do not assume a test measures the thing it was written for.**
>   **A THIRD ANCHORING MISTAKE, IN THE FIX FOR THE SECOND** [MEASURED 2027-01-01]. The
>   positional strip was widened to take more trailing delimiters, and kept the `$`. An
>   operator that CONTINUES the token leaves the path buried mid-token: `(gh gist create
>   f.md)|cat` arrives as `f.md)|cat`, which ends in `t`, so nothing was stripped and the
>   file was never opened. Pipes, `>out`, `2>/dev/null`, `||true`, `&&cat` all take that
>   shape, and so does an unquoted `f.md|cat` with no wrapper at all — **7 of 10 shapes
>   published a planted key at exit 0**, with the one operator that does end the token
>   blocking as the control. The path is now CUT AT THE FIRST delimiter, which needs no
>   rule about which operators terminate; over-cutting stays free because the literal
>   token is tried first. **PRE-EXISTING, and measuring that is what kept the report
>   honest**: main scores 2/10 on these shapes and the pre-widening commit 2/10, against
>   this base's 3/10, so the widening fixed one and left seven — an incomplete fix, not a
>   regression. Claiming either without running both would have been a guess in whichever
>   direction flattered the branch.
>   **The reviewer ALSO found the false block above independently, and filed neither it nor
>   this as security findings** — it rated the attached-quote truncation an internal
>   correctness defect of a local pre-command hook, on the grounds that whoever runs the
>   command already holds the file, so no boundary is crossed. That reasoning is sound for
>   a threat model and wrong as a reason not to fix: this guard's failure mode is an agent
>   or a person publishing by accident, and the header's own four limits are documented
>   precisely because a guard that refuses clean commands gets switched off. **Take the
>   measurement from the probe and the severity from the threat model, and do not let a
>   low severity decide whether a defect is real.**
>   **AND THE NEXT ROUND FOUND THAT LOOKAHEAD PUTTING THE GUARD ON THE WRONG FILE**
>   [MEASURED 2027-01-01]. `-F" p.md"` — a relative path beginning with a space — satisfied
>   the lookahead, so the quote was read as the flag's closer, the leading space was eaten,
>   and the guard resolved a clean `p.md` sitting beside the planted ` p.md`. **Exit 0 after
>   genuinely scanning something: the worst shape on this file, because a scan of the wrong
>   file looks exactly like a clean scan.** A REGRESSION of the lookahead commit — main and
>   the commit before it both block it. The rule that actually decides a quote's owner was
>   already in the file: the run boundary kept for the prose filter. A quote closes the FLAG
>   only when the flag BEGINS a quoted run; otherwise it opens the VALUE's run. **Three
>   separators, two fail-opens and one false block, all from answering that question by
>   peeking at the next character — when a property keeps failing in both directions, the
>   model is wrong, not the threshold.**
>   **The first probe for it scored 7/7 ON A GUARD THAT WAS FAILING OPEN** — it used absolute
>   paths, so the quote was followed by `/` and the shape never arose. One lesson, three
>   forms now, on the same file: the test must use an input the transformation touches, count
>   the red assertions, and **reproduce a reported shape as reported before believing a
>   refutation of it.** The tests for this one needed a cwd-aware runner to hold a relative
>   path at all.
>   **Re-run every old probe after touching shared parsing, not just the one for the shape in
>   hand.** Keying the reader on the run boundary broke `"-Fpath"`, where the run closes after
>   the VALUE, into a fail-open; nothing in the new reasoning would have caught it, and the
>   probe that did was written two commits earlier for something else.
>   **A HEURISTIC STANDING IN FOR A QUESTION YOU CAN ANSWER IS THE SAME DEFECT, AND IT WAS
>   IN THE POSITIONAL READER THE WHOLE TIME** [MEASURED 2027-01-01]. "Try the literal name
>   first, cut as a fallback" was adopted precisely because it "needs no rule about
>   quoting" — and a clean decoy named `h.md)` beside the planted `h.md` resolved
>   literally, so the guard scanned the decoy and allowed the publish. **Exit 0 after
>   genuinely reading a file: the wrong-file shape again, one level down from the flag
>   reader, for the same reason.** A REGRESSION, measured on four wrapper shapes: the
>   commit before literal-first scores 6/7 against its 3/7 (main 2/7, because it cuts
>   nothing). The rule it declined to write is the one bash uses and the tokenizer already
>   records: a delimiter INSIDE quotes is part of the name, outside them it is syntax that
>   never reached the command. Quoted takes the literal and never the cut — a cut path
>   there is a file that does NOT publish, which is the same failure with the sides
>   swapped, and it was a live false block. **Reverting turns 6 red: 4 fail-opens and 2
>   false blocks**, so this one change moved both directions at once, which is the
>   signature of a wrong model rather than a threshold in need of tuning.
>   **The sweep is what kept this honest, and it also produced a false alarm worth the
>   line:** a probe that runs several guard versions prints one score each, so reading its
>   LAST line reports the baseline's score, not this branch's. Switching `head -1` to
>   `tail -1` in the sweep made a passing probe look like a 7/7 → 6/7 regression. **An
>   instrument's output format is part of the instrument** — the number was real and
>   belonged to a different guard.
>   **THE THIRD MERGE WAS THE FIRST WHERE NEITHER SIDE WAS BETTER, AND MEASURING IS WHAT
>   SHOWED IT** [MEASURED 2027-01-01]. A rewrite of the entry gate landed on main while
>   this branch was fixing the content readers. On a 21-case union built from BOTH gap
>   lists the two scored **13/21 each**, and the failures did not overlap by a single
>   case: main failed every reader shape, this branch failed every gate shape. There was
>   no side to pick, so the resolution was the union, which scores 21/21. **Build the
>   matrix from both gap lists before deciding which side wins** — the one time a matrix
>   here was built from one branch's own fixes, it scored that branch 23/23 against a base
>   that was in fact stronger.
>   **The entry gate is WIDER than every reader at once, so a gap there costs more.** If
>   `isPublishing` says no, the hook exits 0 having scanned nothing: no reader runs, and
>   no amount of work on them matters.
>   **AND GIT'S CLEAN AUTO-MERGE SILENTLY DROPPED THREE FIXES.** Only the test file
>   conflicted; the guard merged without complaint and scored 18/21, better than either
>   side and quietly missing three positional fixes, because git resolved that hunk toward
>   main. **A merge that git calls clean is not a merge that keeps your coverage** — run
>   the probes against the merged file, not against the diff.
>   **The gate rewrite itself regressed a fix its own resolved list credits.**
>   `toks.indexOf('gh')` wanted the token to BE `gh`, so every spelling the shell glues
>   together — `(gh`, `true&&gh`, `true;gh`, a backticked `gh`, `/usr/bin/gh` — hid the
>   command: **1/6 blocked**, including `true&&gh`, the exact shape recorded as fixed
>   weeks of commits earlier. Anchoring the match at the END, with only a wrapper
>   character or a path separator allowed before it, restores 6/6 without arming on a word
>   that merely ends in `gh`. Reverting it turns **18 tests red**, 11 of them pre-existing.
>   **A fix recorded as resolved is not a fix that is still there**; only a test that runs
>   keeps it, which is this file's oldest lesson arriving at the gate.
>   **My own union matrix missed that regression, for the reason this file names twice
>   above**: its one subshell case used a CLEAN file, so a guard that never read the file
>   at all scored the same as one that read it and found nothing. The case that found it
>   planted a key. **A control proves nothing about a path it does not exercise.**
>   **THE THIRD QUESTION AT THE GATE WAS NEVER ASKED AT ALL** [MEASURED 2027-01-01].
>   Which subcommand publishes, and how it is spelt, were both revisited above; whether a
>   `gh api` call carries CONTENT was not. `gh api <path> -F body=@secret.md` spells no
>   method, so it matched nothing and exited 0 — and gh's own help says the default method
>   is GET "and POST if any parameters were added", which makes the publish implicit in the
>   content flags. **PRE-EXISTING** (main fails it identically), and closing it turned four
>   shapes this repo's own probes had recorded as fail-open. **Ask what a gate reads, not
>   only what it matches** — the reading half goes stale silently, for the third time on
>   this file.
>   **The help text was wrong about `--input`, and measuring is what caught it.** The help
>   attaches the POST switch to request PARAMETERS, so `--input` reads like a GET that does
>   not publish; a first pass recorded the bot's finding as "half right" on exactly that
>   reasoning. Measured: with `--input`, and with `-f x=1`, the same endpoint is classified
>   a WRITE, while the bare path returns its JSON. **A primary source is still a claim**,
>   and the bare path is the negative control without which a 403 from a session policy
>   says nothing — the mistake this file already records one level up.
>   **A GUARD THAT CRASHES LOOKS EXACTLY LIKE A GUARD THAT BLOCKS** [MEASURED 2027-01-01].
>   The companion fix — a quoted `-` is still gh's stdin, so the refusal must compare the
>   UNQUOTED token, as every other branch in that loop already did — first named a const
>   declared eleven lines below it. That threw, the guard's own fail-CLOSED handler refused
>   every publish, and the probe read **8/8 on a guard that scanned nothing**. The planted
>   cases cannot tell the two apart; only the CLEAN-file controls can, and they are what
>   caught it across four separate probes at once. **Fail-closed behaviour is the one place
>   a green measurement is least trustworthy** — pair every planted case with a clean one.
>   **"THE TWO CAN NO LONGER DISAGREE" WAS WRONG ONE ARRAY DEEPER** [MEASURED 2027-01-01].
>   The merge above put a single token walk behind the gate and the positional reader, and
>   said in its own commit message that the two could no longer disagree about what command
>   they were looking at. They still did: the gate was handed the UNQUOTED tokens while the
>   verb was then looked up in the RAW ones, so a quoted verb was judged publishing and
>   then read nothing — the branch skipped and a planted key published at exit 0. The
>   quoted NOUN blocked, because only the noun went through the unquoted list, and that
>   asymmetry is what located it. **Sharing a function is not sharing a view**; ask which
>   SPELLING each caller passes, not only which function it calls.
>   **And upstream of both, a quoted command substitution was not a command at all.** A
>   double-quoted `$(…)` came back as ONE token that no pattern could match, so a gh
>   invocation wrapped in one never armed the gate. bash RUNS what is inside such a run;
>   single quotes take no substitution and stay literal. Writing that asymmetry down as
>   bash's own rule, rather than as "unwrap things that look wrapped", is what keeps the
>   single-quote case correct instead of merely safer. Both PRE-EXISTING — main fails each
>   — and neither needs an adversary or an unusual shell.
>   **The guard refused two of this work's own commands**, once on a commit message that
>   named a field-marker path literally, and once on a patch whose comment text armed the
>   gate and sent the positional reader into a repo file. Both were fixed by rewording the
>   input, never by loosening the guard (LESSONS rule 9) — but they are the cry-wolf cost
>   this header warns about, measured on its own author twice in one day.
>   **AN EXCEPTION THAT RAN FIRST UNDID THE CHECK IT QUALIFIED** [MEASURED 2027-01-01].
>   The `gh api` content gate shipped with a safe-method exception in the same commit, and
>   that exception scanned the WHOLE command and was tested BEFORE the write checks. Any
>   GET-like token anywhere therefore vetoed a real write: a duplicate `-X GET` after an
>   explicit POST published a planted key at exit 0 where the previous commit **blocked**
>   it, and a method belonging to a chained command, or merely named in a comment,
>   cancelled the new content check in three more shapes. **4/9 before the fix, 9/9 after.**
>   **Measuring the commit BEFORE is what separated the one regression from the three
>   pre-existing gaps** — without it the report would have been "five fail-opens", which
>   flatters the branch, or "a new hole", which condemns it; neither is what happened.
>   **An exception is written after the rule it qualifies, and scoped to the thing it
>   speaks for.** Flags belong to one invocation, so the scan now stops at a shell boundary
>   or a comment — reading the whole line let a `curl` speak for a `gh api` call.
>   **And content outranks the method, which removed the last shape without the quote
>   mask.** A GET-like string inside a field VALUE splits into bare tokens no scoping can
>   tell from arguments, so the fix looked like it needed the mask the content readers use.
>   It did not: gh sends a file-backed field on a GET as a query string, publishing it just
>   the same, so a body and a safe method were never in competition. **When a fix looks
>   like it needs more parsing, check first whether the rule is simply wrong** — arming the
>   gate costs almost nothing, since arming only means the readers run.
>   **The third regex-versus-token-walk disagreement on this file, fixed the third time by
>   deleting the regex.** `isApi` wanted `api` to follow `gh` immediately, which is not
>   where gh's help puts `-R owner/repo`, so the gate called a command publishing while the
>   reader called it not-an-api and never opened its `--input` file.
>   **AND THE ANCHORING MISTAKE CAME BACK AT THE OTHER END OF THE TOKEN** [MEASURED
>   2027-01-01]. The `gh` matcher allows a wrapper character only BEFORE the match, so a
>   substitution that RESOLVES to the binary split on whitespace and its second token, with
>   the closing delimiter glued on, matched nothing: `$(which gh)`, `$(command -v gh)`, the
>   backticked form and the quoted one all published a planted key at **exit 0**.
>   PRE-EXISTING — main fails all four. **Fourth anchoring mistake on this file, and the
>   first at the token's end**; three of the earlier ones were about what bash glues to the
>   RIGHT of a path, and the rule generalised in the wrong direction.
>   **The line between a gap and a limit is whether the token is VISIBLE, not how hard it
>   is to parse.** `$(which gh)` has `gh` in the text, so a scanner that runs nothing reads
>   it; a shell variable holding the binary, and a name another command assembles, do not
>   and never will. That is the
>   same distinction the lexer correction above draws, applied one level up — and both
>   directions are now pinned, the four shapes as BLOCKED and the two expansions as
>   ALLOWED, so a guard that started executing what it was handed would turn the suite red.
>   **The sweep reported a regression that was not one, for the second time, by the same
>   mechanism:** reading the last line of a multi-guard probe reports the BASELINE's score.
>   A probe written two commits earlier read 6/7 where HEAD was 7/7. The entry above
>   records this as `head -1` versus `tail -1` and it recurred anyway — **an instrument's
>   output format is part of the instrument, and knowing that does not fix the habit.**
>   **AND REPLACING THAT REGEX WITH THE TOKEN WALK PUT A FAIL-OPEN IN ITS PLACE, ON A
>   COMMAND WITH NOTHING UNUSUAL IN IT** [MEASURED 2027-01-01, filed by review against the
>   commit above]. The walk collects every token that matches a subcommand name, and a
>   flag's VALUE is a token: `--title api -F <file>` was therefore judged an api call, which
>   suppressed the short `-F` reader, and a planted key published at **exit 0** where the
>   commit before blocked it. 7/8 to 6/8. The long `--body-file` spelling kept working,
>   which is what located it — only the short reader was behind that gate.
>   **Both directions of the guess cost a fail-open**, over-detecting skipping one reader
>   and under-detecting the other, **which is the signal that the guess was the defect
>   rather than its threshold** — the same conclusion this file reached about the
>   safe-method exception an hour earlier, reached again because the first fix deleted a
>   regex and kept the question. gh tells a field from a body file by the VALUE's shape,
>   not by the subcommand, so the reader now runs for every publishing command and steps
>   aside for a `key=value`. The cost is stated rather than implied: a body-file path
>   containing `=` is stepped over, and a test pins it so it cannot widen unnoticed.
>   **ONE OF THE FOUR DOCUMENTED LIMITS CLOSED AS A SIDE EFFECT, AND THE PIN IS WHAT SAID
>   SO.** Limit 3 — a chained `gh api` muting the `-F` reader — existed only because of
>   that same gate, and the suite went red on the limit's own test the moment the gate
>   went. Its stated cause, "splitting on `&&` is itself shell parsing", **described the
>   workaround rather than the defect**, which is why closing it took a deletion and not a
>   parser. A limit that reads as unclosable is worth re-reading after any change to the
>   mechanism underneath it; the pin exists because a stale caveat sends a reader to a
>   control that no longer covers what they think it does.
>   **ONE END WIRED IS WORSE THAN NEITHER, AND THAT WAS THIS GUARD FOR TWO COMMITS**
>   [MEASURED 2027-01-01, filed by review]. The tokenizer was taught that a substitution
>   inside DOUBLE quotes is a command bash runs; the quote mask, which every content-flag
>   reader consults, was not. So the gate armed on a quoted `$(gh … --body-file <file>)`
>   while each flag reader skipped the interior as prose — **exit 0 after arming, which
>   reads exactly like a clean scan**. LESSONS rule 2 names this shape: a half-wired
>   mechanism turns a known gap into false coverage, so you stop looking.
>   **What made it half-wired is worth the line:** the POSITIONAL reader worked in that
>   position from the start, because it reads tokens rather than raw text, so the same
>   commit improved one reader and left the other. **INCOMPLETE FIX, not a regression** —
>   the flag shapes fail open identically on the commit before, measured both ways, and
>   calling it a regression would have been the flattering error in the other direction.
>   **Ask which REPRESENTATION each consumer reads, not only whether they share a rule.**
>   Two commits earlier this file recorded that sharing a function is not sharing a view;
>   here the rule was written down in one place and simply never reached the other, which
>   is the same defect with no function in common at all.
>   The cost is recorded rather than implied: a content flag written INSIDE a substitution
>   is now read as real, so `--body "$(echo --body-file nope.md)"` is REFUSED though bash
>   would publish that command's output and not the file. Fail-closed is the documented
>   direction where the guard cannot tell a command from its text, and a test pins it.
>   **UNMASKING AN INTERIOR IS NOT THE SAME AS READING IT: A ONE-BIT FIX MET A TWO-BIT
>   QUESTION** [MEASURED 2027-01-01, filed by review against the commit above]. That fix
>   marked the inside of a double-quoted substitution not-prose by JUMPING to its closing
>   delimiter, which records nothing WITHIN it — and the flag readers consult two arrays,
>   not one: `starts` is how they tell a flag that BEGINS a quoted run from one merely
>   written in prose. A flag quoted as its own argument inside the substitution therefore
>   matched neither spelling and its file was never opened. The interior is now SCANNED AS
>   A COMMAND — push the quote state, carry on with none open, restore it at the matching
>   delimiter — so inner runs are recorded like any others. **Ask what a consumer READS,
>   not only whether the value you set is visible to it**; the previous round's lesson was
>   which representation each consumer reads, and this is the same question one field in.
>   **It also closed the old scan's own blind spot for free:** counting parens without
>   knowing about quotes ended a substitution early at a `)` inside an inner quoted
>   argument. A model that matches bash removes defects that were never reported.
>   **And the FLAG readers were the last path-reading branch without the quoting rule**, so
>   a flag path inside a substitution kept its `)`; a clean decoy of that exact name beside
>   the planted file was scanned instead — the wrong-file shape, exit 0 after genuinely
>   reading something. Three readers share one `shellPath` now.
>   **BOTH INCOMPLETE FIXES, NOT REGRESSIONS, and only running the earlier commits says
>   so**: 1/10 on main, 3/10 before the unmask, 4/10 with it, 7/10 with the path rule,
>   10/10 after — monotonic, so each round improved something and none went backwards. The
>   review's account of the CAUSE was exactly right and its framing implied a regression;
>   **take the cause from the reviewer and the direction from the measurement.**
>   **THE GATE GUESSED WHICH TOKENS A FLAG CONSUMES, AND A FLAG'S VALUE IS A TOKEN**
>   [MEASURED 2027-01-01, filed by review]. The verb was "the first token that is not a
>   flag", so `gh pr -R owner/repo create` — the spelling gh's own help gives for that
>   flag — handed back `owner/repo` as the verb, which matches no subcommand, and the gate
>   called an ordinary publish not-publishing. **No reader ran at all**, which is the
>   widest failure available here. Five nouns × both flag spellings, plus a quoted path
>   after a `gh api` field marker (`-F body=@"notes.md"`, the natural spelling for a path
>   with a space in it): **4/12 → 12/12**, and **BOTH PRE-EXISTING** — identical on main
>   and on the two commits before, so neither is a regression of this branch.
>   **Checking the binary is what made these findings real rather than invalid usage.**
>   `gh pr -R o/r create --help` prints the same help as `gh pr create --help`, with the
>   bare spelling as the control — the check this file already prescribes after a probe of
>   this very shape was nearly dismissed on a 403 that had nothing to do with the flag.
>   **Third time a guess at the gate has been replaced by the question gh itself answers**,
>   after the method spellings and the subcommand walk. gh finds a SUBCOMMAND NAME among
>   the arguments, skipping flags and their values, so the verb is now the first token that
>   IS one of the noun's verbs. **Over-detecting is free at the gate and nowhere else** —
>   arming only means the readers run — and a control pins that `gh pr list --search
>   create` still exits 0, so the fix does not buy coverage with the cry-wolf failure.
>   **And the two path readers answered the same question with different rules.** The `=@`
>   reader and the positional reader both ask which name the shell handed over; only the
>   positional one carried the four rounds of corrections that question took here. They
>   share one function now. A fourth copy is how the house defect recurs — which this file
>   has already recorded happening one commit after it named it.
>   **AND THE SAME GUESS WAS STILL THERE ONE TOKEN ALONG, TWICE** [MEASURED 2027-01-01,
>   filed by review]. Finding the verb by name fixed which token is read and left two
>   one-character tests in place. The walk tested a flag's VALUE as a shell operator, so a
>   quoted `;` passed to `-R` ENDED it and the gate called an ordinary publish
>   not-publishing — no reader ran at all. And it took the FIRST verb name it met, so a
>   `-R edit` before the real verb resolved to `edit`, and the positional reader, which
>   looks up `release create`, found nothing and never opened the asset. The path rule had
>   the same shape: it tested a token's first character for a quote and then cut at every
>   delimiter, so an ESCAPED one (an ordinary file whose name contains a semicolon) was cut
>   to a path that does not exist. **9/15 → 15/15, and PRE-EXISTING in every case** —
>   identical on main and on every commit of this branch, so neither is a regression.
>   **Both fixes delete the question rather than tune it, for the third and fourth time on
>   this file.** A quote character is not part of a value, a backslash protects the
>   character after it, and a delimiter is syntax only where it is neither quoted nor
>   escaped: one walk (`shellWord`) answers all three, so the cases stop competing. At the
>   gate, every verb candidate is recorded instead of the first — over-detecting is free
>   there and nowhere else, since arming only means the readers run.
>   **MEASURING EACH HALF SEPARATELY PAID FOR THE FOURTH TIME, AND IN THE OTHER
>   DIRECTION.** The review called the escaped-delimiter shape a fail-open that scans a
>   clean prefix decoy. Measured, it fails CLOSED — and REFUSES a clean file of that name,
>   which is the cry-wolf cost this header warns about, not a leak. The fail-open it
>   described is real one reader along, where a quote INSIDE a token — ordinary bash that
>   publishes the concatenated name — ended the capture, so the guard scanned a clean decoy
>   matching the prefix while the planted file published. **Half a finding can be wrong in
>   the direction that sounds worse**, and both halves came from one wrong model, the
>   signature this file already records.
>   **THREE INSTRUMENT ERRORS IN ONE ROUND, ONE OF THEM NEW AND WORTH THE LINE.** Reading
>   `tail -1` of a multi-guard probe reported the BASELINE's score for the third time. A
>   probe handed a RELATIVE guard path while it runs in a temp directory exited 1 on every
>   case and scored 0/7, which reads exactly like a catastrophic fail-open until you notice
>   the clean control failed too. And two substitutions written to BREAK a mechanism
>   silently did not match, so the suite stayed green on a mechanism that was never broken
>   — **"green after breaking" and "the test measures nothing" are the same output**, and
>   only asserting that the edit applied tells them apart. A red-first check needs its own
>   control.
>   **AND THE HOUSE DEFECT RECURRED A FOURTH TIME, ONE COMMIT AFTER THE FIX WHOSE RULE IT
>   NEEDED** [MEASURED 2027-01-01, filed by review]. The verb walk was taught that a quoted
>   delimiter is an argument. Its sibling four lines away — `invocationTokens`, which scopes
>   the `gh api` content gate to one invocation and asks the identical question — kept the
>   old rule. So `gh api <path> --template '#x' -X POST -F body=@<file>`, ordinary gh usage,
>   was CUT before its write flags: the gate saw neither a method nor a content argument and
>   exited 0 on a planted key, in three spellings. **A REGRESSION of this branch, not a
>   standing gap** — main blocks all three, because the invocation scoping that truncates is
>   itself something this branch added to stop a GET-like token elsewhere in the line vetoing
>   a real write. **Measuring main is the only thing that told those apart**, and the
>   flattering reading was available in both directions. There is one `isShellBoundary` now,
>   so a fifth caller is a call. The entry above says a lesson in a header is not a
>   mechanism; this is that sentence being proved one commit later by its own author.
>   **THREE OF THE FOUR FINDINGS DID NOT REPRODUCE, AND SAYING SO TOOK TWO PROBES.** A `)`
>   in a `case` pattern, in `${...}`, in nested parens, in arithmetic, inside an inner quote
>   and in an unclosed substitution all BLOCK — the mis-count is real and self-corrects into
>   the fail-CLOSED fallback. **CORRECTION, 2027-01-01: the `case` half of that is FALSE, and
>   it is now KNOWN LIMIT 5.** The probe behind it put the real content flag OUTSIDE the
>   substitution, where it is read whatever the mask does, so it measured a different
>   arrangement and the block proved nothing about the shape reported. With the publishing
>   command INSIDE the substitution a planted key publishes at exit 0, on this branch and on
>   main alike. **A refutation is a measurement and needs the same controls as a
>   confirmation** — this file says so one paragraph below, and the paragraph above is what
>   it was written about. Quotes in a heredoc body block. The desync-plus-quoted-flag
>   shape blocks in every spelling but one, and **that one is not valid bash**: `bash -n`
>   answers `unexpected EOF while looking for matching "`, with the closed-quote control
>   parsing cleanly, so the command cannot run and therefore cannot publish. **Checking the
>   shell or the binary is what separates a gap from invalid usage, for the third time on
>   this file** — and the first probe of these shapes was too kind to the branch, so the
>   second used the mechanism each finding described rather than my paraphrase of it.
>   Refuting a finding is a measurement and needs the same controls as confirming one.
>   **AND THE PROBE WRITTEN FOR THE NEXT FINDING AGREED WITH THE DEFECT, BECAUSE `\\`
>   COLLAPSES TOO** [MEASURED 2027-01-01, filed by review]. Inside a DOUBLE-quoted run bash
>   escapes only `$`, a backtick, `"`, a backslash and a newline; before an ordinary
>   character BOTH characters are literal, which is how every Windows path survives Git
>   Bash — the operator's own shell. `shellWord` dropped the backslash unconditionally, so
>   `"C:\Users\n.md"` resolved to a name that does not exist and the positional was SKIPPED:
>   **exit 0 on a planted key, with a clean decoy at the stripped name**. A REGRESSION of the
>   `shellWord` commit — the commit before it scores 5/7 against its 3/7 — and the tests
>   written for that commit all used `\\`, which bash collapses as well, so they matched the
>   defect exactly and could never have caught it. **The transformation/input lesson has now
>   cost a round in the tests AND in the first probe of the fix**: that probe also used `\\`,
>   scored the guard 5/7, and only naming the single-backslash shape the review actually
>   described turned it into a measurement. Ask bash what it produces before asserting what
>   the guard should read.
>   **One level up, the tokenizer and the mask disagreed about that same character.** `"[^"]*"`
>   ended a quoted run at an ESCAPED quote, so `"say\"x.md"` split into two tokens and
>   neither resolved — while the quote mask, a separate walk, had honoured backslashes from
>   the start. **PRE-EXISTING**, every earlier commit included, so not part of the regression
>   above; each half was measured separately, for the fifth time on this file. Two
>   representations of one command is the defect this header already records twice; the cure
>   is the same both times — make the rule bash's, in one place.
>   **A TOKEN WAS ONE QUOTED RUN WHERE BASH HAS A WHOLE WORD, AND THE FRAGMENT WAS READ AS
>   SYNTAX** [MEASURED 2027-01-01, filed by review]. bash JOINS adjacent quoted and
>   unquoted runs into a single word, so `"x"#y` is the word `x#y` and a `#` opens a comment
>   only at a word's START. Splitting at every run boundary handed the shared boundary test
>   a fragment `#y` whose raw text does not begin with a quote, so it was read as a real
>   shell boundary, the `gh api` invocation was cut before `-X POST` and its field file, and
>   a planted key published at **exit 0** in both quote styles. **A REGRESSION of this
>   branch** — main blocks both, because the invocation scoping that truncates is itself
>   something this branch added, which is the second time that scoping has produced a
>   fail-open of exactly this shape.
>   **The same rule closed two PRE-EXISTING shapes nobody had reported**: a noun or verb
>   spelt across runs — `gh p"r" create`, `gh pr cre"ate"`, ordinary bash that publishes —
>   matched no subcommand name, so the gate armed on nothing and no reader ran. main and
>   every commit of this branch exit 0 on both; measuring each separately is what kept the
>   regression and the standing gap from being reported as one number.
>   **AND THE SUITE CAUGHT THE FIX OVER-CORRECTING, WHICH NO PROBE OF MINE WOULD HAVE.**
>   Letting a quote open a run mid-word also let an apostrophe inside a `#` comment open one
>   that spanned LINES and swallowed the real flag below it — the precise defect an existing
>   test was written for, red within a minute. A run must close on its own LINE, and a quote
>   that never closes is an ordinary character, which is what the old whitespace-delimited
>   rule did by accident. **The regression test for a past round is the only instrument that
>   measures a fix you did not think to probe.**
>   **`unquote` was the second rule, and it stripped one leading and one trailing quote** —
>   right for a single-run token, wrong for every joined one. It calls `shellWord` now, the
>   walk the path readers already use, so there is one unquoting rule instead of two that
>   disagree: the same cure as the tokenizer-versus-mask split one entry above, for the same
>   cause one field along.
>   **A SECOND REVIEWER, A DIFFERENT MODEL FAMILY, FOUND A FALSE CLAIM IN MY OWN PR BODY —
>   AND IT WAS RIGHT.** The body said a path containing `=` was "now settled by asking the
>   filesystem", while a test in the same branch pins that it is **stepped over**, and a
>   later paragraph of the body lists it as knowingly open. Measured: only the SHORT `-F`
>   alias skips it, the long flag reads the file, and the skip is by SHAPE, not by asking
>   the filesystem — so the body was wrong about the mechanism as well as the outcome. That
>   is the second false claim this session's PR body has carried, both caught by automated
>   review and neither by me. **A body that argues for its own branch needs the same
>   controls as a probe**; the cheapest one is to re-read it against the tests it cites.
>   **A THIRD ONE, AND IT CLAIMED THIS REPO'S OWN HOUSE RULE HAD BEEN FOLLOWED** [MEASURED
>   2027-01-01, filed by the same reviewer]. The body said content sources were found by a
>   **rule, not a list** (`--*-file`), *because a hand-maintained flag list fails silently
>   and in the safe-looking direction* — citing the jest `roots` lesson above by name. The
>   implementation is `BODY_FILE_FLAGS`, a two-entry list, so the sentence asserted adherence
>   to the rule it quotes while doing the opposite. **Claiming you followed a house rule is
>   the most flattering false claim available, because it reads as virtue rather than as a
>   measurement** — and it cost nothing to check: one `grep` for the constant settles it.
>   The list is left as a list, said out loud rather than dressed up: `--body-file` and
>   `--notes-file` are the only long content flags the CLI documents, so a rule would have no
>   defect under it today, and a third flag arriving is the event that changes that.
>   **A FOURTH, AND THE HARDER SUB-CLASS: TRUE WHEN WRITTEN, FALSIFIED BY MY OWN LATER
>   COMMITS** [MEASURED 2027-01-01, filed by the same reviewer against `30fff02`]. The body
>   said flags were *read from tokens and matched as whole tokens*, which the exact-token
>   matcher did do — until the merge with main and the quoted-flag fixes replaced it with
>   regex matching over the command text plus the quote-mask filter. The sentence stayed, and
>   it is **backwards about the rule that replaced it**: a quoted flag beginning its own run is
>   deliberately read as REAL, because treating it as prose was the measured fail-open
>   `"--body-file" notes.md`. **Nothing was invented to flatter the branch — the code moved and
>   the prose did not**, which is rule 10 and is why a stale description of a control is worse
>   than none: it sends a reader to a mechanism that no longer covers what they think it does.
>   **`gh gist edit` HAS TWO CONTENT SOURCES THIS GUARD NEVER LEARNED, AND THE HALF IT BLOCKS
>   IT BLOCKS BY ACCIDENT** [MEASURED 2027-01-01; NOT pinned by any test, so read this as a
>   recorded gap and not as coverage]. `--add <file>` publishes a local file, and the SECOND
>   positional replaces a gist file from one (`gist edit <id> -f hello.py hello.py`, from gh's
>   own help). `POSITIONAL` gives `gist` a skipFirst of 0, right for `create` whose first
>   positional IS the file and wrong for `edit` whose first positional is the gist ID. Measured
>   over 7 spellings with a clean control each: HEAD 5/7, main 5/7, `7586315` 1/7 — so
>   **PRE-EXISTING, and the coverage arrived with the gate rewrite rather than by design**. The
>   two that publish a planted key at exit 0 are the ATTACHED spellings, `--add=<file>` and
>   `-a<file>`, ordinary pflag usage with no evasion in it. The space-separated forms block only
>   because the positional reader does not know the flag takes a value, over-reads the next
>   token as a positional and resolves it; attached spellings leave no token to over-read.
>   **Coverage that depends on a reader's mistake is not coverage** — it is a green reading
>   that measures something other than what you think, and it disappears the moment that
>   reader is made correct about flag values. Found in a review's STATUS LINE, not in a filed
>   finding: the thing it was probing was worth probing myself.
>   **A SEPARATOR IS BASH'S, NOT JAVASCRIPT'S, AND A VALUE IS A WHOLE BASH WORD** [MEASURED
>   2027-01-01, filed by review, BOTH PRE-EXISTING]. JS `\s` matches a non-breaking space, a
>   form feed and U+FEFF; bash splits on space, tab and newline alone, so `x\u00a0#y` is ONE
>   word -- `printf` prints `[x #y]` -- and its `#` opens no comment. The comment mask read
>   it as one, masked to end of line and dropped the real content flag after it: **exit 0 on a
>   planted key**. main fails CLOSED on that shape instead, refusing the clean publish, so
>   this branch had **traded a false block for a leak on one valid character** -- a trade
>   nobody chose, because nobody asked which characters the two disagree about. Fourth time a
>   matcher here was anchored to the author's idea of a separator rather than to what the
>   shell produces.
>   **And the content-flag value groups matched ONE quoted run where bash builds a WORD.**
>   `--body-file "x"y.md` is the single word `xy.md`; the reader captured `"x"`, resolved a CLEAN
>   decoy named `x` sitting beside the planted file and allowed the publish -- the wrong-file
>   shape, a real scan that reads exactly like a clean one -- **while a clean joined name was
>   REFUSED** because the prefix does not exist. Moving in both directions at once marks a
>   wrong model rather than a mistuned threshold, for the fourth time on this file. `TOKEN_RE`
>   learned joined words a few commits earlier and this reader did not: **one end wired is
>   worse than neither**, and here no function was shared at all -- the rule simply never
>   reached the second place, which is the same shape as the mask that was taught about
>   substitutions while the flag readers were not.
>   Measured across 9 cases with a clean control each: main, pre-`shellWord`, the joined-word
>   commit and the escape commit all score **5/9**, identically, so neither is a regression of
>   anything on this branch; after the two fixes, **8/9**.
>   **CORRECTION to the `gist edit` entry above, 2027-01-01: my measurement was INCOMPLETE and
>   I reported it as the finding.** I probed only the id-first ordering (`gist edit <id>
>   --add <file>`). The review's ordering puts the flag FIRST, and that fails too, by a
>   different mechanism -- the path is skipped as a flag's value rather than over-read as a
>   positional. So 5/7 described my own case list, not the shape's reach. **A matrix cannot
>   find what its author did not suspect** is recorded three times above about other people's
>   matrices; this is it applied to mine, one level down, in the same hour.
>   **THE SUITE CAUGHT A WRONG CONTROL, WHICH IS THE LAST PLACE I EXPECTED ONE.** A new
>   control asserted that the LONG flag with an attached quoted value should block. It went
>   red, and the code was right: bash joins that into a single word that is no flag at all, so
>   gh publishes nothing and exit 0 is correct; attached values are a SHORT-flag spelling.
>   Measured on the previous commit too, so not a regression. Checking the binary is what
>   separates a gap from invalid usage -- third time on this file -- and a control is the one
>   assertion whose own correctness nothing else checks.
>   **THE INSTRUMENT ERROR AND ITS OVER-CORRECTION, IN ONE ROUND.** Sweeping ~40 probes with
>   `head -1` reported the BASELINE's score for the fourth time on this file. Then, finding
>   that only 4 of them read a guard path from `argv`, I announced that the whole sweep had
>   measured snapshots and proved nothing. **That was wrong too**: each pinned probe's `HEAD`
>   entry points at the live working-tree file, and only the commit LABEL beside it is stale.
>   A label is not a reading -- and that rule cuts toward the alarming conclusion as readily
>   as the comfortable one, so an over-correction needs the same check as the claim it
>   replaces: read what the instrument opens, not what it calls itself.
>   **THE MASK CALLED AN ESCAPED CHARACTER PROSE, AND THE OPERATOR'S OWN BINARY WAS NOT
>   RECOGNISED** [MEASURED 2027-01-01, filed by review, over 10 cases with a clean control
>   each]. bash drops a backslash before an ordinary character, so `\\--body-file f.md` is
>   the ordinary flag -- `printf` prints `[--body-file][f.md]`. The comment/quote mask
>   marked BOTH the backslash and the character after it, so the reader's match began on a
>   masked index, was filtered out as text, and a planted key published at **exit 0**. And a
>   path holding a BACKTICK substitution was cut at the backtick to exactly its prefix, so a
>   clean decoy of that name beside the planted file was scanned and the publish allowed --
>   the wrong-file shape, a real read that looks like a clean one. The `$(` spelling failed
>   CLOSED only because its cut resolves to nothing: **that difference was luck, not
>   coverage.** Both are REGRESSIONS of this branch -- main blocks each, by failing closed on
>   a path it cannot resolve rather than by reading the right file.
>   **And the gate did not know the binary's name on Windows, which is the platform this
>   file documents the operator as running.** The matcher wanted a token ending in a literal
>   `gh` with a path prefix of `[^\\s]*\\/`, so the `.exe` spelling and a quoted install path
>   containing spaces matched nothing: the gate called an ordinary publish not-publishing and
>   **no reader ran at all**, the widest failure available here. PRE-EXISTING -- main fails
>   both -- and it is the one gap on this file that lands squarely on the one machine
>   `resolveCandidate` exists for. 5/10 before, 8/10 after; the two remaining are clean
>   controls that main refuses identically, so the fix removed four leaks and added no
>   refusal that was not already there.
>   **MY OWN FIX FOR THE SUBSTITUTION BROKE THREE OLD PROBES, AND ONLY THE SWEEP SAID SO.**
>   A backtick is PAIRED: an unpaired trailing one is the CLOSER of a substitution wrapping
>   the whole command, which hands the path plus a delimiter. Treating every backtick as an
>   opener withheld the cut there, lost the path entirely, and turned three shapes that had
>   been green for commits back into fail-opens at exit 0. Nothing in the new reasoning would
>   have caught it; the probes written for other shapes did. **Sixth time a matcher here was
>   anchored to the author's idea of a character rather than to what the shell does with it**,
>   and the second time the sweep rule has paid for itself on this file.
>   **ONE HALF OF THAT FIX MEASURED NOTHING, AND THE RED-FIRST COUNT IS WHAT EXPOSED IT.**
>   The gate fix shipped with the pattern widened AND the token unquoted; reverting the
>   unquoting turned **zero** tests red, because the existing trailing-quote strip plus the
>   widened path part already read a quoted install path. It was removed rather than left
>   looking like coverage. **An addition that no assertion can distinguish is surface area**
>   -- and a break that leaves the file syntactically invalid measures nothing either: the
>   first attempt at this one reported `0 total`, which reads like a pass and is not one.
>   **The guard refused one of this work's own commands for the third time**, on a comment
>   that named a gist-create invocation: the gate armed on the prose and the positional
>   reader resolved a repo file that legitimately names the project ref. Fixed by rewording
>   the input (LESSONS rule 9), and recorded because it is the cry-wolf cost this header
>   warns about, measured on its own author again.
>   **A LINE CONTINUATION IS A SEPARATOR, AND NOT EVERY `|` OR `(` IS AN OPERATOR**
>   [MEASURED 2027-01-01, filed by review, BOTH REGRESSIONS of this branch]. bash removes
>   `\\` + newline outright, so a flag continued onto the next line reaches gh as the
>   ordinary pair -- `printf` prints `[--body-file][f.md]`. The reader's gap between a flag
>   and its value wanted `[=\\s]+`, which a backslash is not, so it matched nothing and a
>   planted key published at **exit 0**. And inside `[[ =~ ]]` a `|` or `(` is REGEX, not a
>   shell operator, so a `#` after either opens no comment; the mask read one, masked to end
>   of line and dropped a real content flag further along the SAME line, in both spellings.
>   **main blocks all three, by failing CLOSED**, which is what made them regressions rather
>   than standing gaps -- 6/8 against this branch's 5/8, and 8/8 after. The cost is stated:
>   after a genuine pipe a `#` really does begin a comment, and the mask now reads that
>   comment's text as real. Sixth and seventh separator mistakes on this file, both from
>   deciding what ends a word without asking bash.
>   **AND ONE OF THE SAME REPORT'S FINDINGS WAS STALE AGAINST THE BRANCH IT WAS FILED ON.**
>   An ANSI-C quoted flag (`$'--body-file'`) was reported as publishing unscanned; measured,
>   it BLOCKS here in both directions and **fails open on main**. It is now pinned as a
>   control, so main's gap cannot be reintroduced quietly. A report names the commit it ran
>   against, and on a branch that moves every few minutes that commit is often not HEAD --
>   **re-measure a finding on the code you actually have before crediting or refuting it**,
>   which cuts both ways: three of this report's findings were real and this one was not.
>   **COVERAGE THAT DEPENDED ON A READER'S MISTAKE FINALLY COST SOMETHING, AND THE GATE DID
>   NOT KNOW TWO SPELLINGS OF ITS OWN BINARY** [MEASURED 2027-01-01, filed by review, over 11
>   cases with a clean control each, BOTH PRE-EXISTING]. `gh gist edit --add <file>` publishes a
>   local file, and nothing read it. The entry above recorded that four of its spellings blocked
>   anyway -- by the POSITIONAL reader over-reading the flag's value as a positional -- and said
>   such coverage is not coverage. The three ATTACHED spellings, ordinary pflag usage, published a
>   planted key at **exit 0**, and so did every spelling with the flag written BEFORE the id. The
>   flag is read as a flag now, through the one shared reader. The long spelling runs for every
>   publishing command -- no other documents it, so reading it always costs nothing and keeps the
>   fail-CLOSED direction even where the gate cannot name the subcommand, which is the failure
>   this file records twice from putting a reader behind a subcommand guess. The SHORT one cannot:
>   `-a` is `--assignee` on `gh pr create`, so an unscoped reader takes a username as a path and
>   REFUSES a clean publish. **That control is the one assertion that decides the design**, and
>   unscoping the flag turns it red and nothing else -- the cry-wolf cost, measured rather than
>   argued.
>   **And `$'gh'` and `$"gh"` are ordinary bash that the gate called not-publishing**, so no
>   reader ran at all. The fix for it is the reusable part: widening the matcher changed NOTHING,
>   because the gate looks the binary up in the UNQUOTED array and `unquote` does not know ANSI-C
>   quoting -- it returns `$gh`, with the marker the matcher needs already gone. **Which
>   SPELLING each caller passes, for the third time on this file**, and the third time the first
>   fix was in the right function and the wrong array. Both spellings are tested now.
>   4/11 on main and on every commit of this branch, 11/11 after; two older probes rose from 8/9
>   and 5/7 to 9/9 and 7/7 on the gist fix alone. Red-first 3, 2, 1, 2 and 2 by mechanism.
>   **A FIFTH FALSE CLAIM IN MY OWN PR BODY, AND THE HARDER SUB-CLASS AGAIN** [MEASURED
>   2027-01-01, filed by the Codex reviewer, not by me]. The body said **every new assertion was
>   watched go red first**. That was true of the 72 it described and is false of the branch: later
>   commits deliberately added CONTROLS -- assertions that cannot go red, because a control's job
>   is to stay green -- and this file's own entries record the counts (4 of 5, then 4 of 7, now 10
>   of 12). So the sentence claims rule 5 for assertions this file elsewhere labels as not
>   measuring anything. **Nothing was invented to flatter the branch: the tests moved and the
>   prose did not**, which is rule 10 and the same sub-class as the fourth. The cheapest guard is
>   the one that caught it: re-read the body against the counts it cites, every round, because a
>   claim that was true when written needs re-measuring exactly as much as a new one.
>   **"A PARTNER IN THE SAME WORD" WAS THE WRONG QUESTION, AND THE FIX FOR IT TRADED A FALSE
>   BLOCK FOR A LEAK** [MEASURED 2027-01-01, filed by review against the commit that added it].
>   A backtick substitution whose body holds a SPACE has its partner in a later token: bash
>   builds ONE word from it -- `printf` prints `[fx.md]` -- while this tokenizer splits it in
>   two. So no token held a pair, the trailing-delimiter cut ran, the path became a bare prefix,
>   and a clean decoy of that name beside the planted file was scanned. **A REGRESSION in the
>   direction that matters: main REFUSES that command** -- a false block, by failing closed on a
>   path it cannot resolve -- **and this branch ALLOWED it.** Measuring main is what separated
>   those; calling it a standing gap was the flattering reading and was available.
>   **The test that holds is POSITIONAL and has nothing to do with pairing.** A backtick at a
>   token's END closes a substitution wrapping the command, which is the shape the earlier commit
>   was written for; anywhere else it OPENS one, whether or not its partner landed in this token,
>   and an unresolvable expansion is the documented limit -- fail CLOSED, where main already sat.
>   Eighth separator-or-delimiter mistake on this file, and the second in the same three lines.
>   **The cost is pinned rather than implied**: a CLEAN file of that name is refused too, and a
>   test says so, so if it ever allows, the guard has started resolving expansions and the header
>   must be rewritten. Two of the reported shapes did NOT need fixing and saying so took probes:
>   `$'gh.exe'` and `$"gh.exe"` already blocked here (the commit before closed them), and the
>   two-heredoc quote-mask shape blocks on main and on every commit of this branch. **Three of
>   four reported shapes reproduce only if you run them** -- and the fourth, an unresolvable
>   positional, is KNOWN LIMIT 4 working as written, not a defect.
>   **I COMMITTED THE "ONE END WIRED" DEFECT MYSELF, ONE COMMIT AFTER FIXING THE SHAPE IT
>   BELONGS TO** [MEASURED 2027-01-01, filed by review]. `shellWord` never knew ANSI-C or locale
>   quoting: bash treats a `$` before a quote as part of the QUOTING, so the ANSI-C spelling of
>   `gist` is the word `gist`, and this walk returned it with the dollar still attached. EVERY
>   consumer of the unquoted array therefore missed it -- the noun, the verb, `isApi`, and the
>   binary. The commit before worked around it for the BINARY alone, by testing the raw spelling
>   at the gate, so the gate then armed on a quoted api call carrying a file-backed field while
>   `isApi` still said no and the field reader never ran. **A gap closed at one end reads as
>   coverage, which is why it is worse than leaving it open.**
>   **PRE-EXISTING in OUTCOME, and only running main says so**: main exits 0 on all four shapes
>   too, because its gate never arms at all. Same answer, different mechanism -- so this is not a
>   regression, and calling it one would have been the self-flagellating error rather than the
>   flattering one. Both are errors. 4/8 before on main and on every commit of this branch,
>   8/8 after, with the rule put where it belongs: ONE walk, so the four consumers cannot
>   disagree again. Red-first 4, and the suite is what proved the controls are controls -- the
>   three flag spellings in the same report stay GREEN when the fix is reverted, because they
>   block by the older positional over-read.
>   **The third finding of that report does not reproduce in any spelling**: a flag joined from
>   quoted or escaped runs blocks on main and on every commit here. Three findings, three
>   different verdicts -- reproduced, pre-existing, and absent -- from one report, which is the
>   argument for measuring each separately rather than crediting or dismissing a report whole.
>   **AN EXPANSION INSIDE DOUBLE QUOTES WAS NOT TREATED AS ONE, AND THE LITERAL TEXT NAMED A
>   REAL FILE** [MEASURED 2027-01-01, filed by review]. bash joins a word's runs and expands
>   inside double quotes, so a name built from a literal prefix, a double-quoted substitution
>   and a suffix is ONE word -- `printf` prints the expanded name. `shellWord` asked
>   `q === null`, so it never flagged the expansion, unquoted the word to its LITERAL text,
>   and a CLEAN file of exactly that name beside the planted one was scanned while gh published
>   the secret. **Exit 0 after genuinely reading a file: the wrong-file shape, for the sixth
>   time on this file.** A REGRESSION of this branch in the direction that matters -- main
>   REFUSES that command, failing closed on a name it cannot resolve, and this branch ALLOWED
>   it. Only running main separates those, and the flattering reading was available.
>   **The intent was always to fail closed there; it held only because the literal text does not
>   usually name a real file.** That is luck, not coverage -- the sentence this header already
>   writes about the other substitution spelling -- so a PATH reader now refuses such a word
>   instead of resolving it. An inline VALUE holding an expansion is untouched, because refusing
>   those would refuse an ordinary command-substituted body and the header reserves that call.
>   **THE FIX IS TWO HALVES, AND EACH ONE ALONE MEASURES AS A NO-OP.** Detecting the expansion
>   without refusing still resolved the literal; refusing without detecting never fired. The
>   first half was written, measured against eight probes, found to move nothing, and REVERTED
>   as surface area -- which this file's own rule prescribes -- before the second half showed
>   why neither worked alone. **"One end wired" caught by measuring each half rather than by
>   shipping it**, which is the first time on this file that sequence has run the right way
>   round. Red-first 2 per half, with the single-quote control green in both: bash takes no
>   expansion inside single quotes, so that name really is the decoy and reading it is correct.
>   **The joined-word substitution at the GATE, reported beside it, is PRE-EXISTING** -- main
>   and every commit here exit 0 on it -- and the positional reader keeps KNOWN LIMIT 4 rather
>   than gaining a refusal, because refusing every unrecognised bare word is the cry-wolf cost.
>   Both recorded as open rather than quietly closed.
>   **The guard blocked two of this round's own commands, and one block was a real reading**: a
>   field marker written in a source line was read as a field and its path refused. That is the
>   pre-existing false block this header already records, met in the wild by its own author. The
>   other was my own nested quoting eating an ANSI-C run before bash ever saw it, which printed
>   nonsense a reader could have taken for a bash fact: **an instrument's own quoting is part of
>   the instrument**, now the third form of that lesson on this file.
>   **One false block left standing, deliberately.** A `=@` marker written inside a `#`
>   comment is still read, so a publish that the shell would never perform is refused. It is
>   PRE-EXISTING (main refuses it identically) and fails CLOSED, and the obvious fix —
>   filtering that reader by the quote mask — was MEASURED a round earlier to cost a
>   fail-open on `-F "body=@f.md"`, because comments and quotes share one mask array. Left
>   recorded rather than half-fixed.
>   **THE LAST TWO READERS PARSING RAW TEXT PUT THE GUARD ON THE WRONG FILE, IN BOTH
>   DIRECTIONS** [MEASURED 2027-01-01, filed by review]. `shellWord` knows bash's quoting and
>   escaping; two readers still matched the RAW command with regexes of their own and applied
>   it afterwards to the slice they had already cut. The value group `"[^"]*"` ENDS at an
>   escaped quote, so `--body-file "say\"x.md"` resolved `say"`, and a clean decoy of that name
>   was scanned while gh published the planted file — **exit 0 after genuinely reading
>   something**. A REGRESSION of the `shellWord` commit: main blocks it, though by failing
>   CLOSED on a name it cannot resolve rather than by reading the right file. **The same one
>   change closed a FALSE BLOCK in the other direction** — a CLEAN file of that name was
>   refused, on main and on every commit of this branch. A property that moves both ways at
>   once is a wrong model, not a threshold in need of tuning, which is the third time that
>   signature has appeared on this file.
>   **The field-marker reader had the same defect one quote along, and the asymmetry located
>   it.** It matched after the marker, so a quote written BEFORE the marker handed `shellWord`
>   a fragment with no opening quote; the double-quote backslash rule then did not apply and
>   `dir\notes.md` became `dirnotes.md`, a clean decoy. The quote written AFTER the marker
>   always worked, because it fell inside the capture — and main is the other way round, so
>   **neither side was better: 6/7 each, failing different spellings**. Measured across
>   main 6/7, pre-`shellWord` 5/7, the previous commit 6/7, this 7/7. Both readers now hand
>   the WHOLE word to one rule, so a fourth reader is a call rather than a copy.
>   **ONE OF THE FOUR FINDINGS DID NOT REPRODUCE, AND ONLY A CLEAN CONTROL SAID SO.** The
>   review's headline was a backslash-newline inside a quoted argument truncating the
>   invocation, named as the latest commit's own new regression. Measured: it BLOCKS on all
>   four versions with a key planted and ALLOWS with the file clean, so the guard already
>   handled it in both directions — not new, not a regression, not present. **A planted case
>   alone cannot tell a correct block from a fail-closed refusal**, and that distinction is
>   what separated this refutation from the two real findings beside it.
>   **My own first probe scored the guard `ok` while it was failing open**, because its decoy
>   carried the name I guessed (`say`) instead of the one the guard actually resolves (`say"`).
>   Reproduce a reported shape AS REPORTED before believing a refutation of it — fourth time
>   on this file, and the first where my paraphrase flattered my own branch.
>   **AND UNIFYING `unquote` BROKE THE ONE TEST THAT STILL GUESSED AT QUOTING** [MEASURED
>   2027-01-01, filed by review]. Routing unquoting through `shellWord` was recorded as a pure
>   simplification; it was not. `shellWord` drops the backslash, so an ESCAPED delimiter now
>   unquotes to a bare operator — and `isShellBoundary` asked only whether the RAW token BEGAN
>   WITH A QUOTE. So `--template \;`, an ordinary argument bash hands to gh, ENDED the
>   invocation, the `gh api` write flags after it were never seen, and a planted key published
>   at **exit 0** in three operator spellings. **A REGRESSION of that commit**: main and the
>   commit before block all three. Fifth time a guess has stood in for a question `shellWord`
>   already answers, and the fix deletes the guess: a word reports whether its FIRST character
>   was bare, and a delimiter is syntax only where it is neither quoted NOR escaped.
>   **The same escape rule was missing from the comment mask, one character further out.**
>   `x\ #y` is ONE word — `printf` prints `[x #y]` — so that `#` opens no comment and the flag
>   after it is real. The mask read only the PREVIOUS CHARACTER, saw a space, and masked the
>   rest of the line, dropping a genuine content flag: exit 0, where main blocks. Two places
>   needing one rule is the defect this header already records; here neither shared a function,
>   the rule simply never reached the second.
>   **A REFUTATION I FILED IS WRONG, AND THIS ROUND IS WHAT PROVED IT.** The third finding — a
>   `case` pattern's `)` closing a quoted substitution early — was recorded above as NOT
>   REPRODUCING. It reproduces: with the publishing command INSIDE the substitution a planted
>   key publishes at exit 0, on main too. It is **PRE-EXISTING**, so not this branch's doing,
>   and it is now **KNOWN LIMIT 5 with a pinned test** rather than a silent gap, because telling
>   that `)` from a closing one needs bash's grammar — the structural parse the owner has
>   reserved — and the narrow alternative of distrusting any interior containing `case` is
>   adding the instance rather than the rule. **Recording a limit is not the same as fixing it,
>   and a limit nobody wrote down is worse than either.**
>   Measured across 7 cases with clean controls: main 6/7, the commit before 5/7, the previous
>   commit 3/7, this 6/7 — the one remaining failure being limit 5, which main fails too.
>   Red-first 3 and 1 by mechanism; of the 7 new assertions 4 discriminate and 3 are controls.
>   **THE GATE NEVER KNEW gh's OWN DOCUMENTED ALIASES, AND THE OBVIOUS FIX IS HALF-WIRED**
>   [MEASURED 2027-01-01, filed by review]. `gh <noun> create --help` prints an ALIASES section
>   naming `gh <noun> new` for pr, issue, release and gist -- read from the binary at gh 2.89.0,
>   ordinary usage with no evasion in it. The gate compared each token against the canonical verbs
>   alone, so all four spellings were judged not-publishing and the hook exited 0 having scanned
>   nothing at all: **no reader ran**, the widest failure available here. **0/6 on main and on every
>   commit of this branch, 6/6 after** -- PRE-EXISTING, and the `gist` half was ALREADY WRITTEN DOWN
>   in this header as a known gap while the other three nouns were not. **A gap recorded for one
>   instance of a shape is not a gap recorded for the shape**, which is this file's sibling-shaped
>   hole (release assets beside release notes; a gist positional branch with no release twin) for
>   the fourth time.
>   **The reusable part is that the obvious fix was MEASURED AND REJECTED, not argued down.**
>   Adding `new` to each verb list scores **4/6**: the flag readers work, because they never consult
>   the verb, while BOTH positional readers fail open -- `POSITIONAL` is keyed on `gist create` and
>   `release create` and finds `new`. A gate that arms over a reader that skips is "one end wired"
>   in its WORSE direction, because an armed gate reads as coverage and nobody looks again. The
>   alias is resolved at the one place the verb is recorded instead, so all four consumers -- the
>   gate, the positional reader, the `gist edit` scoping of `-a`, and `isApi` -- agree by
>   construction. **Writing the rejected variant and running it is what turned a design argument
>   into a reading**; this file has twice shipped the half-wired version first and found out after.
>   **And the alias map was enumerated from the CLI, not from the report.** The report named `new`;
>   asking all 13 publishing verbs and all 5 nouns for their ALIASES showed `new` is the ONLY alias
>   any of them has, so this is ONE entry and not a per-noun table -- a table would imply a
>   variation the CLI does not have. Left as a list and labelled one, like `BODY_FILE_FLAGS`: the
>   aliases are Cobra's and exist only in help text, so there is no rule to discover, and a second
>   alias arriving is the event that makes it wrong.
>   **The cry-wolf direction is pinned, because over-detecting is free at the gate and NOT free once
>   a reader resolves a path.** A file literally named `new`, holding a planted value, sits beside
>   `gh pr list --search new` and `gh gist list new` in the tests and must not be opened: 7/7 on
>   main and 7/7 here, so the fix buys no refusal that was not already there.
>   **The sweep was a whole-output diff this time, and it is what made "nothing regressed" a
>   measurement.** All 47 probes were run against the guard with and without the change and the two
>   outputs diffed entire: the only hunks are r45's 0/6 -> 6/6 and a temp-directory name. Reading
>   one line per probe is how this file has misreported a sweep four times; diffing the whole output
>   removes the line-selection question instead of answering it more carefully.
>   **AND THE PROBE LIED ONCE MORE, IN THE SAME WAY THE HEADER ALREADY RECORDS.** Re-run after the
>   comment edit with a RELATIVE guard path, it scored 0/6 with 6 false blocks while the suite was
>   393/393 green -- node, running with its cwd in a temp directory, found no file and exited 1 on
>   every case. **The tell is that the CLEAN CONTROLS failed too**: a real catastrophic block and a
>   broken instrument differ only there. Red-first 6; of the 10 new assertions 6 discriminate and 4
>   are controls, a count taken rather than assumed.
>   **TWO VERBS THE BINARY DOCUMENTS AND THE TABLE NEVER HAD, FOUND BY ASKING IT RATHER THAN BY
>   PATCHING WHAT WAS REPORTED** [MEASURED 2027-01-01]. After the alias fix, every `gh`
>   subcommand's help was enumerated for a content-file flag instead of trusting the list. Two
>   came back that no review has ever named: `gh pr merge` and `gh pr revert` both take
>   `-F, --body-file`, and a merge commit message is published to the repository permanently.
>   Four shapes -- both flag spellings on one, the long one on the other, and an INLINE body --
>   exited 0 having scanned nothing, **0/4 on main and on every commit of this branch**, so
>   PRE-EXISTING. The inline case is the proof that the gap was the GATE: inline text is in the
>   command, which is scanned anyway once the gate arms, so exit 0 means it never armed.
>   **Enumerating the tool is the only thing that makes a hand-maintained list stop being a
>   guess**, and it is cheap: one loop over `--help`. Patching the verbs a report happens to
>   name leaves the shape intact, which is this file's house defect stated as a method.
>   **AND THE OTHER HALF OF THE SAME ROUND WAS A REGRESSION THIS BRANCH CAUSED, IN A FEATURE
>   ADDED TO FIX A FALSE BLOCK** [MEASURED 2027-01-01, filed by review]. A `#` inside an
>   unquoted `${...}` is not a comment: bash parses a parameter expansion, where `#` is an
>   operator or a pattern character and only `}` ends it -- `printf` confirms the flag written
>   after one arrives as an ordinary flag. The comment rule fired on the `#` following a space
>   inside the braces, masked to end of line, and dropped a real content flag: **exit 0 on a
>   planted key in both flag spellings**. main blocks both, and the reason matters --
>   **main carries NO comment mask at all** and reads every match. The mask exists only because
>   a flag written in a comment being read as real was a measured FALSE BLOCK. **So a feature
>   added to remove a cry-wolf failure opened a leak of its own**, which is the sharpest form of
>   the trade this header keeps recording, and "pre-existing" was the flattering reading sitting
>   right there. Only running main refused it.
>   **The fix is a DEPTH COUNTER, and the test for it measures more than its label says.**
>   `${x:-${y}}` nests, so a one-way flag would suppress every later comment on the line. The
>   assertion written as a cry-wolf control -- a genuine comment after a CLOSED expansion still
>   masks its flag -- was measured by removing only the decrement: **exactly that one test turns
>   red and nothing else**. The usual finding here is that a test measures less than its author
>   thought; counting the reds catches it in both directions, and this is the first time on this
>   file it came back the generous way.
>   **The guard refused its own author for the EIGHTH time this session, and this one was a real
>   reading.** Spelling a content flag beside a brace expansion in one string literal makes the
>   flag reader refuse the file containing it -- the fail-CLOSED expansion refusal added two
>   commits earlier, working exactly as written, on the test file that documents it. Fixed by
>   assembling the command from parts (rule 9), never by loosening the guard, and recorded
>   because the cry-wolf cost is only honest when it is counted on oneself.
>   Sweep: all 48 probes run with and without the change, whole outputs diffed entire, and the
>   only hunks are this probe's 0/6 -> 6/6. Red-first 6; 403 guard tests.
>   **A FLAG IS A DECODED WORD, AND THAT RULE REACHED THE PATH READERS AND NOT THE FLAG
>   READERS** [MEASURED 2027-01-01, filed by review]. bash drops a backslash before an
>   ordinary character and joins adjacent runs, so `\-F`, `-\F`, `\-\-body-file`,
>   `--body\-file`, `--"add"=f.md` and `--a\dd=f.md` are all ordinary content flags --
>   `printf` prints `[-F][a.md]` for the first -- and not one holds its flag as contiguous
>   literal text. The regexes matched nothing, `unreadable` recorded nothing, and a planted
>   key published at **exit 0** in six spellings. **PRE-EXISTING: main and every commit of
>   this branch fail all six identically.** The header already promised that every PATH came
>   from one word-level walk; the flags that introduce them were still matched against raw
>   text. **Sixth anchoring mistake on this file, and the first where the rule existed, was
>   written down, and simply had not been applied one field along.**
>   **THE FIX CAUSED THREE FALSE BLOCKS OF ITS OWN, AND THAT IS THE REUSABLE PART.** A new
>   reader starts with none of the corrections its siblings carry, and five rounds of them
>   live in the regex readers: it had no COMMENT rule, so a flag after a real `#` was read as
>   an argument; no PROSE rule, so a flag written later inside a quoted string was read as
>   real; it handed `shellPath` an already-decoded word, which decoded it TWICE and mangled
>   `"say\"x.md"`; and it treated bash's deleted line continuation as an empty value rather
>   than skipping it. Then the mask had to be consulted at the token's first WORD character
>   instead of its first byte -- a backslash is masked ON PURPOSE so no regex match can begin
>   there, and asking at the raw start filtered `\-F` straight back out, **breaking two of
>   the very assertions the fix was written for**. *Sharing a rule is not sharing its
>   history*: the corrections did not transfer by living in the same function, and every one
>   of them surfaced as a control going red, never as a leak.
>   **AND FOUR OF THE REPORT'S FINDINGS WERE RIGHT ABOUT THE PARSE AND WRONG ABOUT THE
>   DIRECTION.** A token-ending backtick, `$VAR` and `${VAR}` in a content path were each
>   filed as "scans a clean decoy and exits 0". Measured, all three **refuse** -- they are
>   expansions whose value does not exist until bash runs, which is the documented
>   fail-CLOSED direction, and they are now pinned in BOTH directions so a future guard that
>   starts resolving expansions turns the suite red. **A planted case alone cannot tell a
>   correct block from a refusal**, which is why every case in this probe carries a clean
>   control. Two neighbouring findings -- an ANSI-C hex escape and a continuation inside a
>   value -- were genuine and of the opposite kind: pure SPELLINGS a non-executing scanner can
>   decode, refused where they should be read, so they were cry-wolf costs rather than leaks.
>   Closing the second needed **one rule in three places** -- the tokenizer, which SPLIT the
>   word at the continuation upstream of everything, `shellWord`, and the regex reader's own
>   value group -- and fixing the first two left the third recording a bogus unreadable entry,
>   which blocks on its own.
>   **ONE FINDING WAS MY OWN REGRESSION, AND ONLY RUNNING MAIN SAID SO.** bash runs the
>   interior of a quoted `$(...)` as its own command, so an operator there ends the INNER
>   command; the tokenizer lifts that interior out so the gate can see a `gh` in it, and
>   `isShellBoundary` was never told the difference. An ordinary `--template "$(echo a && echo
>   b)"` therefore truncated the `gh api` invocation before its own `-X POST` and field file.
>   **main BLOCKS it, because main does not scope the invocation at all** -- the scoping exists
>   to stop a GET-like token elsewhere on the line vetoing a real write, and this is the
>   **second** fail-open that same scoping has produced of exactly this shape.
>   **A LIMIT THAT LOOKED CLOSED WAS AN ARTIFACT OF A BROKEN READER, CAUGHT BY ITS OWN PIN.**
>   Mid-round, KNOWN LIMIT 5's pinned test went red and a probe rose 6/7 -> 7/7, which reads
>   exactly like the limit closing. It had not: the token reader was over-reading because it
>   did not yet consult the prose mask, and adding that rule put the limit straight back.
>   **A pin going red says the described behaviour changed, not that it improved** -- and the
>   sentence "limit 5 closed as a side effect" was one edit away from going into this file.
>   The limit's `${...}` SIBLING, reported beside it as one mis-count, genuinely did close: a
>   substitution frame now keeps its own brace depth. Two shapes under one cause are two
>   measurements.
>   **THE SWEEP CAUGHT FOUR FALSE BLOCKS THAT NO NEW PROBE WOULD HAVE**, which is the fifth
>   time this rule has paid on this file; all 55 probes run before and after, whole outputs
>   diffed entire, final reading **0 lines worse** with r42 2/6 -> 6/6 and this round's probe
>   5/17 -> 14/17, 0 fail-open. Two instrument errors worth recording. Reading a probe's
>   labelled line without checking WHICH GUARD ROW it belonged to reported main's own false
>   blocks as my regressions -- **a whole-output diff removes the line-SELECTION question and
>   not the line-ATTRIBUTION one**. And jest was run while the sweep was swapping guard
>   versions over the same path, which reported 9 failures that belonged to whichever version
>   was in place that second: **two instruments must not share a file one of them rewrites.**
>   Red-first 9 of 16 new assertions, 7 controls; 419 guard tests.
>   **THE COMMENT MASK LEAKED A SECOND TIME, AND `shellWord` ALREADY KNEW THE RULE**
>   [MEASURED 2027-01-01, filed by review]. bash processes backslash escapes inside an
>   ANSI-C run and NOT inside a plain single-quoted one, so `$'a\' # b'` is the single word
>   `a' # b` -- `printf` prints `[--title][a' # b][--body-file][f.md]` -- and the flag after it
>   is ordinary. The mask had one test, `q !== "'"`, for both kinds of run, so it closed at
>   the escaped quote, read the following `#` as a comment, masked to end of line and
>   dropped a real content flag: a planted key published at **exit 0** in both flag
>   spellings. **A REGRESSION OF THIS BRANCH** -- main BLOCKS both, because main carries no
>   comment mask and reads every match, while REFUSING the plain-quote case this branch
>   passes, which is the false block the mask exists to remove. **Second leak out of that
>   one feature**, after the `${...}` one, and the same trade both times: a fix for a
>   cry-wolf failure opens a hole of its own wherever it models the spelling in front of its
>   author instead of the shell. `shellWord` learned ANSI-C quoting two commits earlier and
>   the mask is a separate walk that never got it -- **which REPRESENTATION each consumer
>   reads, for the fourth time on this file.** The control that decides the fix is the plain
>   single-quoted case, which must still exit 0: without it, a guard that simply read every
>   match would score the same. 2/4 before, 4/4 after, main 3/4. Red-first 2 of 5; 424 guard
>   tests.
>   **A SIXTH FALSE CLAIM IN MY OWN PR BODY, AND THE REVIEWER WAS A DIFFERENT MODEL FAMILY
>   AGAIN.** The body said *"an unresolvable relative path after `cd` blocks; fail-closed is
>   the safe end"*, which contradicts KNOWN LIMIT 4 in the guard's own header -- a
>   `cd`-relative POSITIONAL is skipped rather than refused. Measured, each half separately,
>   from the directory the command would run in: a cd-relative **flag** path exits 2, and a
>   cd-relative **positional** exits 0, exactly as the limit documents. So the sentence was
>   true of one reader and false of the other, and the unqualified form read as coverage the
>   guard does not have. **Take the contradiction from the reviewer and the direction from
>   the measurement**: deleting the line would have lost a true half, and accepting the
>   framing whole would have recorded the flag path as leaking when it does not. Six bodies
>   now, none invented to flatter -- every one a sentence that stopped being true, or was
>   never scoped -- and **five of six were caught by a bot rather than by me.**
>   **AND THE SWEEP RE-RAN THE PREVIOUS ROUND'S COMPARISON, WHICH IS A NEW INSTRUMENT
>   ERROR.** Its two baseline copies were not updated, so it diffed the commit before last
>   against last -- reporting 0 lines worse, truthfully, about a change that was not under
>   test. **The tell is that THIS round's probe was absent from the diff entirely**, and a
>   probe that does not appear cannot have measured anything. The rule the earlier entries
>   reached -- diff the whole output rather than selecting a line -- does not cover this:
>   the output was whole and the baselines were wrong. *Check that the sweep contains this
>   round's probe before reading its verdict.* Re-run correctly: 56 probes, only r48 moved,
>   **0 lines worse**.
>   The guard refused its own author for the NINTH time this session, on the very text
>   correcting the body claim above -- a content flag named beside an expansion. Reworded
>   (rule 9), never loosened, and counted because the cry-wolf cost is only honest when it
>   is counted on oneself.
>   **THE REPORT HAD THE MECHANISM RIGHT AND THE DIRECTION WRONG, FOR THE FOURTH TIME**
>   [MEASURED 2027-01-01, filed by review]. `readFlagTokens`' ATTACHED branches sliced the
>   already-decoded word and handed the slice to `shellPath`, which decoded a SECOND time, so a
>   name holding a backslash or a quote was stripped to a shorter one. The review called that a
>   decoy scan at exit 0. It is not: the planted file is read too -- by the REGEX reader, which
>   resolves it correctly -- so those cases BLOCK. The cost is a **FALSE BLOCK**: with the value
>   only in the shorter-named file, a clean publish was REFUSED, in four spellings. **A
>   REGRESSION of the commit that added the token reader**; main and the commit before it allow
>   all four, 12/12 against its 8/12. The space-separated path was already right, because the
>   `pathAt` fix one round earlier reads the RAW token -- so the defect was the one spelling that
>   fix did not cover, which is this file's house defect inside the very function written to
>   remove it.
>   **Coverage that holds only because a SECOND reader gets it right is not coverage**, and that
>   is why this was worth fixing at a low severity: if the regex reader were ever scoped
>   differently, the attached spellings become a genuine wrong-file fail-open. Both directions
>   are pinned. The fix needed no new rule -- `shellPath`'s `after` parameter exists for exactly
>   this, to take the WHOLE raw word and the marker the path follows, so the quote and escape
>   rules are applied once, to the word bash built. **A fix that looks like it needs new parsing
>   is often a caller not using the mechanism that is already there.**
>   **AND THE SIBLING WALK HAD THE FIX'S SIBLING DEFECT** [MEASURED 2027-01-01, filed by review].
>   `invocationTokens` was taught that an operator inside a quoted substitution ends the INNER
>   command; `ghSubcommands`, which asks the identical question a few lines away, kept the bare
>   test. So an operator written between `gh <noun>` and its verb -- where gh's own help puts
>   `-R owner/repo` -- ended the verb search early, the gate armed on nothing and **no reader ran
>   at all**, the widest failure available here. **PRE-EXISTING in outcome, by a DIFFERENT
>   mechanism, and only running main says so**: main scores 0/4, failing even the no-operator
>   control, because it does not lift substitution interiors at all. So the lifting commit fixed
>   the control and left the three operator shapes -- an incomplete fix, not a regression, and
>   both flattering readings were available. One predicate (`endsCommandAt`) now, so a third
>   caller is a call.
>   **THE SWEEP ATE A CODE CHANGE, WHICH IS A NEW COST OF AN OLD MISTAKE.** This file already
>   records that two instruments must not share a file one of them rewrites, after jest read a
>   guard the sweep was swapping. This time the sweep's own restore step overwrote the WORKING
>   TREE and silently removed the shared-predicate fix; the tell was a `grep -c` returning 0 for
>   a function added minutes earlier. A reading can be re-taken, an unnoticed revert ships.
>   **Check the tree still holds your change after any tool that writes to it.**
>   **`$$` IS THE PID, AND READING IT AS A QUOTE PREFIX REFUSED A COMMAND BASH NEVER MAKES**
>   [MEASURED 2027-01-01, filed by review]. bash consumes both characters as the special
>   parameter, so the quote after them opens a PLAIN run, where a backslash does not escape:
>   `$$'a\' # b'` is the word `<pid>a\`, the ` # ` after it starts a real COMMENT, and NO later
>   flag is passed at all -- `printf` prints `[--title][<pid>a\]` and nothing else. Reading that
>   quote as ANSI-C held the run open past the escape, left the comment unmasked, and a flag the
>   shell never passes was read as real: a clean publish REFUSED in both flag spellings.
>   **A REGRESSION of the commit that taught this mask ANSI-C quoting, and only running the
>   commit BEFORE it says so** -- main refuses both as well, by its own different mechanism (no
>   comment mask at all, so every match is read), so a comparison against main alone would have
>   recorded this as pre-existing. **THIRD cost out of that one feature**, after the `${...}`
>   leak and the ANSI-C one, and the same cause every time: modelling the spelling in front of
>   the author rather than what bash consumes. The fix consumes the PAIR and falls through, so
>   `$$$'x'` is still the PID followed by a real ANSI-C run -- a control pins that, because the
>   cheap wrong fix is "never treat a quote after `$` as ANSI-C".
>   **AND THE SAME REPORT'S OTHER NEW FINDING DOES NOT REPRODUCE HERE AT ALL.** An ANSI-C quoted
>   content flag was filed as skipped and publishing unscanned; measured, it BLOCKS on every
>   commit of this branch and fails OPEN on main, in both flag spellings. Pinned in both
>   directions so main's gap cannot return quietly. **Two new findings, two different verdicts,
>   from one report** -- which is the argument for measuring each separately rather than
>   crediting or dismissing a report whole, now the fourth time on this file.
>   5/5 after, against 3/5 on the two commits before, 4/5 on the commit before those, and 1/5 on
>   main. Red-first 2 of 5 new assertions; the other 3 are controls. 445 guard tests.
>   **AN OPERATOR INSIDE AN UNQUOTED SUBSTITUTION WAS READ AS REAL, AND THE TWO SIDES FAILED
>   IT FOR DIFFERENT REASONS** [MEASURED 2027-01-01, filed by review]. bash runs the interior
>   of an unquoted `$(...)` as its own command too, so an operator there ends the INNER
>   command and the outer invocation carries on -- `printf` prints
>   `[--title][a][b][--body-file][f.md]`. The tokenizer lifts and marks the interior of a
>   DOUBLE-QUOTED substitution; an unquoted one is ALREADY split across the token stream, so
>   nothing marked it and both consumers of the boundary test read its operator as syntax. The
>   verb walk stopped early, so the gate armed on nothing and **no reader ran at all**; the
>   `gh api` scoping cut before the write flags.
>   **Neither "pre-existing" nor "regression" described it, and only running both sides said
>   so.** main cannot find the verb past an unquoted substitution AT ALL -- it fails the
>   no-operator control too -- so the verb shapes are PRE-EXISTING and this branch's earlier
>   work fixed the control and left the operator cases: an incomplete fix. The `gh api` shape
>   is the opposite: main BLOCKS it, because main does not scope the invocation at all, so
>   that one is a REGRESSION of this branch and the **third** fail-open that same scoping has
>   produced of exactly this shape. 2/5 on main and on every commit of this branch, 5/5 after;
>   the flattering reading and the condemning one were both available, for different halves of
>   one finding.
>   **AND THE CLAMP TURNED ZERO TESTS RED, WHICH IS THIS FILE'S RULE FOR SURFACE AREA --
>   EXCEPT THAT IT WAS CORRECT.** Depth goes NEGATIVE on a bare `)` that closes an ordinary
>   subshell wrapper this walk never saw open; unclamped, a later real substitution lifts it to
>   0 rather than 1 and its operator is read as a boundary again. Measured: **clamped 2/2,
>   unclamped 0/2**, on two shapes with no evasion in them. The right answer was to find the
>   input that distinguishes a correct guard, not to delete it -- the mirror of "an addition no
>   assertion can distinguish is surface area", and the fourth form on this file of *count the
>   red assertions; do not assume a test measures what it was written for.*
>   Red-first 5 of 7 new assertions (3 by the depth carry, 2 by the clamp); the other 2 are
>   controls. 452 guard tests.
>   **ONLY COMMAND SUBSTITUTION COUNTED AS AN EXPANSION, AND A PARAMETER EXPANSION IS ONE
>   TOO** [MEASURED 2027-01-01, filed by review]. bash resolves the PID, a named variable, a
>   braced one and the special parameters at run time, so the word has no name a scanner can
>   read -- `printf` prints `[<pid>f.md]` for the PID spelling. `shellWord` flagged a backtick
>   and a command substitution alone, so such a word unquoted to its LITERAL text, and a clean
>   file of exactly that name beside the real one was scanned while gh published elsewhere:
>   **exit 0 after genuinely reading a file**, the wrong-file shape again. **PRE-EXISTING on
>   main and on every commit of this branch** -- 2/5 and 1/5 before, 5/5 after. The review
>   named the PID half as a gap left by the commit that taught the quote MASK about it, which
>   is the right mechanism and the wrong direction about whose commit it was; only running main
>   settles that.
>   **AND IT CORRECTS A REFUTATION I FILED MYSELF, IN THIS HEADER.** The named and braced
>   variable spellings in a content path are recorded above as measured and REFUSING, pinned in
>   both directions. They refuse only because the literal text does not usually name a file.
>   That is **luck, not coverage** -- the exact sentence this header already writes about the
>   command-substitution spelling -- and my probe planted no decoy at the literal name, so it
>   could not have seen it. With one there, all four spellings resolved the decoy and allowed
>   the publish. **A refutation decays exactly like a measurement, and this one decayed the
>   moment someone created a file with a dollar in its name.** Re-read a refutation you filed
>   when the same area comes back; the earlier entry is left standing with this correction
>   beside it rather than quietly edited, because the reasoning is the part worth keeping.
>   The control that decides the fix is the SINGLE-quoted spelling, which takes no expansion
>   and must still be read; a second pins that a dollar before a character bash does not expand
>   is an ordinary character, so the rule is about what bash expands and not about any dollar.
>   **The same report's other new finding does not reproduce on any version.** A PID followed
>   by a paren inside double quotes was filed as a mask misparse hiding a content flag;
>   measured, the paren is LITERAL there (`printf` prints the PID then the paren text), the
>   flag after it is ordinary, and the file is read in both directions on main and on every
>   commit here. The UNQUOTED spelling is a **bash syntax error**, so it cannot run or publish
>   -- checking the shell is what separates a gap from invalid usage, for the fourth time on
>   this file. Pinned as a control.
>   Red-first 6 of 9 new assertions; the other 3 are controls. 461 guard tests.
>   **ASKING THE BINARY IS ONLY AS GOOD AS WHAT YOU ASK IT** [MEASURED 2027-01-01, gh 2.89.0,
>   filed by review]. The earlier enumeration that found `pr merge` and `pr revert` asked which
>   subcommands take a content FILE flag. `issue close`, `issue reopen`, `pr close` and
>   `pr reopen` take `-c, --comment` and no file at all, so they fell outside the QUESTION
>   rather than outside the answer: the gate never armed, and inline text that is published
>   permanently was never scanned -- **exit 0 having scanned nothing**, the widest failure here.
>   **PRE-EXISTING and identical on main.** Enumerating every noun and verb for ANY
>   publishable-content flag also turned up `project item-create` and `item-edit`, which no
>   report has named. **The entry that says "enumerate the tool, not the report" was itself an
>   enumeration of one flag SHAPE** -- the house defect one level up from where it was recorded.
>   These needed no new reader: inline text is in the command, which is scanned once the gate
>   arms, so the gate was the whole gap. 3/11 before, 9/11 on the verb table alone.
>   **TWO FINDINGS OF THE SAME ENUMERATION ARE DELIBERATELY EXCLUDED, AND PINNED AS CONTROLS.**
>   `gh secret set -b` stores an ENCRYPTED secret; refusing it would block the correct remedy
>   for a leaked key, which is the cry-wolf failure at its worst. `gh variable set -b` writes
>   repository configuration, not a publication. And `--comment` on `gh pr review` is a review
>   MODE carrying no text, so the same spelling is content on one verb and a mode on another --
>   as `-a` already is across nouns, which is why no flag is read as content by name alone.
>   **THE HOUSE DEFECT RECURRED INSIDE THE COMMIT THAT NAMED IT, FOR THE FIFTH TIME.** The
>   previous commit carried substitution depth across tokens for the dollar-paren spelling and
>   said in its own message that backticks were left to the positional rule. bash runs a
>   backtick interior as its own command in exactly the same way, so an operator there ends the
>   INNER command. Backticks **PAIR rather than nest**, so the tokenizer tracks parity; counting
>   them as a depth would read two as nested and leave the state stuck open, which is why a
>   closed pair followed by a genuine operator is pinned as a control.
>   **The two halves of that finding differ in KIND, and only running main says so.** The verb
>   shape fails open on main too, so it is PRE-EXISTING; the `gh api` shape **BLOCKS on main**,
>   because main does not scope the invocation at all, so that half is a REGRESSION of this
>   branch and the **FOURTH** fail-open that same scoping has produced of exactly this shape.
>   Reporting them as one number would have been wrong in whichever direction it landed.
>   **AN EXISTING PIN WENT RED, AND THAT IS THE PIN WORKING.** A test asserts the exact set of
>   nouns in the verb table, so adding `project` failed it. A pin going red says the described
>   structure MOVED, never that it improved, so it was updated deliberately with the reason
>   beside it rather than deleted -- the second time on this file that a pin has caught a
>   change its own author made on purpose.
>   3/11 on main and on every commit of this branch, 9/11 after the table, 11/11 after both.
>   Red-first 6 and 3 by mechanism; of the 12 new assertions 9 discriminate and 3 are controls.
>   473 guard tests.
>   **THE ENUMERATION OF WHAT A DOLLAR CAN BEGIN MISSED ONE SPELLING, WHICH IS THE DEFECT
>   IT RECORDS ONE LEVEL IN** [MEASURED 2027-01-01, filed by review]. `$[expr]` is bash's
>   deprecated arithmetic expansion and bash still resolves it -- `printf` prints
>   `[--body-file][2.md]` for `$[1+1].md` -- so the word has no name a scanner can read. The
>   commit above widened `shellWord` to flag the PID, named and braced variables and the
>   special parameters, and its character class left out `[`: the literal text was resolved,
>   and a CLEAN decoy of exactly that name beside the real file was scanned while gh
>   published the secret. **Exit 0 after genuinely reading a file: the wrong-file shape, for
>   the seventh time here.** PRE-EXISTING -- main and every commit of this branch fail both
>   spellings identically, 5/7 before and 7/7 after. **An enumeration is a list, and a list
>   of expansions goes stale exactly like a list of flags or of subcommands.** The controls
>   are what keep the one-character fix honest: a dollar before a character bash does NOT
>   expand stays an ordinary name and is still read, and a single-quoted `$[1+1].md` is
>   literal, because the rule is about what bash expands and not about any dollar.
>   **THE SAME REPORT'S OTHER TWO FINDINGS DO NOT REPRODUCE, AND THE SECOND TOOK TWO PROBES
>   TO SAY SO HONESTLY.** A line-continued dollar prefix was filed beside the arithmetic
>   form: bash removes the backslash-newline, so the word arrives as an ordinary `$(` that
>   the existing substitution rule already flags, in both directions, on every commit here.
>   Pinned as a control so the coverage cannot be lost quietly.
>   The desync fallback finding was right about the CODE and wrong about the outcome. On a
>   desync the mask is blanked but `starts` is kept, and the flag readers still test `starts`
>   against the spelling -- so "read every match" is not quite what the fallback does. **My
>   first probe of it measured nothing**: its heredoc case put the flag BEFORE the desync
>   point, where `starts` is accurate anyway. Instrumenting the branch (`DESYNCED=true`,
>   `q="'"`) and then reproducing the arrangement the report actually describes -- a command
>   on a LATER line, after a heredoc body whose apostrophe desyncs the scan, which `bash -n`
>   accepts because bash reads that body as DATA -- it still reads the flag in all three
>   spellings. It holds for a reason rather than by luck: a quoted run must close on its own
>   LINE, so a stale `starts` cannot land on a later line's flag, and WITHIN one line an
>   unbalanced quote makes the command invalid bash, so it cannot run and cannot publish.
>   **Checking the shell is what separates a gap from invalid usage, for the fifth time on
>   this file**, and instrumenting the branch is what separated a refutation from a probe
>   that never entered it. main fails all three of those, its no-desync CONTROL included,
>   which is main's own recorded quoted-flag gap and nothing to do with desync -- so
>   reporting the comparison as "main 1/4, here 4/4" without that control would have credited
>   this branch for fixing something the probe never tested.
>   Red-first 2 of 8 new assertions; the other 6 are controls, a count taken rather than
>   assumed. 481 guard tests.
>   **THE QUESTION WAS NARROWER THAN THE ANSWER FOR THE THIRD TIME, AND THE THIRD TIME WAS
>   MY OWN CORRECTION OF THE SECOND** [MEASURED 2027-01-01, gh 2.89.0, filed by review].
>   The first enumeration asked which subcommands take a content FILE flag. The entry above
>   records that as too narrow and widens it to "ANY publishable-content flag" -- but what
>   that pass actually ran was a grep for the comment, body, notes, message and add
>   spellings. Neither asked for `--description`, `--readme`, `--homepage` or a bare
>   `--title`, so three nouns that publish text to a PUBLIC surface were never named at
>   all: `label create/edit -d`, `repo create/edit -d/-h`, and `project create/edit/copy`.
>   The gate never armed and the text was never scanned -- **exit 0 having scanned nothing**.
>   7/14 before, 14/14 after, PRE-EXISTING on main and on every commit of this branch.
>   **"Enumerate the tool, not the report" is not a method until you write down what you
>   asked it.** Both earlier passes were enumerations; both recorded their conclusion and
>   not their QUESTION, so neither reader could see the gap, and the second one's own
>   header claims a breadth it did not have. A list is only as wide as the grep behind it.
>   **AND THE ENUMERATION INVENTED A VERB THAT DOES NOT EXIST.** It reported `project gh`,
>   because the noun's help text names the tool and a loose grep read that line as a
>   subcommand; `gh project gh --help` simply prints the help. Checking the binary kept a
>   parse artifact of my own script out of the table -- the same habit that has separated a
>   gap from invalid usage five times here, turned on my own instrument for once.
>   Two findings are deliberately excluded and pinned as controls: `ssh-key add` and
>   `gpg-key add` take a `--title`, but their positional is a PUBLIC key by design and the
>   title is a label on the user's own account, not a publication. Reading a repository
>   (`repo list`, `repo view`) is pinned too, because the new nouns are the first whose
>   READ verbs are everyday commands.
>   **THE SAME REVIEW'S OTHER TWO FINDINGS WERE BOTH FILED AGAINST THIS BRANCH'S OWN NEW
>   COMMITS, AND NEITHER REPRODUCES.** A newline-spanning double-quoted substitution was
>   said to truncate the invocation: bash makes it ONE argument (`printf` prints
>   `[--title][a<newline>b][--body-file][f.md]`) and the guard reads the flag after it, on
>   main and on every commit here. `$$` before a quoted run was said to desync the backtick
>   parity added one commit earlier: it is the PID followed by a PLAIN run, it disturbs
>   nothing, and all four spellings block. Both are pinned in both directions, the parity
>   one precisely because that commit is what the report named. **Three findings, two
>   verdicts, and the flattering reading was available for the two that named my own
>   work** -- measuring each separately is the only thing that tells a regression from a
>   report that is simply wrong.
>   Red-first 8 of 14 new assertions (7 shapes and the noun pin, which went red for the
>   second time and was updated with its reason rather than deleted); the other 6 are
>   controls. 495 guard tests.
>   **I REFUTED A FINDING FROM ONE SPELLING, AND THREE OF ITS FOUR WERE REAL** [MEASURED
>   2027-01-01, filed by review against the commit that recorded the refutation]. The entry
>   above pins the line-continued `$` prefix as "does not reproduce", on the strength of the
>   `$(` spelling alone -- which is the ONLY one of four that blocks here, and for an
>   unrelated reason. bash deletes a backslash-newline outright, so `$\<newline>V.md` is the
>   expansion `$V.md` (`printf` prints `[--body-file][zz.md]`), and both dollar lookaheads
>   peeked at the raw next byte, met the backslash and called the word a plain name: the
>   literal text was resolved and a CLEAN decoy of that name beside the real file was
>   scanned while gh published the secret. **Exit 0 after genuinely reading a file -- the
>   wrong-file shape, for the eighth time on this file.**
>   **"Reproduce a reported shape AS REPORTED before believing a refutation of it" is
>   recorded four times above about my own probes, and this is the first time the cost was
>   a refutation I had already filed in this header.** The report named a CLASS with four
>   spellings; I measured one, found it clean, and wrote down the class. A matrix cannot
>   find what its author did not suspect -- and a refutation is a matrix of one.
>   **A REGRESSION of this branch in OUTCOME, and only running main says so.** main cannot
>   resolve that literal at all, so it fails CLOSED and refuses; the continuation handling
>   added on this branch is what made the name resolvable, and the expansion class added two
>   commits ago did not reach the lookahead. 7/10 on every commit of this branch against
>   main's 9/10, and 10/10 after. The rule needed no new parsing: this walk ALREADY deletes
>   the pair a few lines up, and the fix is to apply it in the two places that look FORWARD
>   instead of consuming. **One rule, reaching every consumer, for the eighth time here** --
>   and the second dollar test was fixed in the same change precisely because it asks the
>   identical question one line down, which is where this file's house defect lives.
>   **The same report's other finding does not reproduce on any version.** Inside `$[...]` a
>   `>`, `|`, `&` or paren is ARITHMETIC and not shell syntax -- `printf` prints
>   `[--title][0][--body-file][f.md]` for `$[1>2]` -- and the content flag after it is read
>   on main and on every commit here, in both directions. Pinned with a no-operator control
>   beside it, so a future boundary change that starts cutting there turns the suite red.
>   Red-first 3 of 10 new assertions; the other 7 are controls, a count taken rather than
>   assumed. 505 guard tests.
>   **A VALUE GLUED TO A SHORT FLAG WAS NEVER MATCHED AT ALL, AND THE REVIEW BLAMED THE
>   WRONG LEVEL** [MEASURED 2027-01-01, filed by review]. pflag documents an attached
>   short value, so an inline secret arrives with the flag's letter immediately before
>   it -- and every FORBIDDEN prefix but two is anchored with a word boundary, which
>   does NOT exist between two word characters. So the publish was **ALLOWED** with the
>   secret in the command text the guard had already gathered: not a reader gap, not a
>   gate gap, but the one step downstream of both, where nothing had been looked at in
>   any round. The report named it as a defect of the three nouns added two commits
>   earlier; measured, the OLD nouns fail identically, and so do the 64-hex and
>   OpenAI-key shapes. **PRE-EXISTING** -- main and every commit of this branch score the
>   same on the old nouns -- and 4/11 to 11/11 after. **Ask where in the pipeline a
>   finding sits before crediting the layer it was filed against**: three commits of
>   work on the gate and the readers could not have found this, because both were
>   working.
>   **THE FIX IS SCOPED RATHER THAN DELETED, AND THE SCOPE IS WHAT THE MEASUREMENT
>   DECIDED.** Dropping the boundary outright turns `task-` plus twenty alphanumerics
>   into an OpenAI-key match: an ordinary ticket id REFUSED, which is the cry-wolf
>   failure this header warns about, measured at 2 false blocks before the scope was
>   added. It is dropped only INSIDE a token that begins with `-`, where no such English
>   word can appear, and the unanchored patterns are DERIVED from the anchored ones
>   rather than written out, so a new entry cannot quietly miss one -- the list trap this
>   file records four times.
>   **ONE FALSE BLOCK SURVIVES AND IS PINNED INSTEAD OF HIDDEN.** A ticket id glued to a
>   short flag is refused, because nothing in the text says where the flag ends: a
>   clustered short flag puts the split three letters along, and covering that is what
>   keeps the scope wide. Narrowing the match to the second character removes the
>   refusal and reopens the clustered spelling -- **a leak traded for a refusal, which is
>   the wrong direction for this file**, so the trade is written down and a test turns
>   green if anyone makes it. Measured before and after: 6/6 allowed before, 5/6 after.
>   Red-first 7 of 15 new assertions; the other 8 are controls. 520 guard tests.
>   **A BACKSLASH-NEWLINE IS DELETED INSIDE DOUBLE QUOTES TOO, AND THREE CONSUMERS ASKED
>   THAT QUESTION SEPARATELY** [MEASURED 2027-01-01, filed by review]. bash deletes the
>   pair everywhere and RUNS the substitution, so a publishing command written inside a
>   continued one is a real command. The tokenizer's lift and the quote mask each tested
>   the RAW next byte, so the interior was never lifted and stayed masked as prose: the
>   gate never armed and **no reader ran**. `shellWord` learned the rule one commit
>   earlier -- this file's house defect arriving in the fix for its own previous
>   instance, for the sixth time. One `skipContinuations` now, so a fourth consumer is a
>   call.
>   **NEITHER HALF ALONE MOVES A SINGLE CASE, AND MEASURING THEM SEPARATELY IS WHAT SAID
>   SO BEFORE SHIPPING.** Review pointed at the tokenizer. With only that fixed the probe
>   reads **5/9, exactly its score with nothing fixed**, because every flag reader
>   consults the mask and the mask still called the interior prose; with only the mask
>   fixed, 5/9 again. Together, 6/9. So the obvious single fix would have been reported
>   as closing a shape it does not close -- the worst outcome on this file, since an
>   armed-looking gate stops anyone looking again. Twice before, the half-wired version
>   shipped and was found a round later; **this is the first time the halves were each
>   run first**, and unlike the expansion fix two rounds ago, where one half was reverted
>   as surface area, here reverting either loses the fix entirely. *Run each half; the
>   answer is sometimes "both" and sometimes "neither".*
>   **AND THE ENUMERATION THAT WAS MEANT TO FIND THE SECOND FINDING HAD NEVER READ FOUR
>   OF THE NOUNS** [MEASURED 2027-01-01, gh 2.89.0]. The review named `gh project
>   field-create`, whose `--name` and `--single-select-options` publish text with no verb
>   entry. Re-running the enumeration properly also turned up `gh issue develop -n`,
>   which names a branch pushed to the remote and no report has mentioned. The reason
>   both were missed is the instrument: every earlier pass grepped a noun's help for
>   **AVAILABLE COMMANDS**, and `pr`, `issue`, `release` and `repo` print **GENERAL
>   COMMANDS** and **TARGETED COMMANDS** instead -- so the four biggest nouns were never
>   enumerated at all, in this pass or in any of the three before it that this header
>   records as "asking the binary". It returned a short list and no error, which is the
>   absence-read-as-evidence failure LESSONS rule 5 names, **in the very instrument those
>   entries cite as the cure for a hand-maintained list**. A positive control -- does the
>   output contain `pr create`, whose flags I already know? -- costs one line and was
>   never run.
>   **The cry-wolf direction is pinned for the new verbs**, with a planted file named
>   `develop` and another named `field-create` sitting beside a READ command that must
>   not open either. Over-detecting is free at the gate and not free once a reader
>   resolves a path.
>   5/9 before on this branch, 2/9 on main, 9/9 after. Red-first 4 of 10 new assertions,
>   and **each half of the fix alone leaves all 4 red**; the other 6 are controls. 530
>   guard tests.
>   **FOUR DOLLAR LOOKAHEADS IN ONE FUNCTION, AND THE PREVIOUS COMMIT REACHED TWO**
>   [MEASURED 2027-01-01, filed by review]. bash deletes a backslash-newline before
>   anything else, so a dollar, a continuation and a quoted run is ANSI-C or locale
>   quoting -- the word is its contents -- and a dollar, a continuation and `((` is an
>   arithmetic EXPANSION. `shellWord` asks the question after a dollar in four places. The
>   commit one round earlier fixed the two at the bottom of the loop and left the QUOTING
>   test at the top and the one ten lines above that actually MARKS a substitution.
>   **The house defect inside the fix for its own previous instance, for the seventh
>   time** -- and the previous round's own entry says a lesson in a header is not a
>   mechanism, which is exactly what this proves again.
>   **ONE MISSING RULE, A LEAK IN ONE SPELLING AND A REFUSAL IN TWO.** The marking test
>   called a continued arithmetic expansion a plain name, resolved its literal text, and a
>   clean decoy of exactly that name beside the real file was scanned while gh published
>   the secret -- the wrong-file shape, the ninth here. The quoting test left a literal
>   dollar in the word, so a CLEAN publish was REFUSED in both quote styles. Moving in both
>   directions at once is the wrong-model signature this file keeps recording, and it is
>   what says the answer was a rule and not a threshold. **PRE-EXISTING** -- main and every
>   commit of this branch score the same. 4/7 before, 7/7 after.
>   **THE HALVES WERE INDEPENDENT THIS TIME, WHICH IS THE THIRD ANSWER THAT QUESTION HAS.**
>   Quoting alone: 6/7, both refusals gone, the leak untouched. Marking alone: 5/7, the
>   leak gone, both refusals untouched. Last round neither half moved a single case; two
>   rounds ago one half was pure surface area and was reverted. *Run each half -- the
>   answer is sometimes both, sometimes neither, and sometimes neither depends on the
>   other.*
>   **AND THE SAME REPORT'S OTHER FINDING STILL DOES NOT REPRODUCE, RE-MEASURED RATHER THAN
>   CITED.** A newline-spanning double-quoted substitution was refuted two rounds ago; it
>   was filed again, and the tokenizer has changed twice since, so answering from the
>   earlier verdict would have been trusting a reading taken against different code. It
>   holds -- bash makes that one argument and the content flag after it is read, in both
>   directions, on main and here -- and it is pinned now so the coverage cannot be lost
>   quietly. **A refutation decays exactly like a measurement**, which this file already
>   records from the other direction, where a refutation I filed from one spelling was
>   wrong about three.
>   Red-first 4 of 8 new assertions; the other 4 are controls. 538 guard tests.
>   **INLINE CONTENT WAS SCANNED AS RAW TEXT, WHERE BASH READS A WORD** [MEASURED
>   2027-01-01, filed by review]. bash joins a word's quoted and unquoted runs and drops a
>   backslash before an ordinary character, so a value split across them reaches gh
>   CONTIGUOUS while the raw command text holds the separator -- `printf` prints
>   `[--body][ABCD]` for `--body "AB""CD"` -- and no FORBIDDEN pattern spans it. Seven
>   spellings published a planted value at **exit 0**: both quote styles, mixed, bare,
>   backslash-split, behind a short flag, in a title, and the hex shape. **PRE-EXISTING**:
>   main fails these AND the attached spelling, 3/11 against this base's 4/11, 11/11 after.
>   **The one spelling that BLOCKED is what located the fix, and it saved inventing a new
>   mechanism.** The attached `--body=` form already refused, because the previous round's
>   unanchored-token loop reads the UNQUOTED tokens -- where bash's joining has already
>   happened -- and was scoped to `-`-leading tokens for the anchor reason recorded above.
>   The ANCHORED patterns need no such scope: a contiguous match in a word bash really
>   builds is a real hit, and it adds no cry-wolf surface, because the whole raw command is
>   scanned anyway, so a contiguously written secret refuses today either way. **Ask which
>   neighbouring spelling already works before writing a reader for the one that does
>   not** -- the difference between them is the defect, stated.
>   **THE TWO PASSES ARE DISJOINT, MEASURED BY NAME RATHER THAN BY COUNT.** Removing the
>   anchored pass drops this probe to 4/11 and leaves the glued-short-flag probe at 11/11;
>   removing the unanchored one does the exact reverse. Under the anchored pass alone the
>   seven red tests are all the PREVIOUS round's, by name, and not one of this round's --
>   so neither pass is redundant and neither covers the other's shapes. That is a fourth
>   distinct answer to "run each half": both, neither, one-depends-on-the-other, and now
>   strictly disjoint. **Reading the failing test NAMES is what settled it**; the counts
>   alone (6, 7, 6) suggested overlap that does not exist.
>   **AND THE FIRST ATTEMPT CRASHED, WHICH READS EXACTLY LIKE A BLOCK.** `FORBIDDEN` holds
>   `{name, re}` objects while `FORBIDDEN_UNANCHORED` holds bare regexes, so iterating the
>   first like the second threw `re.exec is not a function`, the guard's own fail-CLOSED
>   handler refused every publish, and three probes read **11/11, 11/11 and 5/6 FALSE
>   BLOCKS** on a guard that scanned nothing. **The tell is that the CLEAN CONTROLS failed
>   too** -- the planted cases cannot tell a crash from a correct refusal. This file
>   records that lesson from a TDZ crash two rounds earlier; this time it was caught on the
>   first probe run instead of after a push, because every case now carries a clean control
>   by default. A derived list is not the same shape as the list it derives from.
>   Red-first 6 of 9 new assertions; the other 3 are controls. 547 guard tests.
>   **THE MASK'S OWN DOLLAR LOOKAHEADS, AND THEN THE TOKENIZER ONE WALK OUT** [MEASURED
>   2027-01-01; the mask half filed by review, the tokenizer half found while probing it].
>   bash deletes a backslash-newline before anything else, so a dollar, a continuation and a
>   quoted run is still ANSI-C or locale quoting, and a dollar, a continuation and a brace is
>   still a parameter expansion. The mask is a SEPARATE WALK from `shellWord`, which learned
>   that rule one commit earlier, so its two dollar lookaheads still read the raw byte: the
>   ANSI-C run closed at an ESCAPED quote, the `#` after it was read as a comment, and a real
>   content flag further along the line was masked away. **FOURTH cost out of the comment
>   mask**, and main fails these as FALSE BLOCKS instead -- so this branch had traded main's
>   cry-wolf refusal for a leak, the trade nobody chooses because nobody asks which
>   characters the two disagree about.
>   **THE REMAINING SHAPE WAS NOT THE MASK, AND AN ASYMMETRY IS WHAT SAID SO.**
>   `gatherText` read the file correctly while `isPublishing` refused to arm -- so the mask
>   was right and a consumer upstream of it was wrong. `TOKEN_RE` knew that a DOUBLE-quoted
>   run processes backslash escapes and that a plain single-quoted one does not, and had no
>   alternative for ANSI-C, which processes them too. The word therefore split at the escaped
>   quote, a bare `#` became its own token, `isShellBoundary` read it as a comment, and the
>   `gh api` invocation was cut before its method and its field file: **the gate said NOT
>   publishing and no reader ran at all**, the widest failure available here. A REGRESSION of
>   this branch -- main blocks it -- and the **FIFTH** fail-open that one invocation scoping
>   has produced of exactly this shape. **Ask which CONSUMER disagrees with which, not only
>   which rule is missing**: two of them reading the same command differently is what points
>   at the walk they share.
>   **THE FIX WAS TWO TOKENS AND THE SECOND WAS INVISIBLE WITHOUT A RE-MEASUREMENT.** Adding
>   the ANSI-C alternative closed the contiguous spelling and left the continued one, because
>   the new alternative wanted `$'` adjacent and bash deletes the pair first; a regex cannot
>   call `skipContinuations`, so the pair is in the pattern. **Running the probe again after
>   a fix that "obviously" worked is what caught it** -- it had moved 6/7 to 6/7, the same
>   score by a different failure.
>   **AND MY OWN FIRST PROBE REPORTED HALF THE REPORT AS ABSENT.** Its braced case used an
>   expansion with NO space before its `#`, where no comment can open whatever the mask does,
>   so it measured the untouched path and scored that half green -- this file's own
>   transformation/input lesson, met in my own instrument, now the fourth time. Its other case
>   used `-F` on `gh pr create`, which the BINARY says is the short `--body-file`, not a
>   field: a path containing `=` there is the documented KNOWN COST and nothing to do with
>   this finding. Checking the binary separated a gap from a limit for the sixth time.
>   3/7 before on this branch, 6/7 with the mask halves, 7/7 with the tokenizer; main 6/7
>   with one false block. Red-first 5 of 10 new assertions, of which 2 need the tokenizer
>   half alone; the other 5 are controls -- among them a PLAIN single-quoted run, which
>   really does close at a backslash, so a blanket "never mask a hash" would turn it red.
>   555 guard tests.
>   **A DOUBLE-QUOTED SUBSTITUTION IS A COMMAND WHEREVER IN THE WORD IT SITS** [MEASURED
>   2027-01-01] -- the longest-standing filed finding on this branch, open through eleven
>   rounds because each round answered the report in front of it. bash joins a word's runs
>   and RUNS a double-quoted substitution, so a publishing command written inside one is a
>   real command. The tokenizer's lift required the TOKEN to begin with a double quote and
>   then sliced its first and last characters, so it only ever saw a word that IS one whole
>   quoted run: `x"$(gh pr create ... )"y` armed nothing. PRE-EXISTING, main included --
>   main 2/9, this branch 6/9, 9/9 after.
>   **IT WAS A ONE-SIDED GAP, AND THAT IS WHY IT WAS CHEAP.** `gatherText` read the content
>   correctly all along; only the gate was missing. So the fix bought five shapes without a
>   new reader -- and the probe drives the real hook end to end rather than the gate alone,
>   because a guard that armed and then read nothing would score the same on a gate-only
>   test. **Ask which END of a two-ended mechanism is missing before writing either**; this
>   file has twice shipped a reader for a gate that was already fine.
>   **Generalised rather than given a second case.** Every double-quoted run IN the word is
>   found with bash's own quoting rules (`quotedRuns`) and any run holding a substitution
>   has its interior lifted; the whole-token spelling is now that walk's first run instead
>   of a branch of its own. The word itself is kept in the token stream as well, unless it
>   is nothing but the one run -- over-detecting at the gate is free and under-detecting is
>   what this entry is about.
>   **The single-quoted control is what decided the fix's shape**: bash takes NO
>   substitution there, so that text is literal, the command never runs, and arming on it
>   would be a false block. A second control pins that a joined substitution with no `gh`
>   inside it is not a publish.
>   **THE SWEEP CLOSED TWO OLDER PROBES' RECORDED GAPS WITHOUT BEING ASKED.** Of the three
>   hunks in the 79-probe diff, one is this round's; the others are an earlier probe's
>   joined-gate case going green and r59's deliberately UNSCORED line -- the separate open
>   finding I flagged rather than fixed three rounds ago -- flipping from exit 0 to exit 2.
>   **An unscored line in a probe is how a known gap stays visible until something closes
>   it**, and it is what told me this fix reached further than its own case list.
>   **And the state of the remaining standing findings was MEASURED rather than recalled**,
>   by running all 79 probes against the live guard: **zero fail-opens**. The three
>   non-perfect scores are documented refusals, not leaks -- the fail-CLOSED expansion
>   refusal, the attached `==@` field spelling (pre-existing and identical on main, where
>   gh reads no file at all), and the pinned KNOWN COST of a ticket id glued to a short
>   flag. Reading a sweep's raw OPEN count said 62, which is the line-ATTRIBUTION error
>   this file already records: most probes print a row per pinned guard version, so that
>   count belongs to older guards. **Per-version rows need per-version reading.**
>   Red-first 3 of 9 new assertions; the other 6 are controls. 564 guard tests.
>   **A NOUN OR VERB SUPPLIED BY AN EXPANSION NEVER ARMED THE GATE** [MEASURED 2027-01-01,
>   filed by review]. bash resolves a substitution, a backtick, a variable and a braced one
>   before gh ever runs, so `gh pr $(echo create) --body-file <file>` is an ordinary publish
>   -- `printf` prints `[gh][pr][create][--title][t]`. The walk looked each token up by NAME,
>   so such a token matched no noun and no verb, the gate called the command not-publishing,
>   and **no reader ran at all**. Five spellings, PRE-EXISTING on main and on every commit of
>   this branch: 8/14 before, 13/14 after.
>   **Unlike a content PATH, this needed no expansion resolved** -- the distinction this file
>   already draws between a SPELLING and an EXPANSION, arriving at the gate. A path reader
>   must refuse, because resolving the literal text scans the wrong file; the gate only has
>   to know the verb COULD be a publishing one, so an unresolvable token stands for every
>   candidate in its position.
>   **THE NARROW FORM WAS MEASURED AND REJECTED, AND WITHOUT ONE CASE IT WOULD HAVE WON.**
>   Arming the gate while leaving the verb unresolved scores the **same 13/14** -- and fails
>   a different case: the positional reader looks up `gist create` by name, so a positional
>   publish with an expansion verb stays open. One leak against one refusal of a command that
>   publishes nothing, and fail-CLOSED is this guard's documented direction. The case that
>   separates them (`gh gist $(echo create) <file>`) was added only because the narrow form
>   needed something to lose: **a matrix built from the variant in front of you scores that
>   variant's priorities**, recorded here three times about other people's matrices and twice
>   about mine, and this is the first time writing the missing case BEFORE choosing is what
>   changed the answer -- on the probe as first written, narrow read 13/13 and broad 12/13,
>   so the leaking variant was the one that looked better.
>   **The cost is pinned, not implied.** A READ verb supplied by an expansion now has its
>   positional resolved, so `gh gist $(echo list) <file>` is refused though it publishes
>   nothing, while the readable `gh gist list <file>` is not -- a test asserts all three, so
>   if the refusal ever disappears the positional case is open again.
>   **THE OTHER NEW FINDING DOES NOT REPRODUCE, AND ONE OF ITS CASES IS NOT VALID BASH.** A
>   line-continued `${` inside a quoted substitution was said to close the frame early and
>   mask a real content flag; measured, both spellings are READ here and both fail open on
>   main, which carries no brace depth at all -- so it is coverage this branch added, pinned
>   now in both directions. The third spelling puts a `#` inside the substitution, where it
>   comments out the closing `)`: `bash -n` answers `unexpected EOF while looking for
>   matching )`, with the same command minus the `#` parsing cleanly as the control. A
>   command that cannot run cannot publish, so refusing it is free. **Checking the shell is
>   what separates a gap from invalid usage, for the sixth time on this file** -- and it also
>   corrected my own probe, which had called that refusal a false block.
>   Red-first 7 of 13 new assertions, and **2 of those stay red under the narrow variant**,
>   which is what makes the rejection a measurement rather than a preference; the other 6 are
>   controls. Sweep: 80 probes before and after, whole outputs diffed entire, only this
>   round's hunk -- worth more than usual, because `ghSubcommands` feeds four consumers.
>   577 guard tests.
>   **A `$` THAT BEGINS ANSI-C QUOTING IS PART OF THE QUOTING, NOT OF THE WORD -- AND THE
>   CONTIGUOUS SPELLING HID IT FOR FOUR ROUNDS** [MEASURED 2027-01-01, filed by review]. The
>   token reader consults the comment/quote mask at the token's first WORD character, because
>   a backslash is masked on purpose and a quote belongs to the run rather than to the flag.
>   That walk skipped backslashes and quotes and stopped at a `$`, so for `$'--body-file'` it
>   landed on the dollar -- which the mask marks as part of the quoting -- and EVERY ANSI-C
>   spelled content flag was dropped as prose.
>   **The contiguous spelling blocked anyway, by the OTHER reader**, because its raw text
>   happens to hold `--body-file` as literal characters, and an earlier round pinned that as
>   coverage. Split runs and hex escapes decode to the same flag (`printf` prints
>   `[--body-file]` for `$'--bo'$'dy-file'` and for `$'--bo\x64y-file'`) and leave no
>   contiguous literal to find, so four spellings published a planted key at **exit 0**.
>   **Coverage that depends on a second reader getting it right is not coverage** -- this file
>   already says so about the `gist edit` flags, and here it is what kept the defect
>   invisible: the pin existed, stayed green, and measured the wrong reader. 1/11 on main,
>   6/11 on this branch before, 11/11 after. PRE-EXISTING.
>   **THE FIX ADDS ONE REFUSAL, AND THE SIBLING CONTROL IS WHAT CLASSIFIES IT.** A flag
>   SPELLING written as a flag's VALUE is read as a real flag, so `--title $'--bo\x64y-file'`
>   is refused though it publishes only a title: 0 before, 2 after. That looked like a cost
>   this change invented until the PLAIN and double-quoted spellings were measured in the
>   identical position -- both already refused, before and after, and both allow on main. So
>   it is the trade this header already records (treating a flag that BEGINS a quoted run as
>   prose was a measured fail-open) reaching one more spelling, not a new class. **Measure the
>   sibling spelling before calling a refusal new.**
>   **And the probe's own encoding was wrong until that reading.** A block/allow pair cannot
>   say "refuses whatever the file holds", which is what a fail-CLOSED refusal does, so such a
>   case was being scored as a correct block. A third outcome is stated rather than hidden --
>   **an instrument that cannot express an outcome will quietly record it as another one.**
>   **THE OTHER NEW FINDING DOES NOT REPRODUCE, AND THE MECHANISM IS THE USEFUL PART.** An
>   ANSI-C word holding an escaped quote was said to desync `quotedRuns` -- the walk added two
>   commits earlier -- so that a following quoted gh substitution is never lifted. It cannot:
>   that walk is handed ONE TOKEN at a time, the tokenizer having already split the command,
>   so a run closing early cannot reach the next token. The finding assumed a command-wide
>   walk. The pre-`quotedRuns` commit scores WORSE on those cases (4/11 against 6/11), so it
>   is not a regression of that commit either -- **naming why a finding cannot happen is worth
>   more than recording that it did not**, because the next report of the same shape is
>   answered without re-probing.
>   Red-first 5 of 11 new assertions; the other 6 are controls. Sweep: 81 probes before and
>   after, whole outputs diffed entire, only this round's hunk. 588 guard tests.
>   **A FINDING CLOSED BY A SIDE EFFECT, ONE ROUND BEFORE IT WAS FILED -- AND THE COMMIT IT
>   WAS FILED AGAINST IS THE ONE THAT CLOSED IT** [MEASURED 2027-01-01]. Review 60 reported
>   that the quoted-substitution lift skips the `depth`/`inBacktick` bookkeeping, so a word
>   MIXING a quoted and an unquoted substitution loses the unquoted one's contribution and a
>   later operator cuts the `gh api` invocation before its write flags. **The skip is real** --
>   the lift branch does `continue` before that accumulation -- and the consequence is not.
>   Measured across the branch: `6215f4b`, which predates `quotedRuns` ENTIRELY, fails the same
>   two shapes, so generalising the lift did not make the skip reachable, contrary to the
>   filing; and `a5e1c38`, the expansion-arming commit, scores **8/8**. Review 60 ran on
>   `a5e1c38`. **A report names the commit it ran against, and on a branch that moves every few
>   minutes that commit has often already closed the shape** -- this file records re-measuring
>   before crediting a finding, and this is the first time the answer was "your own subject
>   closed it".
>   **NO CODE CHANGED THIS ROUND, AND THE SHAPES ARE PINNED ANYWAY.** A fix that closes
>   something as a side effect is exactly the coverage that disappears quietly: nothing in the
>   suite held these until now, and the entry that says so two rounds up -- where an unscored
>   probe line flipped on its own -- is the same lesson from the other direction. Of the 8 new
>   assertions **2 discriminate** against `3bc4259` by name, the third mixed shape passes even
>   there, and 6 are controls. 596 guard tests.
>   **AND MY OWN CONTROL CARRIED A WRONG EXPECTATION FOR THE SECOND ROUND RUNNING.** It put a
>   real `&&` boundary before a second `gh api` that carries a file-backed field, and expected
>   exit 0 -- but gh sends such a field whatever the method, so that command publishes and
>   refusing it is correct. main allows it, having no content gate at all. The previous round's
>   wrong control was an invalid-bash case; this one is valid bash whose CONSEQUENCE I got
>   wrong. **A control is the one assertion whose own correctness nothing else checks**, and
>   running it is what caught both.
>   **THE SHORT CONTENT FLAG CUT ITS VALUE AT THE LAST LETTER, AND KEPT pflag's SEPARATOR**
>   [MEASURED 2027-01-01, gh 2.89.0, filed by review]. pflag gives a cluster's value to the
>   FIRST value-taking flag in it and consumes a following `=` as a separator: `-L1L2`,
>   `-dL1L2` and `-L=1L2` all report `invalid argument "1L2"`, with `-L=3` reaching the API as
>   the control that flag parsing succeeded. The guard's letter run was GREEDY in BOTH readers,
>   so it cut at the LAST matching letter -- `-FaFb.md` resolved `b.md` where gh reads
>   `aFb.md` -- and the token reader kept the `=`, so `-F=x.md` resolved `=x.md`. With a clean
>   decoy at each of those names, **6 of 12 shapes published a planted key at exit 0 after
>   genuinely reading a file**: the wrong-file shape, for the tenth time here. **PRE-EXISTING**
>   -- main and every commit of this branch score 6/12 -- so neither half is a regression of
>   the commit the review named, which was the flattering reading available in the other
>   direction.
>   **THE FINDING'S OWN QUALIFIER WAS THE LOAD-BEARING WORD, AND MY FIRST PROBE DROPPED IT.**
>   It said the *ANSI-C-activated* short reader misreads `-F=value`; I probed the plain
>   spelling, found it BLOCKS, and nearly filed that half as not reproducing. It blocks because
>   the REGEX reader's separator class already eats the `=` and resolves the real file -- so
>   the plain spelling is **coverage depending on a second reader getting it right**, which
>   this file already says is not coverage. In the ANSI-C spellings there is no contiguous flag
>   for that reader to match, the token reader is the only path, and the decoy is scanned.
>   **Reproduce a reported shape AS REPORTED, qualifiers included** -- fifth time on this file,
>   and the first where the dropped word was the one naming the only reader that runs.
>   **THE TWO HALVES ARE STRICTLY DISJOINT, which is the second time that answer has come up.**
>   Lazy alone 10/12, leaving both `=` shapes; the `=` alone 8/12, leaving all four greedy
>   shapes; together 12/12. Reverting the whole fix turns 6 tests red by name, the lazy half
>   alone leaves 2 red and the `=` half alone 4 -- the suite and the probe agreeing about which
>   half covers what. *Run each half: the answer has now been both, neither, one-depends-on-the-
>   other, strictly disjoint (twice), and one half pure surface area.*
>   The cry-wolf direction is pinned: `gh api <path> -F key=value` is a FIELD, not a path, so a
>   file beside it holding the value must still exit 0. Red-first 6 of 12 new assertions; the
>   other 6 are controls, two of them labelled as blocking by the regex reader rather than by
>   the reader under test. Sweep: 83 probes before and after, whole outputs diffed entire, only
>   this round's hunk, and this round's probe confirmed present in the before-file. 608 guard
>   tests.
>   **pflag's OPTION TERMINATOR WAS READ AS A FLAG, AND SO WAS THE FILE AFTER IT** [MEASURED
>   2027-01-01, gh 2.89.0]. After a bare `--` every remaining token is a positional however it
>   is spelt: `gh pr list -- -L abc` answers `unknown arguments ["-L" "abc"]`, where the same
>   command without `--` answers `invalid argument "abc" for "-L"`. A file whose name begins
>   with `-` is legal and `--` is the documented way to pass one, so for `gh gist create` and
>   `gh release create` that token IS the file. The positional reader skipped every token
>   starting with `-`, so it was never opened: a planted key published at **exit 0** in five
>   shapes -- gist create, gist edit, release create, release upload. **PRE-EXISTING**: main
>   and every commit of this branch score 5/10.
>   **IT CAME FROM A REVIEWER'S STATUS LINE, NOT FROM A FINDING, FOR THE SECOND TIME.** The
>   line said it was checking "bypasses involving equals and option marker"; the equals half
>   arrived as a filed finding an hour earlier and the marker half never did. Nothing here had
>   ever probed `--` in 84 probes. The `gist edit --add` gap was found the same way, and the
>   lesson is the same one level out: **what a reviewer is PROBING is worth probing yourself**,
>   because its status lines name shapes its report may never reach.
>   **NEITHER HALF ALONE MOVES A SINGLE CASE, and measuring said so before shipping.**
>   Consuming the marker without guarding the dash-skip leaves 5/10 -- the marker was already
>   being skipped as a flag, so consuming it changes nothing visible. Guarding the dash-skip
>   without consuming the marker leaves 5/10 -- the flag is never set. Together 10/10. That is
>   the second time this file has met the both-or-neither answer, after the backslash-newline
>   round, and the second time each half was run BEFORE shipping rather than after.
>   **ONE CASE BLOCKS BY LUCK AND IS LABELLED RATHER THAN COUNTED.** A QUOTED dash name blocked
>   before this fix too, because the dash-skip tested the RAW token and `'-secret.md'` begins
>   with a quote. Coverage by rule and coverage by luck score the same, so the test says which
>   it is -- otherwise a later change to that comparison would silently take it away. The
>   release control is the one that decides the fix's shape: the marker must not consume the
>   TAG's `skipFirst` slot, or the asset is skipped and the case exits 0.
>   Red-first 5 of 10 new assertions; the other 5 are controls. Sweep: 84 probes before and
>   after, whole outputs diffed entire, only this round's hunk and zero lines worse. 618 guard
>   tests.
>   **THE FOURTH MERGE, AND THE FIRST WHERE EACH SIDE HELD SOMETHING THE OTHER NEEDED**
>   [MEASURED 2027-01-02]. #1670 landed on main with twelve more gate gaps while this branch was
>   fixing readers. Built from BOTH gap lists, as this file's own rule requires after the merge
>   that was nearly resolved the wrong way round: on **main's own twelve**, plus its three
>   deliberate absences as controls, this branch scored **15/15 and main 13/15** -- main fails
>   `gh pr revert --body-file` and `gh label create -d`, two shapes its entry claims. The other
>   direction: main fails **19 of this branch's 68 probes**, roughly a hundred fail-opens. So the
>   guard resolved to this branch -- and main still held **one shape nothing here covered**:
>   `gh workflow run -F notes=@file`, which gh's own help says respects @ syntax, with inputs
>   shown on the run. Two spellings, both fail-open here, both blocked by main.
>   **ADDING THE TABLE ROW CLOSED NOTHING, which is the one-end-wired shape caught by re-running
>   the probe rather than by assuming.** The field reader sat behind an `isApi` gate, so the
>   noun armed the gate and no reader opened the file. The gate now asks which commands read a
>   field's `@file` -- `api` and `workflow` -- instead of which command is `api`.
>   **TWO OF MAIN'S DOCUMENTED LIMITS ARE CLOSED HERE, and its own note says what to do about
>   it.** Limit 3 (a chained `gh api` muting the `-F` reader) and limit 2 (three method-value
>   spellings) are pinned on main as exit-0 gap rows; measured on the merged guard all seven and
>   all three BLOCK, each with a clean control at 0, because this gate arms on the CONTENT
>   ARGUMENT rather than on the method. main's describe says in so many words that a red row
>   there means a limit closed and the header should be corrected rather than the assertion, so
>   they are kept as blocking assertions with the measurement beside them.
>   **MAIN'S INTERNAL-HELPER TESTS WERE REPLACED, NOT DELETED.** Twenty-two assertions called
>   `apiPublishes`, `methodValue`, `isRedirectOperator`, `ghDispatched` and its at-file flag
>   pattern, which this implementation does not have. Every shape they stood for was first driven
>   END TO END through the real hook against both guards -- **12/12 each, including all eight
>   read/cry-wolf controls** -- and that measurement is now the pinned replacement. A test of an
>   implementation's internals cannot cross to another implementation; the behaviour can, and
>   checking that first is the difference between replacing coverage and losing it.
>   **AND DELETING THEM BROKE THE ENV-VAR RATCHET IN THE DIRECTION NOBODY WATCHES.** Those
>   comments were the only users of an allowlist entry, so removing them left it unused and the
>   checker said so -- it fails BOTH ways, which is the whole point of a ratchet. The method it
>   recorded is worth keeping and is carried into the replacement: setting that variable makes gh
>   print the request line before sending, so the method it chose can be read WITHOUT attempting
>   a write. That is the measurement behind "parameters make a `gh api` call a POST". A second
>   complaint was my own: a constant named in a new comment reads as a variable name.
>   **The merged file was checked, not the diff.** 68 probes against the merged guard: three
>   short of full marks, all three documented refusals, **zero fail-opens**; 655 guard tests, 669
>   with the registry suite, full suite 15,352 passed and 0 failures. Of main's tests exactly one
>   is absent by intent -- its limit-3 row, replaced by the closure version carrying main's four
>   shapes -- and none of this branch's are.
>   **THE SHORT-FLAG RULES REACHED `-F` AND NOT ITS `gist edit` SIBLING, AND THE OPTION
>   TERMINATOR WAS COMPARED RAW** [MEASURED 2027-01-02, gh 2.89.0, filed by review]. Three
>   one-token defects, and every rule they needed was already written down in this same file.
>   The short `-a` letter run was GREEDY and kept pflag's `=`: its `-F` sibling was given the
>   lazy run and the `=?` two hundred lines up, and the rule never travelled, so `-aXaY.md`
>   resolved `Y.md` where gh reads `XaY.md`. And the option terminator was compared as the RAW
>   token, so `"--"`, `'--'` and `\-\-` went unrecognised, the dash-skip stepped over the
>   dash-named file, and a planted key published at **exit 0** in four shapes -- **the same
>   anchoring mistake fixed one branch below, in the same loop, in the same commit**, whose
>   comment names it. The house defect for the eighth time, twice in one report.
>   **The readers are PRE-EXISTING and the terminator is an INCOMPLETE FIX, and one control
>   tells them apart.** main fails the reader shapes identically; it also fails the BARE
>   terminator, so the commit that added that loop fixed one spelling of four rather than
>   breaking three. Both flattering readings were available, and only running main refused them.
>   **THE REVIEW'S QUALIFIER WAS THE LOAD-BEARING WORD, FOR THE SECOND TIME RUNNING.** It named
>   the ANSI-C-activated reader. The plain spelling BLOCKS -- but only because the raw text
>   holds the flag contiguously for the REGEX reader, whose separator class already eats the
>   `=`. A hex escape or split runs leave no contiguous literal, the token reader is the only
>   path, and both fail open. **A probe of the plain spelling alone would have refuted a real
>   finding**, which is exactly how the `-F` half of this same class was nearly dismissed an
>   hour earlier. Coverage that depends on a second reader getting it right is not coverage,
>   and the contiguous spellings are pinned as controls saying so rather than counted.
>   **STRICTLY DISJOINT HALVES, for the third time.** Reader alone: 8/12 and 7/7, every
>   terminator shape still open. Marker alone: 9/12 and 5/7, every reader shape still open.
>   Together 12/12 and 7/7. The suite agrees by name -- reverting both turns 8 red, the reader
>   half leaves 4, the marker half the other 4 -- so neither half covers the other's shapes.
>   *Run each half: the answer has now been both, neither, one-depends-on-the-other, strictly
>   disjoint (three times), and one half pure surface area.*
>   **AND THE SWEEP'S OWN SUMMARY LINE WAS A NEW INSTRUMENT ERROR.** Counting `^>` lines in the
>   before/after diff printed 12 and reads like twelve regressions; the `>` side is the AFTER
>   side, so those twelve lines ARE the fixes. The honest reading is the hunks themselves: 70
>   probes, whole outputs diffed entire, only this round's probe and one temp-directory name.
>   **A count is not a reading** -- fifth instrument error on this file's sweep, and the first
>   where the number was not merely misattributed but inverted.
>   Red-first 8 of 15 new assertions, 4 per half; the other 7 are controls, two of them
>   labelled as blocking by the regex reader rather than by the reader under test. 670 guard
>   tests, full suite 15,367 passed and 0 failures.
>   **A SEPARATOR BASH PRODUCES IS STILL A SEPARATOR, AND ITS SIBLING IS A LIMIT -- ONE
>   REPORT, TWO VERDICTS, DECIDED BY VISIBILITY** [MEASURED 2027-01-02]. Two shapes sat in a
>   reviewer's list for three reviews with no discussion link and were never measured here.
>   `${IFS}` expands to whitespace, so `--body-file${IFS}f.md` is ONE token in the text and
>   TWO words to bash -- `printf` prints `[--body-file][f.md]` -- and gh receives the ordinary
>   flag and path pair. Neither spelling matched, nothing was recorded, and a planted key
>   published at **exit 0** in three shapes. **Third separator mistake on this file**, and the
>   first where the separator is one bash MAKES rather than one it reads.
>   **The flag is CONTIGUOUS in the text, which is the whole difference.** This file's own rule
>   separates a SPELLING a non-executing scanner can read from an EXPANSION it never can; the
>   flag here is plainly visible and only the gap is expanded, so the reader can see it and
>   fail CLOSED. Its sibling -- an unquoted variable holding the content flag ITSELF, which
>   word-splits into real arguments while the text holds only `$C` -- cannot be seen at all,
>   and is now **KNOWN LIMIT 6** with a pinned test rather than a silent gap. **Visibility, not
>   parsing difficulty, is what separates a gap from a limit.**
>   **AND THE LIMIT WAS NOT CLOSED BECAUSE CLOSING IT WAS MEASURED TO BUY NOTHING.** Arming the
>   gate on an unresolvable argument changes none of those cases: where the METHOD alone is
>   expanded and the content flag is visible, the gate ALREADY arms on the content argument and
>   the file is read -- that control is the measurement. Where the flag is inside the variable
>   no reader has anything to find, so closing it means REFUSING every `gh api` carrying an
>   unresolvable argument, ordinary reads included, with nothing in the text to tell them
>   apart. **Writing down why a fix would not work is worth more than leaving the gap
>   undescribed**, and it is the third time on this file that the obvious fix was run before
>   being rejected rather than argued down.
>   **THE LIMITS PIN WENT RED ON PURPOSE FOR THE THIRD TIME, AND ITS OWN TITLE WAS STALE.** The
>   pin asserts the header documents limits 1-5 and NOT a sixth, so that a limit cannot be
>   added to the code without the suite learning about it; adding limit 6 with its own test is
>   exactly the condition it guards, so the ratchet moved up one rather than being deleted, and
>   removing limit 6 from the header still turns it red. Its title read "exactly these four
>   limits" while the loop already checked five -- **the stale description this suite exists to
>   catch, one level in: a test's NAME is a claim too, and nothing was checking it.**
>   3/8 before on main and on every commit of this branch, 6/8 after, the two remaining being
>   limit 6. Red-first 3 of 8 new assertions; the other 5 are controls and the limit pin.
>   Sweep: 72 probes before and after, whole outputs diffed entire, only this round's hunk --
>   run BEFORE the tests this time, because the fix touches the shared token reader every
>   content flag calls. 678 guard tests, full suite 15,375 passed and 0 failures.
>   **TWO FINDINGS, NEITHER REPRODUCING, AND THE FIRST IS RIGHT ABOUT THE CODE AND WRONG
>   ABOUT THE DIRECTION FOR THE FIFTH TIME** [MEASURED 2027-01-02, filed by review 66, which
>   also CONFIRMED the previous round by dropping its three rows: the list went 20 to 18].
>   The `-` stdin branch was said to skip a release tag's `skipFirst` slot, letting the asset
>   publish unscanned. The MECHANISM is exactly as described -- that branch does `continue`
>   without consuming the slot -- and the CONSEQUENCE is the opposite: the stdin refusal
>   fires first and refuses the whole publish, so nothing publishes at all. **A planted case
>   alone cannot tell a correct refusal from a leak**, and the clean-file assertion beside
>   each is what made this a measurement rather than a guess in the flattering direction.
>   **AND THE SECOND WAS A REFUTATION I HAD ALREADY FILED, RE-MEASURED RATHER THAN CITED.**
>   `$$(` inside double quotes was refuted in an earlier round; the tokenizer has changed
>   twice since, so answering from that entry would have been trusting a reading taken
>   against different code. It holds -- `$$` is the PID and a `(` inside a double-quoted run
>   is literal, so no substitution opens and the flag after it is read, in both directions.
>   This file already records a refutation of mine that decayed the moment someone created a
>   file with a dollar in its name; **the cure is to re-run it, not to re-read it.**
>   **NO CODE CHANGED, AND THE COUNT IS TAKEN RATHER THAN CLAIMED.** Of 8 new assertions,
>   **0 discriminate** against the pre-merge commit and **1 against main** -- the quoted-dash
>   stdin spelling, coverage this branch added two rounds ago. Calling them red-first would
>   have been this file's fifth false PR-body claim; they are pins, and pins are what keep
>   side-effect coverage from disappearing quietly. 8/8 identical on HEAD, on the pre-merge
>   commit and on main. 686 guard tests.
>   **AN OPERATOR INSIDE A SPACED ARITHMETIC EXPANSION IS ARITHMETIC, NOT SHELL SYNTAX**
>   [MEASURED 2027-01-02, gh 2.89.0 and bash, filed by review 67]. bash resolves `$[1 | 2]`
>   to 3 and hands the content flag after it over unchanged -- `printf` prints
>   `[--title][3][--body-file][f.md]` -- and `&&`, `||`, `|` and `&` are all valid arithmetic
>   there, while `;` is NOT and so cannot run at all. The tokenizer splits words on
>   whitespace, so each arrived as a bare token, `isShellBoundary` read it as syntax, and the
>   `gh api` invocation was cut before its method and its field file: a planted key published
>   at **exit 0 in four spellings**. A REGRESSION against main, which blocks all four because
>   it does not scope the invocation at all -- 14/15 there against this base's 11/15, 15/15
>   after -- and the **SIXTH** fail-open that one scoping has produced of exactly this shape.
>   **MY FIRST PROBE FOUND ONE FAIL-OPEN WHERE THERE WERE FOUR, BECAUSE I BUILT IT FROM THE
>   REPORT.** The review named the `>` spelling; `>` is not in `SHELL_BOUNDARY`, so it could
>   never fail, and the one operator I added beside it happened to be the one that could.
>   Re-deriving the case list from what bash ACCEPTS inside arithmetic -- asked of the shell,
>   four operators valid and `;` rejected -- turned 1 into 4. **A matrix built from the report
>   measures the report**, which this file records three times about other people's matrices
>   and twice about mine; the `>` and `<` rows are now labelled CONTROLS rather than counted,
>   because an assertion that cannot go red has measured nothing.
>   **The fix adds no rule, it reuses the frame already there.** `$[` opens an expansion only
>   `]` closes, the same shape as the substitution depth `shellWord` already carries across
>   tokens, so it is accumulated the same way and marked with the same `inner` set that means
>   "not this command's syntax". Clamped at 0, because an ordinary `]` in a filename closes a
>   frame the walk never saw open -- a control pins that, and another pins that a genuine `;`
>   outside any arithmetic still scopes the first command, which is the assertion that decides
>   the design: if the counter were ever left open, every later boundary would be ignored.
>   **BOTH HALVES ARE NEEDED AND NEITHER MOVES A CASE ALONE** -- the frame without a consumer
>   is a no-op, the consumer without the frame never fires: 11/15, 11/15, then 15/15, measured
>   before shipping. Third time that answer has come up, after the backslash-newline and
>   option-terminator rounds. *Run each half: the answer has now been both, neither,
>   one-depends-on-the-other, strictly disjoint (three times), and one half pure surface area.*
>   **And main fails a shape this branch blocks**, so neither side is better: main's verb walk
>   stops at that bare `|`, its gate arms on nothing and no reader runs. Pinned here so the
>   coverage cannot be lost quietly in a later merge.
>   Sweep: 84 probes before and after, whole outputs diffed entire, only this round's four rows
>   and a temp-directory name, and this round's probe confirmed present in the before-file.
>   Red-first 4 of 10 new assertions, by name; the other 6 are controls and pins. 696 guard
>   tests.
>   **A FLAG CAN MEAN "THE CONTENT IS ON STDIN", AND THE PATH-SHAPED NAMES DO NOT COVER IT**
>   [MEASURED 2027-01-02, gh 2.89.0; one row filed by review 68, two found by enumerating the
>   CLI]. `STDIN_NAMES` holds `-`, `/dev/stdin` and siblings -- names that arrive where a PATH
>   is expected. `gh workflow run --json` reads its inputs from STDIN (gh's own help, and its
>   own example pipes into it) and `gh gist create -f` exists only to NAME stdin content, so
>   neither reached that refusal: the gate armed, no reader found a name, and the hook exited
>   0 on content it cannot see -- **the same unscannable content refused as `-` and allowed as
>   `--json`**. PRE-EXISTING, main identical, 8/16 before and 16/16 after.
>   **THE ENUMERATION FOUND TWO SHAPES NO REVIEW HAS NAMED, AND THIS TIME THE QUESTION IS
>   WRITTEN DOWN.** Three earlier enumerations here recorded a conclusion and not their
>   question, and each was narrower than it read; the question asked was "across every gh noun
>   and verb, which FLAGS read their value from standard input?", matched on the help text
>   saying STDIN on a flag line, with `gh workflow run --json` as the positive control. It
>   returned `gh agent-task create -F, --from-file`, whose NOUN was absent from the publishing
>   table entirely -- so the gate never armed and no reader ran, and the INLINE spelling is the
>   proof, since text on the command line is scanned the moment it arms. `secret set -b`,
>   `variable set -b` and `auth login --with-token` are deliberately excluded and pinned.
>   **THE PARTS DECOMPOSE A FOURTH WAY.** The noun alone scores 10/16; the content-flag entry
>   alone is a **PURE NO-OP** at 8/16, because no reader runs until the noun is known; the two
>   together 12/16; and the stdin refusal is independent at 12/16 alone. So one part depends on
>   another AND a third is strictly disjoint, in one change -- *run each half* has now returned
>   both, neither, one-depends-on-the-other, strictly disjoint (three times), one half pure
>   surface area, and now a mixture of the last two at once.
>   **AND THE FIRST ATTEMPT CRASHED, WHICH READS EXACTLY LIKE A BLOCK.** It named `raw`, which
>   in that function is `rawTokens`, so the guard's own fail-CLOSED handler refused every
>   command whose noun reached the new loop -- scoring **14/16 with the four planted cases
>   "blocking"**. Only the two CLEAN controls told the difference, for the third time on this
>   file: pair every planted case with a clean one.
>   **A CLAIM I WROTE IN THE FIX'S OWN COMMENT WAS FALSE, IN THE FLATTERING DIRECTION.** It
>   said unscoping the refusal "turns these three red and nothing else", naming the `--json`
>   read controls. Measured by deleting the scope: **16** tests go red and those three are NOT
>   among them -- `gh pr list` never arms the gate, so they exit 0 before this function runs
>   and pass with the scope or without it. They pin the GATE, and are now labelled as that
>   rather than left reading as evidence for a scope they never exercise; what the scope
>   actually protects is the `gh api` field and method-value suite. **A claim about what a
>   control measures is a claim like any other**, and this one was wrong in the direction that
>   survives unchecked.
>   **The noun pin went red for the FOURTH time and was updated the same way**, with the reason
>   beside it -- and it turned out to exist TWICE under one name, a duplicate that survived the
>   merge of main #1670. Both copies are updated and neither deleted, because removing an
>   assertion is the one move this file's history warns against; the duplication is reported
>   rather than resolved silently.
>   Sweep: 86 probes before and after, whole outputs diffed entire, only this round's rows plus
>   an older probe's `workflow run --json` line flipping from allow to refuse -- coverage
>   reaching past its own case list. Red-first 8 of 16 new assertions, by name; the other 8 are
>   controls. 712 guard tests, full suite 15,409 passed and 0 failures.
>   **A BRACKET INSIDE AN ARITHMETIC EXPANSION OPENS A SUBSCRIPT, AND THE FRAME THEN CLOSED A
>   TOKEN EARLY** [MEASURED 2027-01-02, filed by review 69 against the commit that added the
>   frame]. bash resolves `$[...]` before gh runs, and a `[` INSIDE it opens an ARRAY SUBSCRIPT whose
>   `]` closes the subscript and not the expansion -- `printf` prints `[--title][1][B]` for
>   `$[a[0] | 1]`, and every spelling below is valid bash. Counting every `]` as a closer ended
>   the frame one token early, so the operator after it was read as shell syntax, the `gh api`
>   invocation was cut before its method and its field file, and a planted key published at
>   **exit 0** in eight shapes. **INCOMPLETE FIX, not a regression, and only running the earlier
>   commits says so**: the commit before the frame scores 7/18, the frame commit 10/18, this
>   18/18 -- monotonic, so the frame closed the unsubscripted shapes and left the subscripted
>   ones. Both flattering readings were available.
>   **AND NEITHER SIDE IS BETTER, FOR THE FOURTH TIME ON THIS FILE.** main scores 15/18, failing
>   the three shapes where the verb walk stops at the operator so the gate never arms and no
>   reader runs -- which this branch blocks -- while this base fails the five where the
>   invocation is cut, which main blocks only because it does not scope the invocation at all:
>   the **SEVENTH** fail-open that one scoping has produced. The two failure sets do not overlap
>   by a single case, so the union is the only resolution, which is this file's own merge rule.
>   **THE OBVIOUS SECOND HALF WAS MEASURED AS PURE SURFACE AREA AND REVERTED BEFORE SHIPPING,
>   WHICH IS THE REUSABLE PART.** The frame spans tokens in the spaced-out spelling
>   (`$[ a[0] | 1 ]`, valid bash), so the incoming depth looked necessary and was threaded into
>   the walk. Alone it moves **nothing** -- 10/18, exactly the unfixed score -- and beside the
>   nesting rule it adds nothing either, because gating the DECREMENT on depth already stops a
>   continuation token closing the frame wrongly. **Widening the probe to the spaced-out shapes,
>   the only inputs that transformation touches, is what proved it** -- so for once the
>   transformation/input lesson was paid in the probe instead of a round later in the tests. Over
>   -detecting there is free: a frame left open only widens what the gate reads, and a six-case
>   cry-wolf probe allows 6/6 with it and without it. Second time a half has been reverted as
>   surface area here, and the first time the distinguishing input was written before deciding.
>   **AN EIGHTH FALSE CLAIM IN MY OWN PR BODY, THIS TIME A ROW OF THE HEADLINE SCORE TABLE**
>   [MEASURED 2027-01-02, filed by the Grok reviewer, not by me]. The table said this branch
>   exits 2 on an unreadable gist path, and the prose beside it called that an opposite call from
>   the closed duplicate -- fail-open there, fail-closed here. Measured with a DIRECTORY in place
>   of the file, which `readFileSync` refuses even for root: **both exit 0, and so does main.**
>   The row asserted a fail-CLOSED behaviour the branch does not have, inside the table that is
>   the argument for the branch. The `want` column stays 2 because the header promises fail
>   -CLOSED, and that promise holds for the body flag -- 2 whether its path is unreadable or
>   absent -- and not for the gist positional, which is KNOWN LIMIT 4.
>   **MY FIRST PROBE OF IT MEASURED NOTHING, BECAUSE THIS SESSION RUNS AS ROOT.** It made the
>   path unreadable with `chmod 000`, which root reads anyway, so exit 0 meant a clean READ
>   rather than a skip -- and the neighbouring body-flag row read 0 for that same bogus reason,
>   which would have been reported as the guard's whole fail-CLOSED promise collapsing. Only the
>   planted/clean pair beside each case separated them. **Ask what the instrument can actually
>   withhold from you**: as root, file permissions are not an instrument at all, and a directory
>   is. Eight bodies now, **seven of the eight caught by a bot rather than by me.**
>   **And `gh pr create --template` is excluded with its reason written down rather than simply
>   overlooked.** It takes a FILE and no enumeration here has ever asked for it, because the
>   question was always which flags read a content FILE, matched on a `-file` suffix or a
>   body/notes/comment spelling -- the question-narrower-than-the-answer shape, for the fourth
>   time. gh's own help says the body comes from an interactive PROMPT unless the body or fill
>   flags are given, and the template flag only seeds that prompt's editor, so a person sees the
>   text before it is submitted, unlike the body flag, which publishes unattended. **NOT CHECKED
>   end to end**: `--dry-run` warns it "may still push git changes", so the publishing half was
>   never driven from this session and this rests on the help text, which this file has already
>   caught being wrong once about `--input`. Pinned as a control so the decision is visible and
>   reversible rather than invisible.
>   The guard refused its own author for the TENTH time this session, on a heredoc that spelt the
>   content flags literally; reworded, never loosened (rule 9), and counted because the cry-wolf
>   cost is only honest when it is counted on oneself.
>   Sweep: every probe run before and after, whole outputs diffed entire, with this round's probe
>   confirmed present in the before-file. Red-first **8 of 18** new assertions, by name and
>   matching the probe's eight fail-open shapes exactly; the other 10 are controls and pins.
>   730 guard tests.
>   **THE READER ADDED TO FIX THE LAST GAP READ THE RAW ARRAY TWICE, WITH THE DECODED ONE TWO
>   LINES ABOVE IT** [MEASURED 2027-01-02, gh 2.89.0, filed by review 70 against the commit that
>   added it]. The stdin-flag refusal tested `toks` and then `rawTokens`, which in that function
>   are both `tokenize(cmd)` -- the same RAW array twice -- while `unqToks`, the decoded one, is
>   built two lines above the loop. So an escaped spelling, a flag split across quoted runs and
>   an attached short value all published piped content at **exit 0**, in five shapes. **This
>   file's house defect for the ninth time, and the third time inside the fix for its own
>   previous instance**; the rule about which REPRESENTATION a consumer reads was already
>   written down four entries up.
>   **THE QUOTED SPELLINGS BLOCKED BY ACCIDENT, AND ONE HALF OF THE FIX IS WHAT PROVED IT.** The
>   review named quoted, escaped and attached; measured, all four quoted spellings REFUSE on the
>   reported commit, so that third of the finding does not reproduce -- but they refuse because
>   the old pattern's lookbehind class admits a quote CHARACTER, not because anything was
>   decoded. Applying only the boundary half, which anchors the short run at the token's start,
>   turns the quoted short flag RED while fixing the two attached shapes: **a half that makes a
>   passing case worse on its own**, which is a new answer after both, neither,
>   one-depends-on-the-other, strictly disjoint and pure surface area. Coverage by accident is
>   not coverage, and the moment the character class changed it vanished -- so the tests for the
>   quoted group say out loud that one of the four is a measurement and three are pins.
>   **And a spelling the review did NOT name was real**: runs split mid-flag. Measuring the
>   reported list alone would have left it, for the same reason a matrix built from a report
>   measures the report.
>   **INCOMPLETE FIX, not a regression, and the earlier commits say so**: main and the commit
>   before the reader score 3/18, the reader commit 13/18, this 18/18 -- monotonic, so round 76
>   took it from 3 to 13 and left five shapes.
>   **THE CRY-WOLF COUNT WAS IDENTICAL BEFORE AND AFTER, AND CHECKING THEY WERE THE SAME THREE
>   IS WHAT MADE THAT A MEASUREMENT.** Both read 5/8 allowed, which could as easily have been
>   three old refusals swapped for three new ones. They are the same three, so the widened test
>   adds none -- and all three belong to THIS BRANCH, because main has no stdin reader and
>   allows 8/8. Round 76 bought its refusal at that price and did not say so. One of the three
>   is now fixed by a rule this file already had: after a bare `--` every remaining token is a
>   positional however it is spelt, so a file literally named `-f` is a filename and not the
>   flag, and the positional reader has known that for several commits. Not applying it one
>   reader along is the house defect again, in the same round that names it. 6/8 after.
>   **The remaining two are recorded as a KNOWN COST rather than hidden.** pflag gives a
>   cluster's value to the first value-taking flag in it, so in `gh gist create -d -f f.md` the
>   `-f` is the DESCRIPTION's value and the filename flag is never set: nothing is read from
>   stdin and refusing is a cry-wolf failure. Telling that from a real flag needs a table of
>   which short flags take values, which this reader does not have, and a test pins both
>   spellings so that if they ever start allowing, someone has added that table.
>   Sweep: every probe run before and after, whole outputs diffed entire, with this round's
>   probe confirmed present in the before-file. Red-first **6 of 23** new assertions; the other
>   17 are controls, pins and the two known costs, a count taken rather than assumed.
>   752 guard tests.
>   **A RULE IS NOT PORTABLE BETWEEN TWO READERS WHOSE FAILURE DIRECTIONS ARE OPPOSITE**
>   [MEASURED 2027-01-02, gh 2.89.0]. The commit before this one gave the stdin-flag refusal
>   the positional reader's option-terminator rule, so that a file literally named `-f` would
>   not be refused. It honoured the first `--` ANYWHERE in the command, and that is wrong
>   twice: pflag terminates flag parsing only for the command the `--` appears in -- each
>   chained command gets its own argv -- so an ordinary `gh pr list -- foo && gh gist create
>   -f x` lost its refusal; and a `--` consumed as a flag's VALUE is no terminator at all,
>   since `gh gist create --desc -- -f` answers "flag needs an argument: 'f' in -f", which is
>   gh reading that `-f` as a live flag. **SIX fail-opens bought ONE false block removed**:
>   9/10 on the commit before the rule with 0 fail-opens, **3/10 with it**, main 2/10 having
>   no stdin reader at all. A REGRESSION of this branch, and the trade this header keeps
>   recording, in the wrong direction -- a file named `-f` is pathological where a chained gh
>   command is not.
>   **THE JUSTIFICATION WAS WRONG TWICE, AND BOTH HALVES WERE MEASURED RATHER THAN ASSUMED.**
>   The comment introducing it said the positional reader already carries this rule, so not
>   applying it here was the house defect one reader along. Measured: that reader's rule is
>   already SCOPED -- a prior command's `--` does not reach it -- so what was copied was the
>   idea without the scoping. And its failure direction is INVERTED: there a terminator makes
>   the reader stop SKIPPING dash-named tokens, so a spurious one makes it read MORE, which is
>   safe, while here it makes the reader look LESS, which leaks. **"The sibling reader already
>   does this" is the house defect's own cure quoted back as a cause**, and it is the first
>   time on this file that applying the shared-rule lesson was itself the defect.
>   **THE FIX IS A REVERT, AND THE REASON IT IS NOT A SCOPE IS MEASURED.** Scoping to the
>   invocation closes only the three chained shapes; the flag-value half needs a table of which
>   short flags take values, which this guard does not have and which is the same table the
>   `-d -f` KNOWN COST already waits on. So the refusal is unscoped and the false block is
>   pinned as a cost, which is the documented fail-CLOSED direction. The assertion that
>   asserted `0` for one commit now asserts `2`, with the six rows it pays for named beside it.
>   **FOUND FROM A REVIEWER'S STATUS LINE FOR THE SIXTH TIME, AND THE REPORT NEVER NAMED IT.**
>   Review 72 printed "checking whether the stdin-flag refusal stops at an unrelated `--`
>   token" three times running while its filed list stayed at nineteen items, none of them
>   this. *What a reviewer is PROBING is worth probing yourself* -- and this time the shape it
>   was probing was a defect I had committed the round before.
>   Sweep: 105 probes run before and after, whole outputs diffed entire; the only hunks are
>   this round's six shapes closing, the recorded cost moving 6/8 to 5/8 on the cry-wolf probe,
>   and a temp-directory name. **Zero lines worse.** The presence check needed correcting
>   mid-read, which is a new form of an old instrument error: grepping the before-file for a
>   string the probe never PRINTS returned 0 and read exactly like a probe that never ran.
>   *Check for the probe's HEADER line, not for content you assume it emits.* Red-first
>   **7 of 11** new assertions, matching
>   the probe's six fail-open shapes plus the flipped cost; the other 4 are controls, among
>   them one pinning that the positional reader still reads a dash-named file after a REAL
>   terminator and still ignores a prior command's. The guard refused its own author twice
>   more -- once correctly, on a path that genuinely did not exist because the command that
>   would have written it was itself refused, and once as the **eleventh false block**, where
>   prose in a heredoc armed the gate and a reader resolved a repo file holding real values.
>   Counting a correct fail-CLOSED refusal as cry-wolf would inflate that number in the
>   direction that merely sounds self-critical. 763 guard tests.
>   **I READ A HELP PAGE'S PROSE AND ITS FLAGS AND STOPPED BEFORE ITS EXAMPLES, THEN CALLED
>   THE QUESTION UNANSWERABLE** [MEASURED 2027-01-02, gh 2.89.0, both filed by review 73].
>   Asked whether the gist verb reads stdin with NO filename argument, I read the help's
>   opening sentence -- *"pass `-` as filename to read from standard input"* -- took it as
>   exclusive, recorded **NOT_CHECKED**, and said in a PR comment that settling it would mean
>   publishing a real gist to the account. The help answers it eleven lines below where I cut
>   the output: its last example is a pipe into the bare verb, and cli/cli's own validator
>   returns nil for no args unless stdin is a TTY. **It needed more `head`, not a publish.**
>   The tenth false claim this branch's own prose has carried, and the ninth caught by
>   something other than me. *Read a help page's EXAMPLES before calling its prose
>   exhaustive* -- "enumerate the tool, not the report" is recorded four times above and every
>   one of those passes grepped flags and subcommands, never examples.
>   **The second finding is the separator mistake again, and `shellWord` already had the
>   rule.** bash splits at an operator glued to a flag, so `--json;cat` reaches gh as a bare
>   `--json` (printf prints it), while this tokenizer splits on whitespace alone and the
>   lookahead met `;`. `shellWord().cut` cuts at the first BARE delimiter and keeps a QUOTED
>   `;` inside the value, so `"--json;x"` stays the single argument bash makes of it -- that
>   control is what decides the fix, because widening the lookahead to accept an operator
>   character outright would refuse it. PRE-EXISTING; main fails it too.
>   **THE HALVES ARE STRICTLY DISJOINT, AND ONLY ONE SHIPPED.** Glued alone 7/12, the
>   bare-gist refusal alone 9/12, together 12/12 with 0 fail-opens and 0 false blocks -- 3 and
>   5, no overlap, the fourth time that answer has come up here. **The bare-gist half is
>   RECORDED AS AN OPEN GAP rather than landed**, because the existing suite caught it
>   breaking four assertions, one of them a genuine FALSE BLOCK: `gh gist list new` publishes
>   nothing, yet `ghSubcommands` records that trailing word as a create candidate and there is
>   no competing `list` entry to outrank it, since that walk records only PUBLISHING verbs.
>   The other three flip documented behaviour -- a dash-named positional KNOWN LIMIT 4 says is
>   skipped, and two expansion-verb rows. **Over-detecting is free at the GATE and is not free
>   in a reader that acts on it**, which is this file's own rule met from the acting side for
>   the first time: every earlier instance was a reader that did too little. Closing it means
>   teaching the gate to tell a real verb from a word that merely spells one, which is a
>   change to `ghSubcommands` and its four callers, not to this reader -- the owner's call,
>   not a quiet edit to the four assertions standing in its way (rule 9).
>   **The first attempt located the verb with a literal scan and broke TEN assertions in their
>   CLEAN direction**, because a verb supplied by an expansion matches no literal, leaving the
>   loop unrun and `positional` false. Re-keying it on `verbAt`, the index the gate already
>   computed, took it to four. Both readings came from the regression suite rather than from
>   any probe of mine -- *the test written for a past round is the only instrument that
>   measures a fix you did not think to probe*, for the second time on this file.
>   **The recorded gap is pinned as exit 0 and labelled a GAP, not a pass**, so if a row ever
>   returns 2 the block becomes the refusal assertions it stands in for. An unpinned gap is how
>   this file has twice lost coverage quietly.
>   Red-first **3 of 10** new assertions, matching the probe's three glued shapes exactly; the
>   other 7 are controls and gap pins, a count taken rather than assumed. The guard refused its
>   own author twice more, both the prose class -- `gh gist create` written in a probe armed the
>   gate and a reader resolved a repo file holding real values. 773 guard tests.
>   **THE FIX REACHED FOUR SHAPES ITS OWN CASE LIST NEVER NAMED, AND NOTHING PINNED THEM**
>   [MEASURED 2027-01-02, no code change]. `shellWord().cut` cuts at any member of
>   `SHELL_DELIM`, which holds both redirect characters, an ampersand and a closing paren --
>   **wider than `SHELL_BOUNDARY`** -- so the previous commit also closed an output redirect,
>   an input redirect, a background ampersand and a closing paren glued to a stdin flag. main
>   3/9, the commit before the fix 5/9, this 9/9. They are pinned now: **coverage a change
>   reaches past its own case list is exactly the coverage that disappears quietly**, which
>   this file has recorded losing twice.
>   **FOUND BY PROBING WHAT A REVIEWER SAID IT WAS PROBING, for the seventh time** -- review
>   74's status lines read "probing the new stdin-flag cut condition" while its filed list was
>   still the previous review's. *What a reviewer is PROBING is worth probing yourself*, and
>   here the thing it was probing was my own fix from minutes earlier.
>   **MY PROBE REPORTED A FAIL-OPEN THAT IS NOT ONE, AND THE SHELL SETTLED IT.** A digit
>   before a redirect belongs to the preceding WORD: `printf` prints `[--json2]`, so the CLI
>   receives an unknown flag and reads nothing from stdin, and exit 0 is correct. Refusing it
>   would be a cry-wolf failure, so it is pinned as a control. **Checking the shell separates a
>   gap from invalid usage, for the seventh time on this file.**
>   **AND TWO INSTRUMENT ERRORS IN ONE PROBE, BOTH ALREADY WRITTEN DOWN HERE.** It scored a
>   stdin refusal's clean control as a mismatch, because a refusal about content the hook
>   cannot read holds WHATEVER the file says -- *an instrument that cannot express an outcome
>   records it as another one*. Then, handed a RELATIVE guard path while it runs node in a temp
>   directory, it exited 1 on all nine cases and read **0/9 on main and on the baseline**,
>   which looks exactly like a catastrophic fail-open until you notice the clean controls
>   failed too. Both lessons are in this header, and knowing them did not prevent either.
>   Red-first **7 of 7** discriminating assertions by name -- round 83's three glued shapes and
>   these four -- with both controls green. The guard refused its own author a **thirteenth**
>   time, the prose class again: a heredoc spelling these commands armed the gate and a reader
>   resolved a repo file holding real values. Reworded, never loosened. 779 guard tests.
>   **TWO HALVES THAT EACH ASSUMED THE OTHER WAS A TOKEN OF ITS OWN** [MEASURED 2027-01-02,
>   filed by review 74]. bash word-splits an unquoted substitution, so ONE expansion can
>   supply BOTH the noun and the verb and still reach the CLI as ordinary words -- `printf`
>   prints them separately and `bash -n` accepts it. An earlier round taught this walk that an
>   unresolvable token stands for every NOUN, and separately for every VERB; with both inside
>   one substitution the verb search found nothing, the walk fell through to a null verb, and
>   the gate called an ordinary publish not-publishing, so **NO READER RAN AT ALL** -- the
>   widest failure available here. PRE-EXISTING: main 2/7, every commit of this branch 3/7,
>   this 6/7 with 0 fail-opens.
>   **THE NOUN-ONLY AND VERB-ONLY SPELLINGS BOTH ARM, AND THAT IS WHAT LOCATED IT.** Neither
>   half was missing; the gap was exactly the case no half covered. *Ask which COMBINATION is
>   uncovered, not which rule is absent* -- reading either rule alone says the shape is handled.
>   **MY FIRST FIX MOVED NOTHING AND MY SECOND COST THREE FALSE BLOCKS.** The first read the
>   verb token's cut word: 3/7 before and after, because the token it wants is inside the
>   substitution and never reaches that comparison -- reverted rather than left looking like
>   coverage. The second pushed every verb of every unresolved noun with a real verb INDEX,
>   which handed the POSITIONAL reader a slot: it then resolved the next token as a file, and
>   **four tests went red -- three cry-wolf controls and a pinned LIMIT**. One value's
>   difference (`verbAt: -1`) arms the gate and gives that reader nothing: **786 passed, 0
>   failures**, same 6/7. *Over-detecting is free at the GATE and is not free in a reader that
>   acts on it* -- this file's own rule, and the second round running that it decided a fix.
>   **The residual is recorded rather than quietly closed.** A POSITIONAL publish whose noun
>   and verb both come from one expansion is still not read -- identical before and after, so
>   a standing gap and not a regression -- because closing it means giving that reader the
>   slot that cost the three false blocks. Pinned as a GAP, not a pass.
>   **And one KNOWN COST is pinned instead of hidden:** the QUOTED spelling arms too, though
>   bash keeps it one word and the CLI answers `unknown command`, so that command publishes
>   nothing and refusing it is cry-wolf -- 0 before, 2 after. Narrowing the branch to unquoted
>   tokens was written and MEASURED and moved nothing, because the tokenizer lifts a quoted
>   substitution's interior, so the two spellings are indistinguishable at that point. Removed
>   as surface area rather than kept as a distinction it does not make.
>   Red-first **5 of 7** new assertions by name -- the four shapes and the cost, which moved in
>   one direction and so discriminates; the gap pin and the control stay green. The guard
>   refused its own author a **fourteenth** time, prose again. 786 guard tests.
>   **AN EXPANSION IS NOT A DELIMITER, AND THE CUT STOPPED AT DELIMITERS** [MEASURED
>   2027-01-02, filed by review 75 against the commit that added the cut]. bash joins a
>   word's runs, so an EMPTY expansion glued to a stdin flag yields exactly the flag --
>   `printf` prints it for the bare, braced, substituted, backticked and PID spellings alike
>   -- while a NON-empty one yields a word that is not the flag at all. The value decides,
>   and no scanner that declines to run the command can read it, so this is an EXPANSION and
>   not a spelling: the documented direction is fail CLOSED, as it already is for a content
>   path holding one. 3/8 before, main 1/8, 8/8 after.
>   **THE HOUSE DEFECT IN THE FIX FOR ITS OWN PREVIOUS INSTANCE, FOR THE SEVENTH TIME, AND
>   TWO COMMITS RUNNING.** The commit before taught this reader that a bare OPERATOR ends the
>   flag; an expansion is not a delimiter, so `cut` never reached it. The round before that
>   was the same shape one reader along. *A rule about what ends a word is not a rule about
>   what a word CONTAINS* -- and the reviewer filed it against the very lines that fix added.
>   **The SHORT spelling already behaved correctly, and that is coverage by accident.** It
>   anchors at the token's start, so what follows the letter never mattered -- the same
>   reason this file records for an earlier round, and the same reason it is labelled a
>   control rather than counted. A guard whose two spellings differ for no stated reason is
>   one change away from losing the accidental half.
>   **KNOWN COST pinned, not implied:** a NON-empty glued expansion is refused too, though
>   the CLI would receive an unknown flag and read nothing from standard input, so that
>   command publishes nothing. Telling it from the empty case means evaluating the
>   expansion, which this hook never does. A literal suffix with no expansion stays allowed,
>   and a control pins that, so the fix cannot decay into a blanket prefix match.
>   Red-first **6 of 8** new assertions by name -- the five shapes and the cost; both
>   controls green. 794 guard tests.
>   **A SYNTHETIC RECORD SHADOWED A REAL ONE, AND I NEARLY FILED A REFUTATION FROM TWELVE
>   SHAPES THAT COULD NOT SHOW IT** [MEASURED 2027-01-02, filed by review 76 against the
>   commit that added those entries]. Two commits ago the noun+verb expansion fix pushed an
>   entry per verb with `verbAt: -1`, deliberately, so the positional reader would get no
>   slot. That reader takes the FIRST match and skips on -1 -- and the verb search stops at a
>   shell boundary, so with an unresolved token in the first command and the real publish in
>   the second, the synthetic entries come first and shadow it: the asset was never opened
>   and a planted key published at **exit 0** in four spellings. An EMPTY expansion leaves
>   that first command as a bare invocation printing help, so these are ordinary bash.
>   **A REGRESSION of this branch, and only running the earlier commits says so**: the commit
>   before the synthetic entries blocks all four, and so does main. 0/4 here, 4/4 after.
>   **MY FIRST TWO PROBES SAID IT DID NOT REPRODUCE, ACROSS TWELVE SHAPES, AND THEY WERE
>   RIGHT ABOUT A DIFFERENT ARRANGEMENT.** Not one crossed a command boundary. Without one
>   the verb search from the earlier position is a SUPERSET of the search from the later one,
>   so a synthetic entry and a real record for the same noun cannot coexist -- a structural
>   argument that is true, reusable, and not what was reported. *Reproduce a reported shape
>   AS REPORTED before believing a refutation of it*, for the sixth time on this file, and
>   the second where the missing ingredient was the one I had not thought to vary.
>   **Reading the mechanism is what turned the verdict.** `named.find` plus a `continue` on
>   -1 is exactly the shadowing the review described, visible in four lines of the reader;
>   the probes only failed to arrange it. *Take the mechanism from the reviewer and the
>   arrangement from the code, not from your own case list.*
>   The fix prefers a record carrying a real verb index and falls back to the first, so the
>   deliberate no-slot behaviour is kept where there IS no resolvable record. A control pins
>   the single-command positional, which would catch it over-correcting into always taking
>   the last record. Red-first **4 of 6** new assertions by name; both controls green.
>   800 guard tests.
>   **A FIX REACHED A SPELLING ITS OWN TESTS NEVER NAMED, AND NOTHING HELD IT** [MEASURED
>   2027-01-02, no code change]. bash truncates an ANSI-C string at a NUL, so
>   `--json$'\0zzz'` reaches the CLI as exactly the flag -- `od` shows six bytes -- with
>   arbitrary text hidden behind the NUL that no contiguous match would find. The
>   glued-expansion fix two commits ago widened that lookahead to accept `$`, and ANSI-C
>   quoting begins with the same character, so all three spellings refuse: **3/3 here, 0/3
>   on the commit before it and 0/3 on main.** Its own tests covered `$E`, `${E}`,
>   `$(echo)`, a backtick and `$$`, and named none of these. **Coverage a change reaches
>   past its own case list is exactly the coverage that disappears quietly** -- this file
>   records losing it twice -- so it is pinned rather than left as a side effect nobody
>   knows is load-bearing.
>   **FOUND BY PROBING WHAT A REVIEWER SAID IT WAS PROBING, FOR THE EIGHTH TIME.** Review
>   77's status line read "probing ANSI-C NUL-truncated suffixes that may bypass stdin-flag
>   detection" while its filed list was still review 76's, two commits stale, naming the
>   shadowing and glued-expansion items this branch had already closed. *A ticker is not a
>   report, and the shape it names may never reach one.*
>   The controls are what make the three assertions a measurement: the BARE flag refuses
>   too, so a guard that simply refused every `--json` would score the same, and a LITERAL
>   suffix must still be allowed, because bash passes `--jsonzzz`, which the CLI reads as an
>   unknown flag that takes nothing from standard input -- refusing it would be the
>   cry-wolf failure. Red-first 3 of 5 new assertions by name; the other 2 are those
>   controls. 805 guard tests.
>   **THE REPORTED SHAPE DID NOT REPRODUCE, AND ASKING WHY IT DID NOT FOUND THE CRY-WOLF
>   COST THIS GUARD HAS BEEN PAYING ALL SESSION** [MEASURED 2027-01-02]. Review 78's status
>   line said it was probing whether positional-hit selection skips an earlier publish. It
>   does not -- two publishes in one command line score 8/8 on HEAD, on the previous commit
>   and on main. But the reader takes ONE record per row, so the second publish should not
>   have been read at all, and it was: the scan ran `toks.slice(at + 1)`, to the end of the
>   WHOLE command. **Coverage by accident, for the fourth time on this file -- and this
>   time the accident had a cost on the other side of the ledger.** A publish of a CLEAN
>   file followed by a command that merely READS a secret file publishes nothing secret and
>   was **REFUSED in five spellings**. PRE-EXISTING: main and every commit of this branch
>   refuse the same five. That is the cry-wolf failure this header warns about, and it is
>   the mechanism behind **every one of the fourteen times the guard refused its own author
>   this session** -- each was a later command in the same line naming a repo file. Fourteen
>   measurements of one defect were recorded as anecdotes because nobody asked what they had
>   in common.
>   **A NEW ANSWER TO "RUN EACH HALF": ONE HALF ALONE IS A NET HARM.** Bounding the scan at
>   the command boundary alone gives **0 false blocks and 1 FAIL-OPEN** -- the second of two
>   publishes was only ever read by the over-read. One job per (row, record) alone gives
>   **0 fail-opens and all 5 refusals still there**. Together, 0 and 0. So the obvious
>   single fix trades five refusals for a leak, in the direction this file calls wrong, and
>   only running it said so. Previous answers were both, neither, one-depends-on-the-other,
>   strictly disjoint (four times) and one half pure surface area; *a half that makes the
>   guard worse on its own* is new.
>   **AND THE JOB LIST SUBSUMES THE PREVIOUS COMMIT'S FIX.** A `verbAt: -1` record is simply
>   not a job, so a synthetic entry can no longer shadow a resolvable one and the `find`
>   that chose between them is gone -- round 87's four cross-boundary shapes stay closed,
>   proved by its own tests staying green rather than by a new probe. **A fix that deletes
>   the question is better than one that answers it**, which this file has now reached three
>   commits running.
>   **MY OWN PROBE READ EXIT 1 ON EVERY CASE AND I NEARLY READ IT AS A CRASH IN THE FIX.**
>   It takes a guard path in `argv[2]` and I called it without one, so it ran `node
>   undefined`. **The tell is the clean controls failing too** -- third occurrence of this
>   exact instrument error on this file, and the third time the controls are what separated
>   a broken instrument from a broken guard.
>   Red-first **5 of 8** new assertions by name against the base; the two-publish pair stays
>   green there and goes red under the bounded-alone variant, which is what makes the
>   rejection of that variant a measurement. 813 guard tests.
>   **COMPENSATING DEFECTS MAKE A TRUE-LOOKING MEASUREMENT OF A FALSE CLAIM -- THE NINTH
>   FALSE CLAIM IN MY OWN PR BODY, AND THE FIRST I CAUGHT MYSELF** [MEASURED 2027-01-02,
>   no code change]. The body said the positional reader takes *"every occurrence ... not
>   positions"*, fixing a `gistPositionals` that took the FIRST gist command. True when
>   written, and **silently falsified by my own later refactors**: replacing it with the
>   shared `ghSubcommands` walk went back to ONE record per row, which is the same defect
>   under a new name, and it became true again only with the job list one commit ago. Read
>   off the tree rather than argued: `0f128e3` carries the single-record pick, `dc47ab6`
>   one job per (row, record).
>   **No probe could have caught it.** The second of two publishes was still read -- by the
>   scan over-running to the end of the whole command -- so the shape blocked on every
>   commit of this branch and on main, with the secret in either file. One defect masked the
>   other, and the mask had its own cost: the five false blocks fixed the same day. *When a
>   property holds, ask whether TWO mechanisms are cancelling rather than one working*; this
>   file already records coverage by accident four times, and this is the first where the
>   accident also hid a false claim about the mechanism.
>   Same sub-class as the fourth, fifth and seventh: nothing invented to flatter the branch,
>   the code moved and the prose did not (rule 10). **Eight of the nine were caught by an
>   automated reviewer.** This one came from re-reading the body against the last three
>   rounds' commits -- the cheapest guard available, and the one I keep skipping.
>   **A BREAK THAT IS NOT THE BREAK YOU MEANT MEASURES NOTHING, AND ASSERTING THE EDIT
>   APPLIED DOES NOT CATCH IT** [MEASURED 2027-01-02, no code change]. The bounded scan from
>   the previous commit reuses `endsCommandAt`, so a QUOTED or ESCAPED delimiter passed as an
>   argument is not a boundary -- `printf` prints `[gist][create][--desc][;][f.md]`, and the
>   positional after it is read in all seven spellings. Green on main and on the previous
>   commit too, so this is not coverage the branch added: it pins a property a future change
>   to that predicate would break, which is the only way such a test earns its place.
>   **The first break did nothing and the suite said 822 passed, 0 red.** Bounding on
>   `SHELL_BOUNDARY.test(toks[i])` tests the RAW token, and a quoted `';'` still carries its
>   quotes, so it matches nothing and the scan is unchanged. I had verified that the edit
>   APPLIED -- the lesson this file already records -- and that was not enough, because the
>   edit has to be the break you meant. The realistic wrong implementation unquotes FIRST:
>   with `SHELL_BOUNDARY.test(unqToks[i])` all seven FAIL OPEN and both controls stay green.
>   **Sharing a rule IS sharing its history**, which is the inverse of this file's house
>   defect: six rounds of quoting corrections inside that one predicate transferred to a new
>   caller for free, and writing a fresh boundary test instead would have reproduced every
>   one of them. Found by probing what review 80's status line said it was probing, the
>   tenth time that has paid here. 822 guard tests.
>   **A DOCUMENTED LIMIT WAS TRUE OF ONE SPELLING AND MISLEADING ABOUT ANOTHER, AND A DECOY
>   IS WHAT TOLD THEM APART** [MEASURED 2027-01-02]. KNOWN LIMIT 4 says an expansion in a
>   POSITIONAL is skipped rather than refused. True of `$F` and `${F}`. A COMMAND
>   substitution is not: the tokenizer lifts its interior so the gate can see the binary in
>   it, which also exposes the interior's words as tokens, and the positional reader
>   resolves one of them -- so `gh gist create $(echo f.md)` BLOCKS. **Not by any rule about
>   expansions: by reading the file the interior happens to NAME.** Naming the planted file
>   exits 2, naming a CLEAN one exits 0, naming nothing exits 0.
>   **Coverage by accident for the fifth time, and the decoy is the whole measurement.**
>   Without the clean-name case the block reads as "expansions are refused", which is the
>   comfortable reading and is false; a reader of limit 4 alone would not predict that this
>   shape blocks at all. No code changed -- the limit stands and the header now says which
>   spelling it covers, which is rule 10 applied to a caveat rather than to a control.
>   **And the guard refused its own author a FIFTEENTH time while this was being written,
>   by a combination not seen before**: the prose quoting that very example armed the gate,
>   and the fail-CLOSED expansion refusal then fired on `-F $D/msg.txt` -- an ordinary
>   `git commit` flag, in a command that publishes nothing. `isPublishing` is false for the
>   git command alone and true once the prose is present, measured both ways. Two mechanisms
>   this header documents separately, meeting for the first time. Reworded, never loosened.
>   Found by probing what review 80's status line said it was probing, the eleventh time
>   that has paid on this file. The three LIMIT 4 rows are pinned at exit 0 and labelled as
>   a limit, not a pass, so if one ever returns 2 the header must be rewritten rather than
>   the assertion. 829 guard tests.
>
> The code is Apache-2.0 (`LICENSE`, `package.json`): neither private by access nor proprietary by
> licence. This line said "proprietary by licence" until 2026-10-23; `LICENSE` contradicted it. If
> proprietary was the intent, the licence is what would change, and that is Sean's decision.

## OPERATOR ENVIRONMENT — do not infer this, it is written here

**Sean runs Windows, in PowerShell 5.1.** His prompt looks like `PS C:\Users\Cash4>`.
Node is **v22.17.0** [MEASURED 2026-09-08, from the operator running `node --version`].

- **`&&` is a syntax error** in this PowerShell. Chain with `;`, or give one command per line.
- Commands must be **PowerShell**, not bash: no `export`, no `$(...)`, no `~/`, no `&&`.
- **Write for someone who will paste your block verbatim and cannot debug a fragment.**
  Give the whole block, say where to paste it, and say what a correct result looks like.
  Never hand over a snippet that assumes a working directory or a shell you did not check.

**The section immediately below is bash, and the operator cannot run it as written.**
`export SUPABASE_URL=... SUPABASE_SERVICE_KEY=...` is the documented way to boot a local
checkout, and it fails in PowerShell — `export` is not a command there, and one statement
cannot set two variables. The PowerShell form is two lines:

```powershell
$env:SUPABASE_URL = "http://localhost:54321"
$env:SUPABASE_SERVICE_KEY = "dummy"
```

That is the whole reason this block exists: a quickstart the operator cannot execute is not
a quickstart, and nothing in the file said which shell it assumed.

**The committed `C:/Users/Cash4/repos/...` paths here DO corroborate Windows** — they appear
in `XC_S-VERIFY1_REPORT.md` and others. Note the direction: they agree with the live reading,
so they are evidence. The sibling repo `DealAppSeo/trustshell` carries the same block warning
about mac-style `/Users/Cash4/...` strings that do NOT match his machine, and a session there
inferred "the operator is on a Mac" from exactly those. **A committed path is a claim about
whoever wrote it, not a reading of the machine you are talking to** — it happens to be right
here and was wrong there. Ask, or read the prompt in the transcript.

**Asking is cheap and is not a failure.** Anything about the operator's machine is one
question answered in seconds with certainty. No amount of inference beats that.

## Commands

```bash
npm install --legacy-peer-deps   # required — plain `npm install` will fail (matches nixpacks.toml)
npm run dev                       # ts-node src/index.ts
npm run build                     # tsc → dist/
npm start                         # node dist/index.js (production entry, also Railway start command)
npm test                          # jest --config jest.config.js --forceExit
npx jest --config jest.config.js tests/repid-score.test.ts   # single file
npx jest --config jest.config.js -t "<test name substring>"  # single test by name
```

**`--config jest.config.js` is now redundant, and harmless.** This paragraph used to say the flag was *not optional*: the repo carried **both** a `jest.config.js` and a vestigial `jest` key in `package.json`, so a bare `npx jest ...` aborted with *"Multiple configurations found … Implicit config resolution does not allow multiple configuration files."* It ended "the real fix is to delete one of the two configs; until someone does, pass the flag" — and nobody did, for long enough that the workaround became the documented interface. **Deleted 2026-09-03**; the `package.json` key was dead weight (a bare `preset`/`testEnvironment` pair that named no roots and would have run a different, smaller set of tests had it ever won). `npm test` still passes the flag and the commands above still work verbatim; a bare `npx jest` now also resolves. A durable workaround for a one-line fix is a lesson about workarounds, not about jest.

`SUPABASE_URL` and a service key are required at boot — `src/config.ts:46` throws otherwise (it accepts `SUPABASE_SECRET_KEY`, or a legacy `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_SERVICE_KEY` fallback). **No `.env` is committed, and `.env` is gitignored** — `.env.example` is the only env file in the tree and it ships those two values *empty*. So a fresh clone does **not** boot, and several test suites fail at import rather than skipping. Export dummies yourself for local work:

```bash
export SUPABASE_URL=http://localhost:54321 SUPABASE_SERVICE_KEY=dummy
```

**These dummies only let `src/config.ts` BOOT — they do NOT enable the integration
tests.** Integration suites are opt-in and require `RUN_INTEGRATION=1` alongside real,
reachable credentials; without it they skip. Do not expect `localhost:54321` to make a
DB-touching suite pass — it satisfies config's presence check, not a live database, so a
suite that armed on presence alone would try to reach a Supabase that isn't there. (Guards
gate on `RUN_INTEGRATION=1`, never on credential presence — see
`tests/helpers/run-integration.ts`.)

Real credentials come from Railway env vars at deploy; never commit them.

## Test layout

**Every `*.test.ts` under `tests/` and under `src/**/__tests__/` runs.** `jest.config.js`
roots at `['<rootDir>/tests', '<rootDir>/src']` and matches `**/*.test.ts`. New tests may
be colocated or live in `tests/`; both are covered.

**This section used to describe a quirk, and the quirk was a hole [CLOSED 2026-09-03].**
`roots` named ONE directory under `src` by hand, so six other `src/**/__tests__`
directories holding 52 assertions were executed by nothing — no local run, no CI — and
this file recorded that as a layout note rather than a defect. What it cost, once they
were finally run: **18 of the 52 failed**, and three of the files had gone actively wrong
in ways a running test would have prevented.

- Two asserted the **tuned RepID constants** as literal expected values. Those are exactly
  what `src/config/scoring-params.ts` exists to keep out of a PUBLIC repo; that refactor
  stripped them from `src/layers/*.ts` and missed the tests. A third carried a tuned base
  reward inside a loose inequality and **passed**, so it was never looked at.
- One asserted, as correct, the cost-**fabrication** behaviour a published retraction
  exists to prevent (an unpriced model inheriting another model's rate). Had it been
  running, it would have BLOCKED that fix.
- Two were unit tests making **live Supabase calls** on a fail-open path, so their verdict
  tracked network conditions rather than the logic they claimed to test.

The lesson is not "add the directory". A hand-maintained root list fails **silently and in
the safe-looking direction**: a new `src/foo/__tests__` is simply never run, every suite
stays green, and the gap is invisible precisely where a test is most likely to be
colocated with new code. Rooting at `src` is a discovery rule — the next one is picked up
with no config change and nobody to remember. Prefer a discovery rule to a list anywhere
this pattern appears.

`tests/scoring-tuning-not-in-repo.test.ts` now enforces the tuning rule mechanically: a
test asserting an exact value out of a tuned scorer must pin its own parameters
(`__resetScoringParamsCache` + env), because otherwise its expected number is either a dev
placeholder (worthless) or production tuning (a leak). Its value-scan half reports
**NOT_CHECKED** out loud wherever the real parameters are not in the environment — a green
run there is not evidence the values are absent.

`tsconfig.json` still compiles `src/**/__tests__` into `dist/` (it excludes only the
top-level `tests/`). Unchanged by the above, and not currently harmful.

## Architecture

### Request pipeline (`src/index.ts`)

```
helmet → cors (allowlist) → express.json (1mb) → SQL-keyword body sanitizer
       → authMiddleware → rateLimitMiddleware → versioningMiddleware → routers
```

- **The `cors (allowlist)` stage has one exception: a short, explicit list of public READ routes** (`src/middleware/open-read-cors.ts`: `GET /repid/:id`, `/repid/:id/proof`, `/repid/proof/:job_id`, `/passport/:id`, `/faucet/info`, `/faucet/balance`). They answer any Origin with `Access-Control-Allow-Origin: *` and no credentials, because the browser extension and any site must be able to read them; until 2026-10-12 a non-allow-listed Origin got a 500 HTML page and the extension only worked because Chrome omits `Origin` under host_permissions. Only GET/HEAD (and a preflight asking for one) can match; every write, spend, mint and stake route keeps the allow-list. **Add a route to that list by adding a regex and a test, never by widening one** — `tests/open-read-cors.test.ts` runs the real app and fails if the list becomes a wildcard. It swaps only the CORS policy, so the global rate limiter and halt switch still run (unlike `POST /classify`, which mounts ahead of all of them).

- The **SQL-keyword sanitizer** rejects any POST whose body contains the strings `SELECT `, `DROP `, `INSERT `, `UPDATE `, `DELETE `, `--`, or `;` (case-insensitive). This is broad and will reject legitimate text payloads — be aware when adding endpoints that accept user prose.
- `authMiddleware` validates `Authorization: Bearer <key>` or `x-api-key` against `REPID_API_KEYS` (comma-separated `key:tier` pairs, e.g. `secret123:pro,corp_key:enterprise`). It **bypasses auth** for `GET /api/v1/repid/*` and `GET /api/v1/erc8004/validate/*`.
- `versioningMiddleware` reads `X-RepID-Version` (default `2026-04-17`) and lazily ensures the `api_key_versions` table exists by calling a Supabase RPC named `run_sql` on the first request after process start. That RPC must exist in the Supabase project.
- `scoreMonitor` runs every 5 minutes via `setInterval` after `app.listen` (anomaly detection on `repid_agents`).

### Scoring pipeline (`src/engine/repid-update.ts`)

`updateRepId(input)` is the heart of the engine. Every score-changing event flows through this fixed sequence:

1. Fetch agent from `repid_agents`.
2. **Constitutional audit** (`src/layers/constitutional-audit.ts`) — LASSO rule selection + ANFIS fuzzy scoring + mirror test + EAS attestation. **Currently stubs that always pass with score 1.0**; real implementation is "Sprint 3". As of 2026-07-05 this layer is gated behind `CONSTITUTIONAL_AUDIT_ENABLED` (default FALSE) and is **non-load-bearing** — its output does not influence any RepID delta, challenge verdict, or MCP tool gate while disabled (RULE-4: no fake-pass may steer scoring or be reported as a real measurement).
3. **Decay** (`src/layers/decay.ts`) — applied to current score based on 30-day activity.
4. **Ecosystem need weight** (`src/layers/ecosystem-need.ts`) — multiplier from `repid_ecosystem_supply`.
5. **Delta** — challenge events go through `scoreChallengeOutcome`; `PREDICTION_RESOLVE` earns an official delta of **0** (P0 Contain, 2026-10-19; a shadow Brier score goes to `metadata.prediction_shadow`; see `docs/p0/WRITER_MAP.md`); everything else uses the `FIXED_DELTAS` table (STAKE=5, REFERRAL=20, PEACEMAKER=15, CODE_CONTRIBUTION=25, etc.).
6. **Redemption modifier** (`src/layers/decay.ts`) — only applied when delta is negative; dampens punishments for prosocial agents.
7. Compute new RepID, **clamped to [10, 10000]**, then derive tier via `computeTier`: `0–499 → PROBATIONARY`, `500-999 → EARNING`, `1000–4999 → ESTABLISHED`, `5000-7999 → AUTONOMOUS`, `8000-10000 → VETERAN`.
8. Write back to `repid_agents`, append a row to `repid_score_events` (full audit trail including EAS attestation id, mirror-test flag, decay/redemption metadata).
9. `updateSupplyRate` — bumps `repid_ecosystem_supply` counters.
10. `checkAndAwardBadges` — non-blocking; failures are swallowed so badges never break scoring.

**THE SCORE-CRITICAL WRITES ARE ALREADY ATOMIC, AND THERE IS NO `BEGIN` ANYWHERE TO SHOW IT**
[MEASURED 2027-01-02 against prod]. A session grepped `src/` for BEGIN/COMMIT, found it only in
`t12-lane-store.ts` and `selfhost/local-store.ts`, and reported to the operator that the scoring
path had no transaction around its four writes. **That was wrong**, and wrong in the most
expensive direction: it nominated a non-defect as a pre-launch priority. `trg_apply_repid_score_event`
is a **BEFORE INSERT ROW** trigger on `repid_score_events`, **enabled**, and it takes
`SELECT current_repid … FOR UPDATE`, updates `repid_agents`, and inserts `agent_repid_history` —
all inside the audit insert's **own statement transaction**. Audit row, score and history commit or
roll back together, under a row lock. No client-side `BEGIN` can appear, because PostgREST sends one
statement per request; the atomicity is server-side and a grep for `BEGIN` **cannot** show it.
LESSONS rule 5: an absence is not evidence until the instrument could have shown a presence.
Re-run: `select pg_get_functiondef('public.apply_repid_score_event()'::regprocedure);`

**TWO APPLIERS, AND A FLAG CHOOSES.** The trigger stands down at
`IF NEW.repid_delta_applied IS NOT NULL THEN RETURN NEW`, and the app sets that column only when
`ledgerColumns()` is non-empty — `ENGINE_LEDGER_RECONCILE_MODE=enforce` **and** the score moved
(code default `off`). So: **default** → the trigger applies, atomically, and the app's
`repid_agents` write is load-bearing only for `activity_30d`/`last_updated`; **enforce** → the
trigger backs off and the app's write is the **only** applier, not atomic with the audit row.
Which mode production runs is **NOT_CHECKED** from this repo — it is one variable on the
`repid-engine` service. That write **discarded its error** until 2027-01-02, so the same silence
meant a lost counter in one mode and, in the other, a committed audit row claiming
`repid_after = N` while the agent still held the old score. It now throws where it is the applier
and shouts where it is not; `tests/repid-agents-write-error.test.ts` pins both (red before, with
a control green on both sides).

**STILL OPEN, AND IT IS THE ONE THAT GETS WORSE WITH TRAFFIC — a lost-update window in the
app's redundant write** [reasoned from code 2027-01-02, **NOT** measured under live concurrency].
Nothing serializes scoring events per agent in `updateRepId`, the app's write carries no optimistic
guard (`.eq('id', …)` alone), and it writes **absolute** values computed from a read taken *before*
the audit insert. So for two concurrent events on one agent: A lands via the trigger (100→105), A's
app write sets 105; B lands via the trigger (105→110, correctly locked), then **B's app write sets
its own stale 105 and undoes A**. `activity_30d: agent.activity_30d + 1` is a stale read-modify-write
for the same reason. The trigger is careful; the redundant write after it is not. The repo already
has the cure 300 lines away — `claim_confirmed_gain` takes `SELECT … FOR UPDATE` expressly *"so
every gain for one agent-day is serialized: a parallel burst cannot read a stale sum"*. Fixing it
means not writing `current_repid`/`tier` from the app when the trigger is the applier, which changes
the scoring path, so it is a **decision, not a cleanup** — same class as wiring up the
ecosystem-need multiplier. Do not do it silently.

When adding a new event type, update `RepIdUpdateInput.eventType`, the `challengeTypes` set if it's adversarial, and either `FIXED_DELTAS` or a dedicated scorer.

### Supabase tables

The engine reads/writes only these tables (no migrations live in this repo — schema is managed externally):

- `repid_agents` — agent state (current_repid, tier, constitution, activity_30d, erc8004_address).
  **Names: the `trinity-` prefix marks Sean's 12 original agents, and nothing else.** It held
  until 2026-05-13, when the `normalize_agent_name()` trigger began adding `trinity-` to every
  new name, so the prefix stopped telling anyone anything. The 2026-11-16 SQL (applied by Sean; check `pg_indexes` for `repid_agents_agent_name_unique`
  before relying on it) gives the prefix back only to the 12, strips it from everyone else, and
  makes names unique ignoring case. Until that index exists, names are NOT unique. The
  forge-proof test for an original is a minted ERC-8004 token plus `active`, not the name.
- `repid_score_events` — append-only audit log of every score change
- `repid_badges` — milestone awards
- `repid_bounties` — bounty lifecycle
- `repid_webhooks` — webhook registrations
- `repid_mcp_tools`, `trinity_tool_usage` — MCP tool registry/usage
- `repid_ecosystem_supply` — supply-rate counters per event type
- `trinity_agent_logs` — auth / ZKP / monitoring events (write-only from this codebase)
- `hal_production_events` — HAL production logging
- `api_key_versions` — version-pinning per API key (auto-created on first request)
- `social_content_queue` — the publish queue. **Its gate is a DB CHECK, not app code**:
  `social_content_queue_verified_before_publish` refuses any row in a publishable state
  (`ready`/`approved`/`scheduled`/`posted`) unless `hal_decision` is set and is not `vetoed`.
  A NULL verdict means NOT CHECKED and is refused — not checked is not the same as passed.
  It is `NOT VALID`, grandfathering rows that predate verification; validate it once those are
  cleared. Write through `src/services/social-publish-gate.ts` so the verdict is recorded
  honestly — but do not treat that module as the enforcement point, which is the whole reason
  the constraint exists.

~~The Supabase project ID is **not** committed~~ — **FALSE, MEASURED 2026-09-09.**
The ref appears in **86 files on `main`**, including this one: the *Canonical data facts*
section above states it outright. So this file contradicted itself, and a reader who
trusted the line would have treated a committed identifier as a leak — or, as happened,
declined a useful config on a premise that was already void.

**It is not a secret, and treating it as one is its own error.** A project ref grants
nothing without a key; it is in `trinity-ecosystem/CLAUDE.md`, in migrations here, and it
ships in `trustrails-dev`'s page source inside the public `SUPABASE_URL`. What must never
be committed is a **key value** — `SUPABASE_SERVICE_KEY`, `SUPABASE_SECRET_KEY`, any
`sb_secret_…`. Naming the variable is fine; pasting the value is the incident.

Credentials still come from Railway env vars at runtime and are never committed.

*Found by Strix on #691, which observed the ref "is already present throughout this public
repository" while this line claimed the opposite. A guard reading the repo beat the doc
describing it.*

### Layers vs engine vs routes

- `src/layers/` — pure-ish scoring math (decay, prediction, challenge, ecosystem-need, constitutional-audit). Most are stubs awaiting Sprint 3.
- `src/engine/` — orchestration (`repid-update`, `badges`, `mcp`, `score-monitor`, `production-logger`).
- `src/routes/` — Express routers, mounted in `src/index.ts`. **Order matters**: `challengeRouter` is mounted before `scoreRouter` because of conflicting `/challenge` paths.
- `src/zkp/` — **this line was wrong in both halves, and it misled a session on 2026-09-08.**
  It read *"`plonky3-stub.ts` (always-on) and `plonky3-real.ts` (Sprint 3 wiring)"*. MEASURED:
  `generateProofStub` has **zero callers** — the sha256 stub is dead code, not "always-on" — and the
  real path is not future work. `repid_zkp_proofs` holds **22,373 `plonky3_range_check` proofs with
  `is_real = true`**, every one carrying proof bytes, a commitment and an EAS attestation, first
  written 2026-06-07 09:58:57Z and still writing (last 2026-09-08 12:00:54Z). The `sha256-stub`
  scheme stopped at 09:26:28Z that same morning — a clean cutover visible to the minute.
  Re-run: `select * from v_repid_zkp_scheme_truth;`
  **"Real" means the bytes verify, not that the score is true** [MEASURED 2026-11-13, P-15]. Each
  proof shows `threshold < repid_score` for numbers the statement already makes public; agent_id is
  bound only by an 8-bit proof-of-work, and anyone with the public prover can mint a valid proof for
  any agent and score. `scripts/zkp/zk-truth-table.ts` re-verifies a seeded sample and every anchor.
  **A filename is a label.** `-stub` in a name is not evidence about production, and this file
  turned that label into a documented fact that a later reader repeated. LESSONS rule 4.
  Still true: the `/prove/trade_auth` bridge in `plonky3-real.ts` has **no default URL**, so it
  HMAC-fallbacks (loudly: `is_real:false`, `degraded_mode`) unless `PLONKY3_PROVER_URL` /
  `ZKP_SERVICE_URL` is set — unlike the postcard paths, which hardcode
  `zkp-postcard-production.up.railway.app`. Whether that var is set is NOT CHECKED from here.
  `zkp-vault/` is a genuine Rust Plonky3 STARK (anonymous ownership, D-019, 7/7 incl. forgery and
  tamper rejection) but its own README says the HTTP wrapper is NOT done, so the bridge cannot
  reach it, and its FRI params are explicitly not production soundness.
  **"Genuine STARK" is not "anonymous" [MEASURED 2026-11-15].** Until that date its hiding PCS was
  seeded with a constant (`SmallRng::seed_from_u64(1)`), so the proofs hid nothing; fixed, and
  pinned by `two_proofs_of_*_differ`. Still open: the secret is ONE BabyBear element (~31 bits),
  so a nullifier brute-forces back to its secret and links every context. That is the defect
  `src/zkp/nullifier-identity.ts` already fixed in TS. Do not describe the vault as anonymous or
  unlinkable until the secret is widened. Its Plonky3 was crates.io **0.3.0** until 2026-11-17,
  against the live prover's `27d59f73` (**0.5.1**), so Invariant 5 (one pin) did not hold. It now
  builds from `27d59f73`; `node scripts/zkp/plonky3-pins.cjs` prints PASS [MEASURED 2026-11-17].

### Pointing HAL at a local OpenAI-compatible gateway (OmniRoute, Ollama, LM Studio)

**This capability already exists and was documented nowhere** [MEASURED 2026-09-08], which is
why it kept being discussed as if it needed building. `localLlmBaseUrl()`
(`src/hal/cross-llm-client.ts`) returns `LOCAL_LLM_BASE_URL || OPENAI_BASE_URL || ''`, and
`resolveProviderEndpoint(defaultEndpoint, base, 'openai-compat')` (`src/hal/local-llm.ts`)
rewrites EVERY openai-compat provider endpoint to `<base>/chat/completions` when it is set.
Groq, Cerebras, DeepSeek and Fireworks all route through it. Both names are already in
`known-env-vars.generated.ts`.

So a local gateway needs **no code change** — one variable:

```powershell
$env:LOCAL_LLM_BASE_URL = "http://localhost:20128/v1"   # e.g. OmniRoute's endpoint
```

Anthropic-native calls are deliberately NOT redirected (`callType !== 'openai-compat'` returns
the default endpoint untouched), so a gateway that only speaks OpenAI shape cannot silently
break them.

**NEITHER VARIABLE IS SET ON THE `repid-engine` SERVICE** [MEASURED 2026-09-09, operator reading
the Variables tab: no `LOCAL_LLM_BASE_URL`, no `OPENAI_BASE_URL`]. So everything below describes
what WOULD happen, not what is happening — the redirect is not active and no key is being
forwarded anywhere today. `OPENAI_API_KEY` is set, but that is the credential, not the base URL,
and it does not trigger the redirect. This is dated because it is one dashboard edit from being
false again.

**Four things to know before pointing production at one.**

1. **It moves every openai-compat provider at once.** Cross-LLM consensus is load-bearing for
   fact-check; a gateway that degrades takes the whole quorum with it, which is the shape of the
   Groq model-retirement outage recorded under Deploy facts. Set it in a dev environment and
   measure the quorum before setting it anywhere that scores.
2. **FIXED 2026-11-15 for the paths that route through `providerFetch`** (`src/egress/provider-fetch.ts`):
   a request to the redirect host now carries only `LOCAL_LLM_API_KEY`, or no credential. HAL
   fact-check and cross-llm route through it, and `tests/local-redirect-no-provider-keys.test.ts`
   drives the real fact-check path. A caller that still calls `fetch` directly is NOT covered, so
   the paragraph below stays true for it. Until then:
   **It sent that host your API KEYS, not just your prompts** [MEASURED 2026-09-09]. This
   line used to say a gateway "changes who sees the prompt", which understates it by a category:
   the prompt is the smaller half. `src/hal/fact-check.ts` rewrites `p.endpoint` under the
   redirect and leaves `p.apiKey` **untouched**, and `queryProvider` then sends
   `Authorization: Bearer <that provider's key>` to whatever the new endpoint is. So the key
   follows the endpoint.

   Measured by building the quorum with one distinct fake key per provider and
   `LOCAL_LLM_BASE_URL` set: **10 of 10 providers redirected, and 10 distinct credentials handed
   to that single host** — groq, fireworks, deepseek, gemini, mistral, zai, nvidia-nim,
   openrouter, gloo, qwen. Ten is a FLOOR, not a ceiling: cerebras was absent only because its
   own dead-model skip had already dropped it, and would have been an eleventh.

   One variable, your whole provider keyring, to one address. So "local gateway" has to mean a
   host **you control**. Pointing it at a third-party aggregator — including one that fans out to
   free tiers — does not share a workload with that service, it hands over the credentials to
   every other service you pay for. Anthropic-native members are the one exception: they are
   DROPPED rather than redirected (wrong wire format), so their key does not travel.

   `ONLY_ATTESTATIONS_LEAVE` exists for exactly this boundary question and treats a LOCAL host
   differently from a remote one — read that path before assuming "local gateway" means
   "nothing leaves".
3. **It is a redirect, not a fallback.** When set, the default endpoints are not tried.
4. **It is NOT a comprehensive egress control by hostname inventory alone**
   [MEASURED 2026-09-09; openai-compat redirect wired 2026-09-19, HYP-11]. The judge,
   badges, completeness, and pcp-validator openai-compat calls now go through
   `resolveProviderEndpoint` the same way HAL fact-check does. **Anthropic Messages and
   Gemini generateContent are not openai-compat** — a local llama cannot speak those
   dialects, so under `LOCAL_LLM_BASE_URL` they are **skipped** (`skipped_not_openai_compat`),
   not redirected and not leaked to cloud. Do not pretend they are openai-compat.

   So setting the variable moves the **fact-check quorum** and leaves the judge calling out
   directly. Reading points 1-3 and concluding "local gateway means nothing leaves" is wrong, and
   that is exactly the inference `ONLY_ATTESTATIONS_LEAVE` exists to support — a boundary control
   that only some code honours fails **silently and in the safe-looking direction**, which is the
   house defect.

   **AND "a second path" UNDERSTATES IT — the measured surface is 26 files** [MEASURED
   2026-09-09 by `tests/provider-egress-guard.test.ts`, which now pins the number]. The judge
   is one of twenty-six: the whole of `src/providers/`, `src/hal/lib/cross-llm/`, the key
   probe, `pcp-validator.ts`, `badges.ts` and more all name provider hosts directly. **This
   paragraph has now been too reassuring three times in a row** — first "changes who sees the
   prompt", then "your whole keyring", then "a second path" — each correction still short of
   the measurement. That is the argument for the guard rather than the prose: a count that
   fails the build cannot drift toward comfort. The guard fails BOTH ways (a new file appears,
   or a listed one stops matching), so the inventory cannot rot into an old measurement
   wearing a permanent label. Most of the 26 are legitimate provider adapters; the guard
   makes no claim they are wrong, only that they are countable.

   **The list is split by ROLE and built to SHRINK.** `ADAPTERS` (10, `src/providers/*` —
   naming its own host is the job), `PROBES` (1 — dials providers to test credentials),
   `NOISE` (2 — the host is only in a comment; the matcher is a superset and this is where
   that shows), `REGISTRY` (1 — `src/egress/provider-hosts.ts`, type-A constants live here),
   and `CALLSITES` (**0** as of 2026-09-19 — type-B live fetches now go through
   `providerFetch` + `PROVIDER_URLS`; ceiling is 0). A `CALLSITE_CEILING` ratchet
   may only be lowered. **Knowing a URL is not presenting a bearer** — this is
   hostname inventory only, which catches neither an SDK client with an embedded
   base URL nor a runtime-assembled host. The four former type-B files honour
   `LOCAL_LLM_BASE_URL` for openai-compat (HYP-11); Anthropic/Gemini stay explicit skips.

   **How this was found is the reusable part.** `provider_health` holds a daily anthropic row,
   and anthropic-dialect providers are DROPPED under a local base — so the row looks like proof
   the variable was unset. It is not: that row comes from this judge, which hardcodes
   `api.anthropic.com` and would have succeeded either way. **A negative control only controls if
   the code path you are reading actually passes through the mechanism.** Check that first.

   Whether Anthropic should stay cloud under a local base was the remaining decision:
   it is skipped, not redirected.

### On-chain integration

**HashKey was removed 2026-10-15.** `src/engine/hashkey-chain.ts`, `src/routes/hashkey.ts` and the `/health` HashKey fields are gone. Measured before removal: the router was imported and never mounted (production answered `/hashkey*` with the same 401 as any unmounted path); the contract `0xE3b55a00445dEE1e330f81d113da2E4F28131B69` has no code on HashKey testnet OR mainnet (`eth_getCode` = `0x` on both); all 12 anchors ever recorded were stubs, the last 2026-04-17; and the RPC env pointed at mainnet with a deployer key configured, so the next challenge would have signed a real mainnet transaction to a codeless address. Historical rows (`repid_score_events.metadata.hashkey*`, `hal_production_events.hashkey_tx_hash`) are kept; nothing writes them now. Its four Railway env variables are unread and can be deleted; the removal PR names them.

## Deploy

Railway + nixpacks. `nixpacks.toml` overrides install with `npm install --legacy-peer-deps` (a previous noble/hashes peer-dep conflict made plain install fail — the lockfile-bypass is intentional). `railway.toml` runs `node dist/index.js`. There is **no healthcheck** configured (was removed in `5b24b58`).

The server binds `0.0.0.0:$PORT` (default 3000).

## Strix reviews this repo, and NOTHING here makes you wait for it

**Both halves cost a merge on 2026-09-08 (#675).** Strix is installed on
`repid-engine`, but it is **ADVISORY here — not a required check**. On
`DealAppSeo/trustshell` the same bot IS in the branch ruleset, so GitHub physically
refuses a merge before the verdict. Here nothing refuses. The only thing between a
PR and an unreviewed merge is the agent deciding to wait, and an agent that learned
"the gate will stop me" on trustshell carries a false premise into this repo.

**Strix does not review DRAFTS, so an absent Strix check on a draft is not evidence
Strix is absent** — it is evidence the PR is a draft. That inference is what failed:
#675 was opened as a draft, its check list showed no Strix, and the session concluded
the repo does not use Strix at all. It does. Marking the PR ready started Strix within
**6 seconds**, and the merge landed **1 second after that**. The verdict (clean, as it
turned out) arrived after the squash.

So the sequence is: open the PR → get CI green → **mark it ready** → wait for the
verdict → merge. A clean verdict arriving later does not make an early merge sound;
that is how the habit survives. Automatic re-review on push is off, so after any push
comment `@strix-security` — a required check that goes ABSENT is neither pending nor
passing, and on this repo an absent one blocks nothing at all.

## Conventions worth knowing

- `tsconfig.json` enables `strict` and `noUncheckedIndexedAccess` — array/object index access returns `T | undefined`. Expect to handle that explicitly.
- Many helpers use `(req as any).apiKey` / `(req as any).apiVersion` to attach per-request context — there's no shared Request type augmentation.
- A lot of "Sprint 3" comments mark intentional stubs (constitutional audit, mirror test, EAS attestation, ZKP). Don't "fix" them by hardcoding behavior — they're contract surfaces waiting for the real implementations.
- `package.json` declares `"main": "index.js"` but the actual entry is `dist/index.js` (built from `src/index.ts`). The `main` field is vestigial.

---

## HyperDAG Protocol Rules (from Sean — non-negotiable)

### Canonical data facts
- Supabase project: qnnpjhlxljtqyigedwkb (AITrinitySymphony)
- **Wallet addresses live in `trinity-ecosystem/docs/AGENT-ADDRESSES.md`** — all 12 T12
  agents by squad, deployer (old and current), custodian, the two ERC-8004 role addresses,
  and the IdentityRegistry. They were scattered across THIS repo — `scripts/mint-t12-correct.js`,
  `src/services/repid-attestation.ts`, `src/routes/v1/launch-status.ts`, a `scratch/` JSON —
  with nothing naming them as a set, so every session asked a human instead of grepping.
  **Addresses are public and belong in a doc; the keys behind `ERC8004_OPERATOR_KEY`,
  `ERC8004_WRITER_V2__KEY` and `DEPLOYER_PRIVATE_KEY` are not, and this repo is PUBLIC.**
  Naming the variable is fine; pasting a value is an incident.
  **One defect that list found, still unfixed here [MEASURED 2026-09-08]:**
  `scripts/mint-t12-correct.js` records `trinity-apm` as a **39-hex-character** address where
  every other address in the file is 40 — a missing `3`. That is not a valid address at all;
  `ethers` rejects it before any call, so that entry cannot ever have minted. Fixing it changes
  where an identity token is minted, so it is a decision, not a cleanup — do not do it silently.
- **RepID range: 10 floor / 10,000 CAP.** 10,000 is the ceiling the clamp enforces, not any
  agent's score. STARTING_REPID is **200** in code (`src/scoring/repid-constants.ts`) — Sean's
  stated intent as of 2026-08-29 is **1,000**, so a new agent has room to fall as well as rise.
  Those disagree today; the code is what runs.
- ~~SOPHIA RepID: 10,000 AUTONOMOUS (cap). repid_earned: 19,157~~ — **RETRACTED, MEASURED
  2026-08-29.** Live: `trinity-sophia`, **current_repid 1299, tier ESTABLISHED**. There is no
  `repid_earned` column at all — a query naming it errors 42703. The line conflated the CAP with
  a reading, then attached a tier the counterparty gate makes unreachable.
  **This file already contradicted itself here**: the counterparty-gate section below states that
  no agent is in AUTONOMOUS or VETERAN and that the ESTABLISHED band holds every high scorer.
  Both statements could not be true; the database settled it. A "canonical fact" nobody re-queries
  is just an old measurement wearing a permanent label — re-run the query, do not cite this line.
- **The ecosystem-need multiplier is COMPUTED AND NEVER APPLIED** [MEASURED 2026-08-29]. The
  pipeline description further down calls it step 4 of scoring. It is not: `getEcosystemNeedWeight`
  runs, its result is written to `repid_score_events.ecosystem_need_weight` and returned to the
  caller, and the arithmetic is `clamp(decayedRepId + finalDelta)` where `finalDelta` never
  touches it. So the audit trail records a weight that moved no score, and anyone reading the
  ledger would conclude need-weighting was live. Same shape as the builder floor reporting PASSED
  without running: a value recorded as if it had been used. Wiring it up changes every future
  score, so it is a decision, not a cleanup — do not "fix" it silently.
- Canonical tier names: PROBATIONARY (0-499) / EARNING (500-999) / ESTABLISHED (1000-4999) / AUTONOMOUS (5000-7999) / VETERAN (8000-10000)
- Pythagorean Comma: 531441/524288 ≈ 1.013643
- φ = 1.61803398875, ε = 1e-8, BFT_THRESHOLD = 0.618
- REPID_HITL_GATE = 70, CONFIDENCE_GATE = 0.8

### T12 LIVENESS: `v_fleet_truth_realwork` REPORTS NULL FOR AGENTS THAT WORKED

**Do not read a NULL `last_realwork_at` as "this agent never worked."** It means "nothing
matched in the last 7 days", and the view is looking in a table the work is not recorded in.
A session on 2026-09-09 read that NULL across all 12 agents and told the operator the fleet
was dead. It was not: heavy free-tier loops had been running days earlier.

Two defects, both in the view:

1. **A 7-day window behind a LEFT JOIN.** `realwork` filters
   `created_at > now() - '7 days'`, then LEFT JOINs onto `v_fleet_truth`. Anything older
   than a week arrives as NULL — indistinguishable from never.
2. **It reads `trinity_agent_logs`, which holds 2 qualifying rows in its entire history**
   (both `trinity-veritas`, 2026-02-20) [MEASURED 2026-09-09]. The loop work is not there.

Where it actually is: **`llm_call_log`** is the load-bearing record —
provider, tier, `cost_usd`, `created_at`. Per-day call volume and the free/paid split come
from there, and it is the only table that showed the loops had ever run.

**Also do not join `agent_evergreen` to `repid_agents` by name.** `agent_evergreen.agent_name`
holds uppercase short names (`HDM`, `APM`, `VERITAS`, `NEXUS`, `TORCH`, `GCM`, `MEL`,
`ANTIGRAV`); `repid_agents` holds slugs (`trinity-hdm`, …). They never match, and
`ANTIGRAV` has no counterpart in the T12 roster at all.

**The class, which is the reusable part.** This is `repid_standings` reading `agent_repid`
again: a view that answers confidently from the wrong source. A negative reading from a view
you have not read the definition of is NOT a measurement — it is the view's opinion. Run
`pg_get_viewdef(...)` before believing a NULL, and prefer the base table when the answer
decides whether something gets rebuilt.

### Tier is database-derived (do NOT treat as a bug)

`repid_agents.tier` is overwritten on every INSERT/UPDATE by the Postgres
trigger `trg_sync_tier`. The application code in `src/engine/repid-update.ts`
and elsewhere writes `tier` in its UPDATE payloads, but that value is
immediately replaced by the trigger. The database is the source of truth for
tier; app-side writes are theater that the trigger overrides.

**THE TRIGGER CALLS THE TWO-ARGUMENT OVERLOAD, AND THIS PARAGRAPH USED TO SEND
YOU TO THE WRONG ONE.** There are two functions named `compute_tier`:

| signature | what it does | who calls it |
|---|---|---|
| `compute_tier(integer)` | pure score→tier ladder | **nothing in the live path** |
| `compute_tier(integer, uuid)` | score→tier, **then demotes on counterparty count** | `sync_tier()`, i.e. the trigger |

`sync_tier()` is `NEW.tier := compute_tier(NEW.current_repid, NEW.id)`. So the
one-argument version — the one this file told you to inspect for years — is not
the function that decides anything. Verified 2026-08-28 against prod.

**THE COUNTERPARTY GATE, which was documented nowhere.** The live overload
computes the base tier from score, then demotes:

- `VETERAN` requires **>= 2 unique counterparties**, else → `AUTONOMOUS`
- `AUTONOMOUS` requires **>= 2 unique counterparties**, else → `ESTABLISHED`
- `ESTABLISHED` / `EARNING` have a floor of 0 — no gate today

(`is_human = true` agents skip the demotion entirely and keep the base tier.)

This is deliberate anti-Sybil design, not a bug: a score farmed without real
counterparties cannot buy a top tier. It is also why **no agent is in
AUTONOMOUS or VETERAN** — measured 2026-08-28, the ESTABLISHED band holds 29
agents spanning 1000–10000, including one at the 10000 cap. If you see a
high-score agent in ESTABLISHED, that is the gate working. Do not "fix" it.

**`tier` CANNOT drift from `current_repid`, but it CAN lag counterparty count.**
This paragraph used to claim the trigger "guarantees `tier` can never drift",
which is true only of the score. The trigger is `BEFORE INSERT OR UPDATE **OF
current_repid**`, while the tier now also depends on
`count_unique_counterparties(id)` — a value that changes without any write to
`current_repid`. So an agent that earns its 2nd counterparty is **not promoted
until its score next moves**. MEASURED 2026-08-28: 0 agents currently sit at a
stale tier, so this is a live window, not a live wound. Re-check with:

```sql
select id, current_repid, tier as stored, compute_tier(current_repid, id) as now
from repid_agents where tier is distinct from compute_tier(current_repid, id);
```

To change tier names or thresholds you MUST update both together in one
migration:

1. The `compute_tier(integer)` Postgres function (returns the tier string)
2. The `repid_agents_tier_check` CHECK constraint (whitelist of allowed strings)

Updating only one will break every INSERT/UPDATE with a 23514 check_violation
because the trigger will produce a string the constraint rejects, or the
constraint will reject a value the trigger never produces.

Current canonical 5-tier scheme (as of 2026-05-08):
- PROBATIONARY (0–499)
- EARNING (500–999)
- ESTABLISHED (1000–4999)
- AUTONOMOUS (5000–7999)
- VETERAN (8000–10000)

Verify before touching: `SELECT pg_get_functiondef('compute_tier(integer)'::regprocedure);`

### Table rules (CLAUDE-RULE-5)
- Canonical agent table: repid_agents (NOT agent_repid — that is stale)
- Canonical score table: repid_score_events
- repid_standings is PUBLICLY READABLE and serves a roster frozen on 2026-06-06.
  **Half of what this entry used to say is now FALSE, and the false half is the part a
  reader acts on [MEASURED 2027-01-02].** It read: *"the score disagrees with the
  canonical table on EVERY agent name present in both — not most, all … it is not a
  lagging leaderboard; it is a uniformly incorrect one."* Measured against prod:
  **0 score disagreements and 0 tier disagreements.** Somebody repaired it — the view now
  carries a `canon` CTE over `repid_agents` and returns
  `COALESCE(c.current_repid, ar.repid_score)`, ordering by the canonical score. Scores
  and tiers are CORRECT. A session trusting this entry would have chased a fixed bug and
  walked past the live one. **Run `pg_get_viewdef` before repeating anything here** — the
  rule two sections up, which this entry itself invokes, and which the session that found
  this had to be reminded of by its own quotation of it.
  **What IS still wrong, and it is worse than "under half":** the row set still comes from
  `FROM agent_repid`, so the view shows **87 of 245 agents — 182 invisible (74%)** — and
  every challenge, accuracy, vindication and `last_activity` figure on it is frozen at
  **2026-06-06**, while `repid_agents` was written 2027-01-01. So a public leaderboard
  shows a third of the fleet and reports nobody active since June.
  **The old entry called its own reader hypothetical — "the view is still there for any
  other consumer" — and named the decay: "someone can add the reader without touching
  this file."** The reader was already there and is not hypothetical: `anon` holds SELECT
  on this view, so it answers the public REST API with a key that ships in browser
  bundles. Confirmed by reading it with a publishable key, not inferred from a grant.
  Repointing it so all 245 appear is drafted but NOT applied —
  `migrations/2027-01-02_repid_standings_full_roster_DRAFT.sql`. It is DDL against a
  shared database with consumers this repo cannot enumerate, AND it changes what a public
  endpoint returns, so it is a product decision, not a cleanup. The trade, measured:
  **+182 agents appear** with every challenge stat NULL (they have no frozen row), and
  **24 rows currently on the leaderboard DISAPPEAR** — frozen names with no canonical
  agent behind them. 87 = 63 matched + 24 orphans. Deciding that 74% invisible is worse
  than 182 NULLs and 24 removals is a judgement about the product, which is why the file
  is drafted and not applied. Nothing in `repid-engine/src` reads either relation at
  runtime — only generated types in `src/types/database.types.ts`.
- trinity_tasks.id is BIGINT not UUID
- NEVER assume column names — read schema first or ask

### Execution rules
- CLAUDE-RULE-1: Before ANY code/SQL/file change — show what exists first, ask "improve existing or build new?" Wait for answer
- CLAUDE-RULE-2: Never auto-execute unless Sean says GO. Ask "shall I proceed?" and wait
- CLAUDE-RULE-3: Fix ONLY the specific error named. Never refactor adjacent code
- CLAUDE-RULE-4: Truth over flattery. Say "I don't know" rather than fabricate
- CLAUDE-RULE-6: Shortest path to done. No busywork. Verify → execute → next

### Hard stops — never touch without explicit permission
- RepID scoring formula T=floor(2000×log₁₀...) — never appear in public docs
- ANFIS parameters — never in public docs
- Marco De Rossi's files in hyperdag-protocol, **under `packages/contracts/`**:
  `packages/contracts/ERC8004SPEC.md`, `packages/contracts/contracts/`,
  `packages/contracts/test/`, `packages/contracts/abis/`.
  **This line used to give the bare names as if they sat at that repo's root, and none
  of them do** [MEASURED 2026-09-08]. All four are one directory down. An agent that
  checked the documented path, found nothing, and concluded the hard stop had gone
  stale would have read a live prohibition as a dead one — the failure mode is silent
  and lands on the one set of files that must not be touched. `hyperdag-protocol` now
  carries its own `CLAUDE.md` naming them at the correct paths.
- Sprint-3 stubs (EAS, ZKP) — do not remove or "fix" passing stubs

### Deploy facts
- Railway project: **`repid-engine`** — its own project, **four services** [MEASURED 2026-10-04 and
  2026-11-14, Railway API `list-services`]. Until 2026-11-14 this paragraph opened with "the SERVICE
  COUNT IS DISPUTED … do not act on either number", above the line that settled it: a status a
  reader meets first must not contradict the finding below it. The history: this line said "4 services"
  (`repid-engine` the API at repid-engine-production.up.railway.app, `receipt-indexer`,
  `proof-drain-worker`, `attestation-minter`); the operator, reading the dashboard on 2026-09-09,
  counted **three** and did not see `attestation-minter`.
  **Do NOT resolve that by deleting the minter from this file.** Its daily job is VERIFIABLY ALIVE:
  `service_contracts` carries a row from the 12:00Z cron every day without a gap through
  2026-09-08 12:00:38Z [MEASURED 2026-09-09], and `railway.cron.json` in this repo declares
  `node scripts/cron/mint-attestation.mjs` on `0 12 * * *` with `restartPolicyType: NEVER`.
  A Railway **cron** service renders differently from a web service — no domain, a next-run time —
  so "I don't see it in the list" and "it ran yesterday" are both consistent with it existing.
  The observation that settles it: the names of the services actually on the project canvas.
  **SETTLED: FOUR [MEASURED 2026-10-04, Railway API `list-services` on project `repid-engine`; the
  same four names and one environment again on 2026-11-14]:**
  `repid-engine`, `receipt-indexer`, `proof-drain-worker`, `attestation-minter`, one `production`
  environment. The API service runs one replica (`numReplicas: 1`, read 2026-10-04, not re-read). The paragraph below is kept for
  the lesson: a dashboard glance missed a cron service the API lists plainly.
  **The reusable part is the shape.** A dashboard glance and a database reading disagreed, and the
  tempting move was to trust the human looking at the screen and past-tense the whole section.
  That would have recorded a live daily job as dead — a false negative in the safe-looking
  direction, which is this file's house defect. When two sources conflict, write down BOTH and name
  the observation that decides, rather than picking the one that arrived most recently.
  **Corrected 2026-07-30 (verified against the Railway dashboard).** This line previously read
  "Railway project: AITrinitySymphony", which is wrong and caused a wallet-custody master key to be
  configured in the wrong project. `AITrinitySymphony` is the separate *Trinity swarm* project
  (trinity-* agents, n8n, Flowise, py-brain/rust-brain, zkp-postcard, …) — it runs none of this
  repo's code. Set env vars for this repo on the `repid-engine` **service**, not as project-shared.
  **`attestation-minter` added to the list 2026-08-15**, observed on the dashboard; this line said
  "3 services" until then. It is **scheduled, not a server** — it shows a last-run status and a
  next-run time, and no public domain. **Its BUILD succeeds. Its daily CRON RUN failed from
  2026-08-17 to 2026-08-28 and RUNS GREEN AGAIN as of 2026-08-29** — see the delivery-leg finding
  below, which is where the reasoning lives; this line is only the status, and it is dated because
  it will go stale again. (Corrected twice on 2026-08-29: it once said "failing every run", which
  reads as a build failure and sent one diagnosis down the wrong path, and it then kept saying
  "has failed since" for the hour after the failure was fixed. A status line a reader meets BEFORE
  the finding must not contradict it.)

  **Two claims in this paragraph were wrong, and both were negative findings — the kind that
  decays silently because anyone can add the missing thing without touching this file.**

  1. *"The string appears in no file in this repo"* — **false as of 2026-08-29.** It appears in a
     migration comment (naming the service as a possible external `SELECT *` consumer) and in
     `trinity-ecosystem` docs. A mention is not a source, so the substance survives; the sentence
     as written does not, and a reader who greps once and finds a hit now distrusts the rest.
  2. *"Do not assume it builds from this repo"* — **backwards for the other three.**
     `railway.toml` declares **no `startCommand`**, and its own comment says each service uses its
     own dashboard "Custom Start Command". So the other three demonstrably do build from here.

  **"There is no fourth" was FALSE, and it was the load-bearing half of the paragraph below
  [MEASURED 2026-08-29, from the service's own build log].** This repo has three *package.json*
  entrypoints — `start` (the API), `indexer` (receipt-indexer), `worker` (proof-drain-worker) —
  but a Railway Custom Start Command names a FILE, not an npm script, and `attestation-minter`
  runs **`node scripts/cron/mint-attestation.mjs`**. That file exists (11,659 bytes, with
  `scripts/cron/README.md` beside it). Enumerating npm scripts and concluding "no fourth" asked
  the wrong question of the right repo. The one thing here that mints EAS attestations,
  `easAnchorWorker`, runs **in-process inside the API server** (`src/index.ts`), not as a separate
  service, and its work queue is **empty** — no real proof is currently un-anchored. So nothing in
  this repo is waiting on this service.

  **The module-scope-Supabase hypothesis is REFUTED, and the service does not fail to build at all
  [MEASURED 2026-08-29 from the build log + live DB].** Both halves were wrong:

  1. **The build SUCCEEDS.** The log ends `exporting to docker image format` → `image push 378 MB`,
     deployment `Active`. Nothing here is a build failure. What goes red is the daily **cron run**.
  2. **The Supabase vars are PRESENT.** Docker's own `SecretsUsedInArgOrEnv` warnings name
     `SUPABASE_SERVICE_ROLE_KEY` and `BASE_SEPOLIA_PRIVATE_KEY` as `ARG`/`ENV` on this service, so
     it is not missing its environment. (Those warnings are also a real finding in their own right:
     a funded-wallet key is being baked into image layers.)

  **What actually fails — the delivery leg, since 2026-08-17.** `mint-attestation.mjs` buys a
  service from an eligible provider and needs the contract to reach `settled`. Measured in
  `service_contracts`:

      08-13 → 08-16   escrowed ✓  fulfilled ✓  settled ✓   (buyer_satisfaction_score 1)
      08-17 → 08-28   escrowed ✓  fulfilled ✗  settled ✗   status `resolved`,
                                                            dispute_verdict `provider_at_fault`

  Money escrowed every run; `fulfilled_at` was NULL on every run from 08-17 to 08-28. The dispute
  path fired correctly and the script exited 1 — the red run was honest reporting, not a bug in it.
  `erc8004_reputation_writes` sat flat across the whole window with nothing in seven days. 29
  providers were still eligible, so "no eligible provider" was NOT the cause.

  **Everything in this block is the OUTAGE, in the past tense. It is resolved — see below.** It is
  kept because the diagnosis is the reusable part; it is past-tensed because a live-sounding
  symptom list outlives the bug it describes and gets re-investigated by the next reader.

  **Two suspects raised and killed, so nobody re-raises them.** `c38e5ac` (#434) landed 30 minutes
  before the first failure — perfect timing, but its diff touches only scoring, incentives and
  zkRepID, nothing in the contract or x402 path. `8fc370f` (#438) is the only commit in the window
  touching `src/services/x402-gate.ts`, but that change is shadow-only: it ignores its own return
  value, catches its own failures, and is inert unless `OWNER_CEILING_SHADOW_ENABLED` is set.

  **THE TRIGGER, which this entry originally missed: GROQ RETIRED THE HARDCODED VALIDATOR MODEL.**
  `runPCP` named `llama-3.3-70b-versatile` in code. When Groq withdrew it every validator call
  404'd, and the rest of the cascade below followed from that. The mechanism this entry described
  was right; the *cause* was absent, which left the finding un-actionable — you cannot prevent a
  recurrence of "the LLM call threw" without knowing why every call threw at once.
  [Diagnosis from the parallel session's #536; VERIFIED here against the merged code rather than
  taken on its word — `PCP_MODEL = process.env['PCP_VALIDATOR_MODEL'] ?? '<default>'` is now in
  `pcp-validator.ts`, so the next retirement is an env var and not a redeploy.]

  **What the fix does on a non-answer is the other half, and it is not just "stop saying FAIL":
  the contract stays ESCROWED for retry.** The handler throws on `checked: false`, `processOne`
  is try/caught and never rethrows, so the next cycle picks the contract up again. NOT_CHECKED is
  handled as *no answer yet* rather than as any verdict — neither a pass nor a dispute. A fix that
  merely stopped disputing would have left the money stuck instead.

  **RESOLVED 2026-08-29 (PR #529): the delivery handler didn't stop responding — it answered
  FAIL for work nobody assessed.** The cascade path this script drives is
  `mint-attestation.mjs` → the API's cascade-satisfy endpoint → `cascade-settlement-worker.ts` →
  `VerificationServiceHandler` → `runPCP` (`src/services/pcp-validator.ts`). `runPCP` returned
  `{validity: 0, confidence: 0}` for any validator whose LLM call threw or whose output didn't
  parse, and those zeroes then entered the aggregate as real verdicts. With all three validators
  silent, `sumConfidence` fell to 0, `finalScore` fell to 0, and the handler's
  `confidence >= 0.5 ? 'PASS' : 'FAIL'` read FAIL — so the cascade worker disputed
  `provider_at_fault` on a contract nobody actually checked. That is NOT_CHECKED scored as FAILED,
  landing in the one place it moves real testnet money. #529 makes a non-responding validator
  `responded: false` (dropped from the aggregate, not counted as a zero) and adds a `checked` flag
  the handler now throws on rather than silently treating as a fail. It also fixed a second bug
  found on the way: the buyer-exclusion check compared `contract.buyer_agent_id` (a UUID) against
  `agent_name`, so it never matched and a buyer could validate its own purchase. **REVERIFIED AGAINST A LIVE CRON RUN,
  2026-08-29 — the delivery leg is closed.** This paragraph asked for exactly one thing and it has
  now been done, so it is recorded rather than left as a standing debt nobody clears.

      08-27, 08-28  escrowed ✓  fulfilled ✗  settled ✗   dispute_verdict provider_at_fault
      08-29         escrowed ✓  fulfilled ✓  settled ✓   status settled, no dispute

  **Attributable, not merely correlated.** The deployed commit was checked to actually carry the
  fix before the run was credited to it — `responded: false` on a non-responding validator, those
  dropped from the aggregate rather than counted as zeroes, and the handler throwing on
  `checked: false`. All three runs fired from the same daily cron at the same 12:00Z slot down the
  same path; the only thing that differed was the code.

  The downstream leg fired too, which is what makes this end-to-end rather than one green row:
  `erc8004_reputation_writes` had been flat since 08-16 with nothing in seven days, and took a new
  write **55 seconds after** the contract settled. Cascade → settle → reputation write, all of it.

  Two consequences worth keeping. The 12-day outage was NOT_CHECKED being scored as FAILED in the
  one place it moves real testnet money — so the class matters more than this instance. And the
  reason this could be closed at all is that the caveat named the exact observation that would
  close it; a caveat that says only "unverified" gets read as decoration and never gets paid.

- Healthcheck: intentionally removed (do not re-add)
- Node: >=20.9.0
- All secrets injected via Railway env vars — never commit to code
- `AGENT_KEY_MASTER` (agent wallet custody, `src/services/agent-key-crypto.ts`) belongs ONLY on the
  `repid-engine` service. `receipt-indexer` (chain reads) and `proof-drain-worker` (EAS attestor key)
  must not have it — it decrypts every custodied agent wallet private key.
  **`AGENT_KEY_MASTER` IS present on the `repid-engine` service** [MEASURED 2026-09-09, operator
  reading the Variables tab]. That is where it belongs, so this is the expected state and needs no
  action — recorded because "belongs only here" was until now a rule with no reading behind it.
  `attestation-minter`: **half-settled 2026-08-29 — the assumption is dead, the presence question
  is not.** (This sentence also said the question was "blocked behind the disputed service count
  above"; that count was settled at four on 2026-10-04, so nothing blocks it now.) SETTLED: the signing key it actually uses is `BASE_SEPOLIA_PRIVATE_KEY`, read from the
  script's own source, so "an attestor must need `AGENT_KEY_MASTER`" is refuted — it does not.
  STILL UNVERIFIED: whether `AGENT_KEY_MASTER` is *also* set there. The build log names only
  `BASE_SEPOLIA_PRIVATE_KEY` and `SUPABASE_SERVICE_ROLE_KEY`, and **absence from that list is much
  weaker evidence than presence** — Docker flags only names matching its own sensitive-name
  heuristic, and the log surfaces build-time vars, not the full runtime set. Do not read "not in the
  log" as "not on the service". Read the service's Variables to close it.

## Search: zg first for concepts, rg for exact strings

For "where/how is X handled" questions use zg first; for exact identifiers use rg; only open files zg or rg points to.

- Symbol and call-path questions: CodeGraph first (`.codegraph/`), then zg or rg.
- zg is [zvec-grep](https://github.com/zvec-ai/zvec-grep) 0.2.2, local semantic search: `zg query "<idea>"`, or the `zvec_grep_search` MCP tool (`.mcp.json`, search-only toolset, daemon on 127.0.0.1:7999).
- Local model only: `local/potion-retrieval-32m`. Never pass `--allow-remote` or configure a remote embedding provider.
- The index is per checkout in `.zvec-grep/` (gitignored). Build or refresh it after big changes (branch switch, large merge, new worktree): `npm run search:index`. It is incremental. With no index, zg returns nothing; use rg.
- Needs `npm i -g @zvec/zvec-grep@0.2.2` (Node >= 22). Exclusions live in `.zvec-grep-ignore`.
