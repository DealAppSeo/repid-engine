-- DOWN_2027-01-02_repid_standings_full_roster_DRAFT.sql
--
-- Restores `public.repid_standings` to the definition it had on 2027-01-02, captured
-- verbatim with `pg_get_viewdef('public.repid_standings'::regclass, true)` immediately
-- before the forward migration was drafted.
--
-- RE-CAPTURE BEFORE USING THIS if anything has touched the view since that date. A down
-- migration that restores a stale definition is not a rollback, it is a second change in
-- the opposite direction, and it will silently undo whatever happened in between. The one
-- command:
--
--   select pg_get_viewdef('public.repid_standings'::regclass, true);
--
-- CREATE OR REPLACE VIEW keeps existing grants, so `anon` SELECT survives this too — the
-- forward file and this one both leave the public surface exactly as they found it.
--
-- What this returns the view to: the frozen roster. 87 of 245 agents, and every challenge
-- and activity figure as of 2026-06-06. That is the state the forward migration exists to
-- leave, so rolling back is a deliberate choice to serve it again, not a neutral undo.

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
SELECT ar.agent_name,
       COALESCE(c.current_repid, ar.repid_score) AS repid_score,
       COALESCE(c.tier, ar.tier) AS tier,
       ar.challenges_today,
       ((SELECT repid_config.value
           FROM repid_config
          WHERE repid_config.key = 'free_challenges_per_day'::text)::integer)
         - ar.challenges_today AS free_left,
       ar.total_challenges_made,
       ar.total_challenges_correct,
       CASE
         WHEN ar.total_challenges_made > 0
           THEN round(100.0 * ar.total_challenges_correct::numeric
                            / ar.total_challenges_made::numeric, 1)
         ELSE NULL::numeric
       END AS accuracy_pct,
       ar.total_times_challenged,
       ar.total_times_vindicated,
       ar.conductor_sessions,
       ar.last_activity
  FROM agent_repid ar
  LEFT JOIN canon c ON c.agent_name = ar.agent_name
 ORDER BY (COALESCE(c.current_repid, ar.repid_score)) DESC;

COMMIT;
