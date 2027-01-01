# The anti-Sybil counterparty gate credits providers for contracts they never fulfilled

2027-01-01 · branch `claude/vibrant-goldberg-aalyt3` · by Claude (cloud session), at Sean's request.

**Nothing was written to any database.** Every figure below came from a `SELECT` through the Supabase
MCP connector against the production project. No DDL was run, no function was replaced, and
no row was changed. The fix proposed at the end is **not applied** — it is a decision, not a cleanup,
for the reason given under "Why this is not a silent fix".

## The finding

`compute_tier(integer, uuid)` — the overload the `trg_sync_tier` trigger actually calls — demotes an
agent to `ESTABLISHED` unless it has at least 2 unique counterparties. That count comes from
`count_unique_counterparties(uuid)`. Read from production with
`pg_get_functiondef('count_unique_counterparties(uuid)'::regprocedure)`:

```sql
CREATE OR REPLACE FUNCTION public.count_unique_counterparties(p_agent_id uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE
AS $function$
  SELECT COUNT(DISTINCT buyer_agent_id)::INTEGER
  FROM service_contracts
  WHERE provider_agent_id = p_agent_id
    AND status IN ('fulfilled', 'satisfied', 'settled', 'resolved');
$function$
```

**`resolved` is the status a DISPUTED contract lands in.** It is what the cascade settlement worker
writes when a dispute is decided, including when the verdict is `provider_at_fault`. So a provider
that took escrow, delivered nothing, and was ruled at fault still earns anti-Sybil credit for that
buyer — the same credit as a provider that delivered.

This is not theoretical. Measured 2027-01-01:

| measure | value |
|---|---|
| contracts the gate counts (`status IN (...)`) | **332** |
| of those, `dispute_verdict = 'provider_at_fault'` | **34** |
| of those, `fulfilled_at IS NULL` | **34** |
| distinct providers credited for a contract they never fulfilled | **11** |

10.2% of the gate's entire evidence base is contracts where delivery provably did not happen.
Those are the same 34 rows, checked as an intersection rather than inferred from two counts being
equal: 34 contracts are `resolved` **and** `provider_at_fault` **and** `fulfilled_at IS NULL`, and
there are **0** that are at fault but fulfilled. So the timestamp and the verdict agree.

Two further readings sharpen this. **Every `resolved` contract in the table is one of these 34** —
`resolved_total` is 34, so there is no `resolved` contract that is not a never-fulfilled failure. And
`dispute_verdict` has exactly **one** distinct value ever written, `provider_at_fault`: no dispute has
ever been decided in a provider's favour. Outside the `resolved` set, **0** contracts counted by the
gate have a NULL `fulfilled_at`, so `resolved` is the sole entry point for this.

These 34 are consistent with the 2026-08-17 to 2026-08-28 cascade outage recorded in `CLAUDE.md`
under *Deploy facts*, where `runPCP` returned zeroes for validators whose LLM call threw and the
worker disputed `provider_at_fault` on contracts nobody had assessed. **PR #529 fixed the cause.
Its residue is still inflating this metric**, because the rows it produced remain `resolved` and the
gate still counts them.

## Reproduction

Read-only. Re-run any time:

```sql
select
  (select count(*) from service_contracts
     where status in ('fulfilled','satisfied','settled','resolved')) as counted_by_gate,
  (select count(*) from service_contracts
     where status = 'resolved' and dispute_verdict = 'provider_at_fault') as at_fault_but_counted,
  (select count(distinct provider_agent_id) from service_contracts
     where status = 'resolved' and dispute_verdict = 'provider_at_fault') as providers_credited_for_failing,
  (select count(*) from service_contracts
     where status in ('fulfilled','satisfied','settled','resolved')
       and fulfilled_at is null) as counted_but_never_fulfilled;
```

## A second defect in the same function, reported separately because the fix differs

