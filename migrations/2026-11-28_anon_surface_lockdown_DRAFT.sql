-- APPLIED to production by the owner on 2026-11-28 ~18:15Z through the SQL editor, after a dry run
-- of this same file (ended in a deliberate error instead of COMMIT) passed. Nothing runs it
-- automatically; the name keeps _DRAFT because that is this folder's word for "owner-applied".
-- "Measured" below means before it was applied. After: 0 public views writable by anon or
-- authenticated, and the REST API refuses a publishable key on the closed objects.
-- The file is safe to run again. Three tables were added after review and applied in a second
-- run the same day.
-- Rollback: migrations/rollback/DOWN_2026-11-28_anon_surface_lockdown_DRAFT.sql.
--
-- WHAT THIS CLOSES. The publishable key ships in every frontend, so the `anon` role is the
-- internet. Measured on production 2026-11-28 (project qnnpjhlxljtqyigedwkb):
--
--   1. WRITES THROUGH VIEWS (not in any queue item; found while drafting). `anon` and
--      `authenticated` hold INSERT/UPDATE/DELETE on public views. Eleven of those views run with
--      their owner's rights and are auto-updatable, so the base table's row security never sees
--      the caller. Probe, as `anon`, rolled back, a no-op self-assignment:
--          UPDATE v_sean_action_required SET title = title WHERE id = 35   -> 1 row
--          UPDATE autonomous_tasks       SET title = title WHERE id = 35   -> 0 rows
--      The base table refuses; the view lets it through. That view is the owner's task queue.
--      The eleven: cascade_telemetry_v1, repid_config_view, sprint_queue_ready, v_active_claims,
--      v_autonomous_queue, v_cascade_baseline_2026_05_18, v_cc_inbox, v_gemini_inbox,
--      v_grok_inbox, v_repo_lanes, v_sean_action_required.
--   2. hal_quorum_receipts and hal_quorum_validator_votes have row security OFF and full grants
--      to `anon`: anyone can read and write HAL quorum evidence. Both are empty today.
--   3. 59 owner-rights views are readable by `anon` (queue item 133). 44 are internal.
--   4. 11 rule, config and gold-corpus tables are readable by `anon` through a USING (true)
--      policy (queue item 138, plus hal_test_cases).
--
-- WHY IT SHOULD BREAK NOTHING. Supabase edge logs, two separate 24 h windows (11-24/25 and
-- 11-27/28), every /rest/v1 request:
--   - The only object below read with a non-secret key is trustshell_ecosystem_stats
--     (trusttrader/app/protocol/page.tsx). It stays public.
--   - trinity_system_config (~33,000 reads a day), hal_test_cases, zkp_routing_config and
--     hal_quorum_validator_votes are read with an sb_secret key only. That is service_role, which
--     these REVOKEs do not touch and which bypasses row security.
--   - No request with a non-secret key wrote to any view.
-- Two days of traffic is a sample, not a proof. A reader that runs weekly would not be in it.
-- Every statement here is a grant or a row-security switch; the rollback restores each one.
--
-- WHAT THIS IS NOT.
--   - IT IS NOT A SWEEP OF BASE TABLES, and its check does not claim one. It closes every view
--     for writing, and for reading only the objects named below. Other tables keep whatever
--     their own policies allow. Some of that is intended (waitlist inserts, per-user rows for
--     signed-in users), so closing "everything not named" here, blind, would break signups and
--     logins. Sorting the remaining tables is separate work with its own evidence.
--   - It does not rotate enterprise_api_key (queue item 136). That is the owner's.
--   - It does not change any view to security_invoker, any policy, or any data.
--   - It does not set default privileges, so a view created later is open again until someone
--     closes it. The check at the bottom only covers what exists when this file runs.
--   - The 15 views in keep_public stay readable by anyone. That list is a PROPOSAL from names
--     and the one measured reader; the owner decides it. Move a name between the two arrays
--     before applying if it is wrong.

BEGIN;

DO $$
DECLARE
  -- Stay readable by anon and authenticated. Leaderboards, public headline and HAL accuracy.
  keep_public text[] := ARRAY[
    'trustshell_ecosystem_stats', 'v_public_repwrite_headline_truth',
    'repid_leaderboard_public', 'repid_leaderboard_performance', 'repid_leaderboard_value',
    'repid_standings', 'repid_agent_trust_leaderboard', 'llm_trust_leaderboard',
    'v_hal_trutheval_accuracy_885', 'hal_accuracy_by_mode', 'hal_accuracy_summary',
    'hal_accuracy_summary_by_domain', 'v_hal_accuracy_real', 'v_repid_by_vertical',
    'v_antifragility_score'
  ];
  -- Internal: queues, inboxes, fleet liveness, cascade telemetry, provider health, gold corpus.
  close_read_views text[] := ARRAY[
    'cascade_pipeline_health', 'cascade_telemetry_v1', 'hal_test_cases_distinct',
    'merged_sprint_status', 'provider_health_summary', 'provider_registry_v',
    'sprint_queue_ready', 'system_health_metrics_v', 'system_liveness_v',
    'trinity_claim_rate_last_24h', 'trinity_dormancy_events_recent', 'trinity_post_task_lag',
    'trinity_swarm_health', 'trinity_swarm_summary', 'trinity_worker_liveness_current',
    'v_active_claims', 'v_active_swarm_summary', 'v_agent_cost_summary', 'v_agent_health',
    'v_agent_liveness', 'v_agent_memory_readiness', 'v_agent_preflight', 'v_autonomous_queue',
    'v_brain_bootstrap', 'v_brain_protocol', 'v_cascade_baseline_2026_05_18', 'v_cc_inbox',
    'v_claude_session_start', 'v_deployment_compliance', 'v_experiment_results',
    'v_fleet_liveness_audit', 'v_fleet_liveness_strict', 'v_fleet_truth',
    'v_fleet_truth_realwork', 'v_gemini_inbox', 'v_grok_inbox',
    'v_hal_live_provider_participation_7d', 'v_memory_recall_readiness',
    'v_provider_daily_usage', 'v_repid_proof_score_audit', 'v_repo_lanes',
    'v_sean_action_required', 'v_shofet_pending_rulings', 'v_team_feed'
  ];
  -- Rules, weights and the HAL gold corpus: knowing them is how an agent games the scorer.
  close_read_tables text[] := ARRAY[
    'agent_capabilities', 'zkp_routing_config', 'trinity_agent_config', 'routing_weights',
    'trinity_anfis_rules', 'trinity_governance_config', 'trinity_system_config',
    'healing_rules', 'circuit_breakers', 'config_change_proposals', 'hal_test_cases',
    -- Added after review (Strix, PR 1604): closing a view does not close the tables under it.
    -- trinity_swarm_health was closed while its base tables stayed readable through a
    -- USING (true) policy. Only an sb_secret key read or wrote these in both log windows.
    'trinity_heartbeat', 'agent_heartbeat', 'trinity_artifacts'
  ];
  rls_on_tables text[] := ARRAY['hal_quorum_receipts', 'hal_quorum_validator_votes'];
  r record;
  n text;
  bad text;
