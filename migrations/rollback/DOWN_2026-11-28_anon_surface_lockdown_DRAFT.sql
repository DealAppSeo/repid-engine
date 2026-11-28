-- DRAFT rollback for migrations/2026-11-28_anon_surface_lockdown_DRAFT.sql. The owner applies it;
-- nothing runs it automatically.
--
-- THIS IS NOT A FULL UNDO, on purpose. It gives back what a legitimate reader could need:
--   - SELECT for anon and authenticated on the internal views and the rule tables the forward
--     file closed. Production had exactly that on 2026-11-28 (every object: SELECT for both).
--
-- What it does NOT undo:
--   - Writes through views stay closed for anon and authenticated. No request with a non-secret
--     key wrote to a view in the two days measured, and reopening it reopens the owner's task
--     queue to the internet. If one view turns out to have a real writer, grant that one view by
--     name; do not reopen all of them.
--   - Row security stays ON for hal_quorum_receipts and hal_quorum_validator_votes, and anon and
--     authenticated get no grant back. Before the forward file both tables were readable and
--     writable by anyone. Nothing reads them with a non-secret key.
--
-- To take ONE object back instead of everything, run only its GRANT line by hand:
--   GRANT SELECT ON public.<name> TO anon, authenticated;

BEGIN;

DO $$
DECLARE
  reopen_read text[] := ARRAY[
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
    'v_sean_action_required', 'v_shofet_pending_rulings', 'v_team_feed',
    'agent_capabilities', 'zkp_routing_config', 'trinity_agent_config', 'routing_weights',
    'trinity_anfis_rules', 'trinity_governance_config', 'trinity_system_config',
    'healing_rules', 'circuit_breakers', 'config_change_proposals', 'hal_test_cases',
    'trinity_heartbeat', 'agent_heartbeat', 'trinity_artifacts'
  ];
  n text;
BEGIN
  FOREACH n IN ARRAY reopen_read LOOP
    -- A dropped object is skipped, not an error: a rollback must not stop halfway.
    IF to_regclass('public.' || quote_ident(n)) IS NULL THEN
      RAISE NOTICE 'public.% no longer exists; skipped', n;
    ELSE
      EXECUTE format('GRANT SELECT ON public.%I TO anon, authenticated', n);
    END IF;
  END LOOP;
END
$$;

COMMIT;