`COUNT(DISTINCT buyer_agent_id)` counts **distinct agent ids, not distinct principals**. The function
performs no ownership, independence or identity check of any kind on the buyer.

An operator running N agents that buy from one another produces, for each of them, up to N-1
"unique counterparties" that satisfy the gate. Against an adversary who can register agents — which
is the adversary an anti-Sybil gate exists to stop — the control does not bind. `CLAUDE.md` describes
this gate as "deliberate anti-Sybil design"; that description holds only against an attacker who
cannot create a second agent.

**This one has no one-line fix**, because the database has no reliable principal for an agent:
`repid_agents.builder_id` is NULL for 202 of 245 agents, so it cannot distinguish "a different owner"
from "owner unknown". Deciding what makes two agents independent counterparties is a design question,
not a patch. It is recorded here so it is not rediscovered a third time.

## Blast radius today: a live window, not a live wound

Measured 2027-01-01: **0 agents are in `AUTONOMOUS` or `VETERAN`**, and no agent's stored tier differs
from a fresh `compute_tier(current_repid, id)`. So the inflated counts are changing no tier right now.

The reason is not that the gate is holding: it is that no agent holding counterparties has a score in
the `AUTONOMOUS` band (>= 5000). The highest-scoring agent that holds any counterparties sits at 3,711.
The moment one crosses 5000, the inflated count decides its tier — and 11 providers are currently
carrying credit they did not earn.

Re-check with:

```sql
select count(*) from repid_agents
where tier is distinct from compute_tier(current_repid, id);
```

## The fix, and why this is not a silent fix

One predicate expresses the intent:

```sql
    AND status IN ('fulfilled', 'satisfied', 'settled', 'resolved')
    AND fulfilled_at IS NOT NULL
```

Dropping `resolved` from the list entirely would also work, and today the two are equivalent: every
`resolved` row is a never-fulfilled failure, and no contract outside that set is counted with a NULL
`fulfilled_at`. The case that keeping `resolved` would preserve — a dispute decided in the provider's
favour after delivery — **has never occurred**; `dispute_verdict` holds one distinct value in the whole
table.

Prefer the `fulfilled_at IS NOT NULL` form anyway. It states the thing the gate actually means, and it
keeps holding if a provider-favourable verdict is ever introduced, whereas dropping `resolved` bets on
the verdict space never widening. Which to take is the owner's call; this report does not assume.

**Do not apply it quietly.** Three reasons:

1. It is DDL against a database shared with consumers this repo cannot enumerate. Same standing caution
   as `repid_standings`.
2. It **changes who can hold `AUTONOMOUS` and `VETERAN`**. That is an authorization outcome, in the same
   category as the ecosystem-need multiplier that `CLAUDE.md` says must not be wired up silently
   because it "changes every future score".
3. `count_unique_counterparties` is called from `compute_tier(integer, uuid)`, which the
   `BEFORE INSERT OR UPDATE OF current_repid` trigger runs on every score write. A change here executes
   on the hot path for every scoring event.

**NOT VERIFIED:** the fix has not been run anywhere. There is no red-then-green proof in this report,
because proving it needs either a Supabase branch or a throwaway Postgres seeded with a copy of
`service_contracts`, and neither was in scope for a read-only session. Treat the predicate as a
proposal, not a tested patch. A test that only passes is not evidence; the control is a seeded row with
`provider_at_fault` and `fulfilled_at IS NULL` that the current function counts and the fixed one does not.

## The class

This is LESSONS rule 3 — *evidence outranks the label*. The gate reads `status`, a label, when the
evidence of delivery (`fulfilled_at`) sits in the same row and disagrees with it 34 times.

It is the same shape as `PAY-001` in `trinity-ecosystem`'s red-team ledger, which records that the
dual-signature gate "counts distinct caller-supplied role strings and verifies no cryptographic
material". Both controls count tokens that look like evidence instead of checking the evidence itself.
Two independent authorization gates in this system share one defect, which is the argument for treating
it as a class and not as two bugs.
