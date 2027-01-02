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

**FIXED 2027-01-02 ON THE TRIGGER PATH — the lost-update window in the app's redundant write** [reasoned from code 2027-01-02, **NOT** measured under live concurrency].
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

**Done, on Sean's explicit instruction.** Where the trigger is the applier the score columns
are no longer sent at all, so the clobber is structurally impossible rather than unlikely;
`tests/repid-agents-stale-clobber.test.ts` reads the real UPDATE payload and models only
"something else moved the score between this request's read and its write". Dropping `tier`
with it costs nothing — `trg_sync_tier` overwrote any app-supplied tier anyway.

**The first version of that fix was WRONG, and only the FULL suite caught it.** It keyed on
the ledger mode, when the question is whether ANY server-side applier exists. In LOCAL_MODE
`db` is a supabase-js-shaped adapter over SQLite with no trigger behind it, so the app's write
is the only applier there whatever the mode says: dropping the score columns broke self-hosted
scoring outright — **16 tests across 4 suites**. The condition is now
`!appIsApplier && !LOCAL_MODE`. Running only the two files the change was "about" would have
shipped it.

**Two of those four suites were a finding in their own right.** `confirmed-outcome-hardening`
and `confirmed-failed-settler` drive the real `updateRepId` and assert the score MOVED, pin no
ledger mode (so production's applier is the trigger), and their fakes modelled PostgREST
faithfully and the trigger **not at all** — `repid_score_events.insert` pushed a row and nothing
applied a delta. So the movement they asserted came entirely from the write this change made
redundant, and their verdicts were identical whether or not the trigger existed. Both now call
`tests/helpers/fake-apply-repid-score-event.ts`, a shared model of the trigger beside the
existing `fake-claim-confirmed-gain.ts`; **every expected value is unchanged, and they pass
against `main` as well**, which is what shows the fakes were corrected rather than bent to fit.

**STILL STALE, deliberately: `activity_30d`.** It remains a read-modify-write of a pre-insert
value, so concurrent events undercount it, and `applyDecay()` reads it — an undercount decays
future scores harder. Block D of that test pins it, so the gap cannot be mistaken for closed.
The real fix is an atomic increment, which needs a Postgres function (`increment_provider_spend`
is the precedent) — DDL on a shared database, so a separate decision. **And `enforce` mode keeps
the race**: there the app IS the applier, which an absolute write cannot make safe without a
lock.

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