BEGIN
  -- A name in both lists would be closed and then asserted open. Refuse before changing anything.
  SELECT string_agg(x, ', ') INTO bad FROM unnest(keep_public) x WHERE x = ANY (close_read_views);
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'in both keep_public and close_read_views: %', bad;
  END IF;

  -- 1) No writes through ANY public view for the two internet-facing roles. Every view, not a
  --    list: a view left out of a list is exactly how the queue ended up writable.
  FOR r IN
    SELECT c.oid::regclass AS rel
    FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
    WHERE ns.nspname = 'public' AND c.relkind = 'v'
  LOOP
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON %s FROM anon, authenticated', r.rel);
  END LOOP;

  -- 2) Row security on the HAL quorum tables, and no grant at all for the internet-facing
  --    roles. No policy is added: with row security on and no policy, only the table owner and
  --    roles that bypass row security (service_role) can touch them, which is who writes them.
  FOREACH n IN ARRAY rls_on_tables LOOP
    IF to_regclass('public.' || quote_ident(n)) IS NULL THEN
      RAISE EXCEPTION 'table public.% is missing; this file was written against production of 2026-11-28', n;
    END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', n);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', n);
  END LOOP;

  -- 3) and 4) Internal views and rule tables: no read for the internet-facing roles.
  FOREACH n IN ARRAY close_read_views || close_read_tables LOOP
    IF to_regclass('public.' || quote_ident(n)) IS NULL THEN
      RAISE EXCEPTION 'public.% is missing; this file was written against production of 2026-11-28', n;
    END IF;
    EXECUTE format('REVOKE SELECT ON public.%I FROM anon, authenticated', n);
  END LOOP;

  -- CHECK. A REVOKE from anon does nothing if the privilege comes through PUBLIC or another
  -- role anon is a member of, and it reports no error. So ask Postgres what is true now, and
  -- abort the whole transaction if any of it is not what this file claims.
  SELECT string_agg(c.relname, ', ') INTO bad
  FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace, unnest(ARRAY['anon', 'authenticated']) who
  WHERE ns.nspname = 'public' AND c.relkind = 'v'
    AND (has_table_privilege(who, c.oid, 'INSERT') OR has_table_privilege(who, c.oid, 'UPDATE')
      OR has_table_privilege(who, c.oid, 'DELETE'));
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'still writable through a view by anon or authenticated: %', bad;
  END IF;

  SELECT string_agg(x || ' (' || who || ')', ', ') INTO bad
  FROM unnest(close_read_views || close_read_tables || rls_on_tables) x, unnest(ARRAY['anon', 'authenticated']) who
  WHERE has_table_privilege(who, ('public.' || quote_ident(x))::regclass, 'SELECT');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'still readable after REVOKE: %', bad;
  END IF;

  SELECT string_agg(x, ', ') INTO bad
  FROM unnest(rls_on_tables) x JOIN pg_class c ON c.oid = ('public.' || quote_ident(x))::regclass
  WHERE NOT c.relrowsecurity;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'row security still off: %', bad;
  END IF;

  -- The other direction: the public pages must still work. A keep_public view that anon cannot
  -- read after this file is a broken site, so that aborts too.
  SELECT string_agg(x, ', ') INTO bad
  FROM unnest(keep_public) x
  WHERE to_regclass('public.' || quote_ident(x)) IS NOT NULL
    AND NOT has_table_privilege('anon', ('public.' || quote_ident(x))::regclass, 'SELECT');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'keep_public view no longer readable by anon: %', bad;
  END IF;
END
$$;

COMMIT;

-- AFTER APPLYING, from outside the database (the check above asks Postgres; this asks the API):
--   curl -s "https://<project>.supabase.co/rest/v1/v_sean_action_required?select=id&limit=1" -H "apikey: <publishable key>"
--     expect: a 401/403 permission error, not rows
--   curl -s "https://<project>.supabase.co/rest/v1/trustshell_ecosystem_stats?select=*&limit=1" -H "apikey: <publishable key>"
--     expect: one row
--   then load the TrustTrader /protocol page and the trustshell.dev home page.
