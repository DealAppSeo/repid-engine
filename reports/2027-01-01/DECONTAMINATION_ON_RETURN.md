# Decontamination for agents returning from the wild

2027-01-01 · branch `claude/vibrant-goldberg-aalyt3` · by Claude (cloud session), at Sean's request.

**This is a PROPOSAL, not adopted policy, and nothing in it is implemented.** It sits in
`reports/` rather than `docs/` on purpose: a file in `docs/` reads as a contract the system keeps,
and this is a design argument awaiting a decision. Every claim about what this repo already does
was read from the files named; every claim about the external sources was read from those sources.
What was not checked is named at the end.

The question: an agent leaves to buy, sell, trade or scour, and comes back. What has to happen
before it acts at home again?

## First: most of this is already built, for one channel

`tests/deliver-fence-escape.test.ts` **is a decontamination chamber.** It exists, it passes, and
its own test names give the whole threat model:

```
describe('buildReply quarantine — the attack a hostile ai_dispatch row would run')
  it('a closing fence in agent output cannot promote a forged VERIFIED line')
  it('escalating backtick runs do not escape either')
  it('a tilde fence cannot close a backtick fence')
  it('the VERIFIED section still reports only what the runner observed')
```

and one of them states the load-bearing principle outright:

```
it('reproduces the body byte for byte — it is evidence, not prose to sanitise')
```

Four principles are already proven there, and all four generalise:

1. **Contain, do not sanitise.** Returned material is reproduced byte for byte inside a fence.
   Sanitising destroys the evidence and still loses, because you are guessing at the payload.
2. **The container must dominate the content.** The fence is chosen longer than any backtick run in
   the body, and the tests prove a longer run appearing later does not escape.
3. **The verdict is produced by the handler, never by the returning material.** "The VERIFIED
   section still reports only what the runner observed." A returning agent cannot write its own
   clean bill of health.
4. **The named attack is forgery of a trusted line**, not corruption of the payload. That is the
   right threat: the danger is the material being *believed*, not the material being *malformed*.

Also already present:

- `src/selfhost/egress-guard.ts` — a pure policy classifier for `ONLY_ATTESTATIONS_LEAVE`, with an
  `EgressKind` taxonomy (`prompt` | `embedding` | `datastore` | `attestation` | `chain`), a
  `CONTENT_BEARING` set, and a fail-closed locality test whose comment already anticipates the
  obvious bypass: *"`127.evil.example` is a DNS name its owner can point anywhere, so string
  prefixes are not a locality test."*
- `src/egress/provider-fetch.ts` and `src/egress/provider-hosts.ts`, with the 26-file egress
  inventory guard and a `CALLSITE_CEILING` ratchet at 0.
- `scripts/hooks/publication-guard.js`, which fails closed on text it cannot read.
- The `risk-class` check.

## The thesis: the boundary is one-directional

`egress-guard.ts` defines `EgressKind` and answers *what may leave*. **There is no `IngressKind`
and nothing answers what may enter after an excursion.** The fence quarantine covers one channel —
dispatch replies — and nothing generalises it to the others.

That is the gap. Not a missing chamber; a chamber built once and not named as a pattern.

## What a chamber cannot do, stated before what it can

**A decontamination chamber cannot undo exfiltration.** If the agent carried a credential into the
wild, the credential left when the agent left. Inspecting the agent on return measures nothing
about a key that is already copied.

This is not hypothetical here. `CLAUDE.md` records the measurement: with a redirect base URL set,
**10 distinct provider credentials were handed to a single host**, because the endpoint moved and
the key followed it. No return-side inspection would have caught that, because nothing came back —
something went out.

Two consequences:

1. **The primary control is outbound and runs before departure.** An agent that will transact must
   not be in a process that can read `AGENT_KEY_MASTER`, which decrypts every custodied agent
   wallet. `CLAUDE.md` already scopes that variable to one service for this reason.
2. **For a credential that did travel, the de-virus step is ROTATION, not inspection.** The same
   sentence this repo already applies to published secrets applies here: *deletion is not
   rotation.* Neither is scanning.

Sandcastle's docs state the same limit for sandboxes, which is why this section comes first:

> "No kind of sandbox closes the network by default. An agent that follows planted instructions can
> send out anything it can read: your repo, and every env var and secret you pass in."

A chamber that only inspects returning agents, on a fleet whose job is to go out and transact, is
theatre. It protects the home system from *acting on* contaminated material. It does not protect
anything the agent already had.

## The proposal

### 1. An artifact crosses, never a context

The contaminated thing is the agent's context: the listing it read, the counterparty message, the
scraped page. An excursion should return a **typed, signed artifact** — a contract row, a proof, an
attestation — and the home system should re-derive everything else rather than inheriting the
agent's account of the trip.

This is `LESSONS` §8 ("a new input channel inherits the trust of the channel it arrives on") given a
mechanism. The external precedent is explicit about why, and names the rejected alternative:

> Rejected — "The sandbox signalling the orchestrator directly: **it would need orchestrator
> credentials inside the sandbox.**"

So the returning side pushes a signed report and the home side verifies the signature. The excursion
never holds home credentials. This repo already mints the relevant primitives: EAS attestations,
`plonky3` proofs, `repid_score_events`.

### 2. Reduced-trust ingestion: the returned material may not name a program

The strongest single idea in the external source. A sandbox-written repo is mounted so the agent can
commit but **cannot change what git runs**: `.git/config`, `.git/hooks` and `.git/info` are
read-only, and the host's own git commands ignore repo-supplied hooks, filters, diff and merge
drivers, credential helpers and fsmonitor. The residual risk is stated rather than hidden:

> "Review the agent's changes before you run a git command that reads repo config, such as
> `git status` or `git pull`, in a repo a sandbox has written to."

Generalised: **the home system ingests returned material in a mode where the material cannot name a
program, an endpoint, a model or a prompt.** Concretely, a returned artifact must not be able to set
a redirect base URL, name a provider endpoint, add an allowed host, or supply text that reaches a
judge or a scorer as instructions.

`tests/provider-egress-guard.test.ts` and the `CALLSITE_CEILING` ratchet are already this control,
built for a different reason. The proposal is to state the rule they enforce.

### 3. Redaction on the stream, not only on the artifact

Telemetry is an ingestion path. The external source moved redaction onto the session so the live
follow feed hides secrets. The equivalents here are `trinity_agent_logs`, `llm_call_log` and
`hal_production_events`.

### 4. Three verdicts, never two

The chamber must return **CLEAN / NOT_CHECKED / CONTAMINATED**.

A two-state chamber reports *clean* when it could not check, and that re-admits a compromised agent.
It is the 2026-08 cascade defect with the sign flipped: there, NOT_CHECKED scored as FAILED disputed
contracts nobody had assessed and moved real testnet money. Here, NOT_CHECKED scored as CLEAN would
license re-entry.

The external source reached the same three states independently, and names its rejected option:

> "If the wait times out, the close step reads the report the sandbox wrote and returns it **marked
> unsigned** … Rejected — Failing outright on a wait timeout: the sandbox often still holds a usable
> report."

Verified / unsigned / absent. That is this repo's own epistemics arrived at from the outside, in the
one place it decides whether to trust a returning process.

### 5. The chamber must be able to say CONTAMINATED

`LESSONS` §5: an instrument that cannot return the other answer has measured nothing. A chamber that
has never flagged an agent is not evidence of a clean fleet — it is an unmeasured control.

So it ships with a control: a deliberately contaminated agent it **refuses**, run as a test, red
before the chamber exists and green after. Without that, "all agents passed decontamination" is the
builder-floor defect again — a value recorded as if it had been used.

### 6. Re-entry is a reputation event, and must not be self-reported

This repo has something the external sources do not: RepID. A compromised agent keeps its score
through an excursion. If a decontamination verdict is to affect standing, `LESSONS` §3 applies —
classify on the hardest-to-forge artifact present, never on the agent's own report of its trip.
That is principle 3 of the fence quarantine, restated at the reputation layer.

## NOT CHECKED

- **Whether any agent in this system currently performs an excursion of the shape this note
  describes.** The threat model is derived from the code paths that exist (x402, `service_contracts`,
  HAL fact-check, provider calls), not from an observed compromise. No incident is claimed.
- **Whether `ONLY_ATTESTATIONS_LEAVE` is set anywhere.** `egress-guard.ts` is default-OFF and its own
  comment says wiring it into a call path is the caller's job. `CLAUDE.md` already records that a
  boundary control only some code honours fails silently and in the safe-looking direction. Not read
  from any live environment here.
- **Whether `AGENT_KEY_MASTER` is absent from the services that should not hold it.** `CLAUDE.md`
  records it as present on the API service, which is where it belongs, and names one service where
  its presence is still unverified.
- **Every principle above is a design argument. None is implemented, and none has a red-then-green
  proof.** Treat this file as a proposal.

## Sources

- `tests/deliver-fence-escape.test.ts`, `src/selfhost/egress-guard.ts`, `src/egress/provider-fetch.ts`,
  `src/egress/provider-hosts.ts`, `scripts/hooks/publication-guard.js`, `CLAUDE.md`, `LESSONS.md` — read in this repo.
- `mattpocock/sandcastle` — `docs/guide/kinds-of-sandbox.md` (Containment), `docs/guide/where-commits-land.md`,
  `docs/guide/hooks.md`, `docs/guide/why-sandcastle.md`.
- `mattpocock/sandcastle-decisions` — ADR #34 (signed finish report; orchestrator credentials rejected),
  #41 (redaction on the session), #42 (unsigned on timeout).
- `mattpocock/dictionary-of-ai-coding` — Human-in-the-loop, Human review, Sandbox, Permission mode.
- `mattpocock/skills` — `skills/engineering/pr/SKILL.md` (Merge Danger; credited to Dex Horthy, HumanLayer).
