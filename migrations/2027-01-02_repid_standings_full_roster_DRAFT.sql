-- 2027-01-02_repid_standings_full_roster_DRAFT.sql
--
-- DRAFT. NOT APPLIED. Applying it is a product decision, not a cleanup — see the trade below.
--
-- ════════════════════════════════════════════════════════════════════════════════
-- WHAT IS ACTUALLY WRONG WITH `repid_standings` [MEASURED 2027-01-02 against prod]
-- ════════════════════════════════════════════════════════════════════════════════
-- Not the scores. A previous repair gave the view a `canon` CTE over `repid_agents` and
-- returns COALESCE(c.current_repid, ar.repid_score), ordering by the canonical score:
--
--     score disagreements with the canonical table   0
--     tier  disagreements                            0
--
-- CLAUDE.md said the score disagreed "on EVERY agent name present in both — not most,
-- all". That was true once and is false now; the entry has been corrected in the same
-- commit as this file. Read `pg_get_viewdef` before believing anything about a view.
--
-- What remains is the ROW SET and the STATISTICS. The view still reads
-- `FROM agent_repid ar`, a table last written 2026-06-06, while `repid_agents` was
-- written 2027-01-01:
--
--     agents in repid_agents (canonical)   245
--     rows the view shows                   87   <- the frozen roster
--     agents invisible                     182   <- 74% of the fleet
--
-- and every challenges_today / total_challenges_made / total_challenges_correct /
-- accuracy_pct / total_times_challenged / total_times_vindicated / conductor_sessions /
-- last_activity figure is frozen at that date. A public leaderboard therefore shows a
-- third of the fleet and reports nobody active since June.
--
-- This is PUBLIC. `anon` holds SELECT on this view, so it answers the REST API with a key
-- that ships in browser bundles. Confirmed by reading it with a publishable key, not
-- inferred from the grant.
--
-- ════════════════════════════════════════════════════════════════════════════════
-- THE TRADE — why this is drafted rather than applied
-- ════════════════════════════════════════════════════════════════════════════════
-- Driving from `repid_agents` instead of `agent_repid` is a one-line inversion, and it is
-- not free. Measured:
--
--     +182 agents appear, with every challenge statistic NULL (no frozen row exists)
--      -24 rows currently on the leaderboard DISAPPEAR — frozen names with no canonical
--          agent behind them (87 = 63 matched + 24 orphans)
--
-- VERIFIED by running this file's own SELECT against prod read-only, before it was
-- written: 245 rows, 182 with NULL statistics, 63 with statistics, 24 lost, 182 gained —
-- every number above, measured rather than reasoned. And the reassuring half: **0 NULL
-- repid_score and 0 NULL tier**. The two columns a leaderboard actually renders stay
-- fully populated; only the challenge statistics go NULL. The DOWN file was checked the
-- same way — 87 rows and a symmetric EXCEPT against the live view returning 0 differing
-- rows, so the rollback restores rather than merely claiming to.
--
-- Whether 74% invisible is worse than 182 NULLs and 24 removals is a judgement about the
-- product, and a front end that does not expect NULL in `accuracy_pct` or a shrinking row
-- set will show it. Consumers of this view cannot be enumerated from this repo, so nobody
-- here can make that call. Two alternatives, deliberately not chosen here:
--
--   (a) leave it and document it — cheapest, keeps a wrong leaderboard public
--   (b) stop publishing it: revoke anon SELECT until the statistics have a live source,
--       which fixes the public surface without guessing at the data
--
-- (b) is worth weighing seriously: the columns this view exists to show are the frozen
-- ones. Restoring the roster without restoring the statistics makes it *more* complete
-- and no more true.
--
-- ════════════════════════════════════════════════════════════════════════════════
-- APPLYING
-- ════════════════════════════════════════════════════════════════════════════════
-- Down migration: migrations/rollback/DOWN_2027-01-02_repid_standings_full_roster_DRAFT.sql
-- It restores the CURRENT definition verbatim, captured by pg_get_viewdef on 2027-01-02.
-- Re-capture it before applying if anything has touched the view since; restoring a stale
-- definition is its own outage.
--
-- CREATE OR REPLACE VIEW keeps the existing grants, so `anon` SELECT survives unchanged.
-- That is deliberate and is exactly why option (b) is a separate decision from this file.

BEGIN;

CREATE OR REPLACE VIEW public.repid_standings AS
WITH canon AS (
  SELECT DISTINCT ON (repid_agents.agent_name)
         repid_agents.agent_name,
         repid_agents.current_repid,
         repid_agents.tier
    FROM repid_agents
   ORDER BY repid_agents.agent_name,
            repid_agents.last_updated DESC NULLS LAST,
            repid_agents.current_repid DESC
)
SELECT c.agent_name,
       -- Canonical first, as before. The COALESCE is kept so a canonical agent with a
       -- NULL score still falls back rather than vanishing.
       COALESCE(c.current_repid, ar.repid_score)            AS repid_score,
       COALESCE(c.tier, ar.tier)                            AS tier,
       ar.challenges_today,
       -- free_left was `<config> - challenges_today`, which is NULL when there is no
       -- frozen row. Kept NULL rather than defaulting to the full allowance: a made-up
       -- "you have all your challenges left" is worse than an honest unknown.
       ((SELECT repid_config.value
           FROM repid_config
          WHERE repid_config.key = 'free_challenges_per_day'::text)::integer)
         - ar.challenges_today                              AS free_left,
       ar.total_challenges_made,
       ar.total_challenges_correct,
       CASE
         WHEN ar.total_challenges_made > 0
           THEN round(100.0 * ar.total_challenges_correct::numeric
                            / ar.total_challenges_made::numeric, 1)
         ELSE NULL::numeric
       END                                                  AS accuracy_pct,
       ar.total_times_challenged,
       ar.total_times_vindicated,
       ar.conductor_sessions,
       ar.last_activity
  FROM canon c
  -- THE CHANGE, and the whole of it: canon drives, agent_repid is the optional side.
  -- Before: FROM agent_repid ar LEFT JOIN canon c — the frozen table chose the roster.
  LEFT JOIN agent_repid ar ON ar.agent_name = c.agent_name
 ORDER BY COALESCE(c.current_repid, ar.repid_score) DESC;

COMMIT;
