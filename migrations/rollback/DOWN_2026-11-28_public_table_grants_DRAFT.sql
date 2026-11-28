-- DRAFT rollback for migrations/2026-11-28_public_table_grants_DRAFT.sql. The owner applies it;
-- nothing runs it automatically.
--
-- THIS IS NOT A FULL UNDO, on purpose. It gives back what a legitimate caller could need:
--   - SELECT for anon and authenticated on every table the forward file closed. Each table's own
--     policy then decides what is visible, exactly as before.
--   - INSERT for anon and authenticated on the five old sign-up tables in reopen_insert, in case
--     a form somewhere still posts to one.
--
-- What it does NOT undo:
--   - INSERT, UPDATE and DELETE on the other closed tables stay revoked. Before the forward file
--     any signed-in account could rewrite the agents' task queue and the approval queue, and
--     anyone could insert sponsorship and dispute rows the payment gate reads. No request with a
--     non-service key wrote to any of them in the week measured.
--   - TRUNCATE, REFERENCES and TRIGGER are not given back to either role on anything.
--
-- To take ONE table back instead of everything, run only its line by hand:
--   GRANT SELECT ON public.<name> TO anon, authenticated;
--   GRANT INSERT ON public.<name> TO anon;

BEGIN;

DO $$
DECLARE
  reopen_read text[] := ARRAY[
    'care_actions', 'community_waitlist', 'developer_waitlist', 'dispute_claims',
    'email_captures', 'ideas', 'notifications', 'referrals', 'repid_votes', 'sponsorship_records',
    'squad', 'squad_membership', 'trinity_access_requests', 'trinity_bids',
    'trinity_chat_messages', 'trinity_hitl_requests', 'trinity_leads', 'trinity_tasks',
    'agent_context_protocol', 'agent_feedback', 'agent_health', 'agent_kya_registry',
    'agent_learnings', 'agent_messages', 'agent_preflight_control', 'agent_registry',
    'agent_repid', 'agent_repid_scores', 'agent_reputation', 'agent_stakes', 'agent_status',
    'agents', 'ai_flags', 'ai_models', 'ai_providers', 'ai_repid_history', 'ai_reputation_scores',
    'ai_task_registry', 'aidebate_topics', 'aidebate_users', 'analyses', 'anfis_decisions',
    'antigravity_prompt_queue', 'arbitrage_opportunities', 'artifact_votes', 'artifacts',
    'audits', 'autonomous_action_log', 'autonomous_logs', 'bft_payment_evaluations', 'call_log',
    'chaos_events', 'clashy_waitlist', 'collaboration_dna', 'conductor_sessions',
    'controller_state', 'cost_tracking', 'cross_ai_messages', 'customer_feedback', 'daily_costs',
    'debates', 'decision_log', 'decision_records', 'demo_viewers', 'demo_views',
    'design_decisions', 'doc_contents', 'doc_registry', 'e2e_real_http_probe_runs',
    'e2e_shadow_claims', 'e2e_shadow_receipts', 'e2e_shadow_repid_ledger', 'e2e_shadow_run',
    'ethics_checks', 'evergreen_tasks', 'evolution_log', 'failure_analysis',
    'founder_recommendations', 'graph_rag_retrieval_metrics', 'hal_validation_runs',
    'hal_validation_summaries', 'healing_bugs', 'healing_fixes', 'healing_patterns',
    'healing_requests', 'health_checks', 'hyperdag_nodes', 'idea_injections', 'ideas_backlog',
    'ideation', 'ideation_log', 'innovation_metrics', 'investor_targets',
    'kya_compliance_receipts', 'lao_events', 'managers', 'memory_deltas', 'mission_cards',
    'musing_templates', 'opportunities', 'ops_alerts', 'orchestrator_cycles',
    'peer_verification_queue', 'peer_verify_dropped_log', 'peer_verify_metrics_history',
    'pending_actions', 'pipeline_templates', 'platform_heartbeats', 'project_flywheel',
    'provider_performance', 'provider_trust_scores', 'question_ratings', 'reasoning_log',
    'rep_id_provenance', 'rep_score_changes', 'repid_challenges', 'repid_config',
    'repid_daily_metrics', 'repid_experiment_log', 'repid_mvp_trade_attempts', 'repid_outcomes',
    'repid_ratings', 'rotation_state', 'routing_decisions', 'schema_evolution',
    'settled_facts_do_not_repeat', 'shared_learnings', 'social_media_platforms', 'sprint_updates',
    'squad_internal_attestations', 'staking_deposits', 'staking_withdrawals', 'swarm_challenges',
    'system_docs', 'system_health', 'system_snapshots', 'task_outputs', 'task_verifications',
    'tasks', 'trade_execution_log', 'trinity_agent_credits', 'trinity_agent_genesis',
    'trinity_agent_logs', 'trinity_agent_profiles', 'trinity_agent_registry', 'trinity_agents',
    'trinity_blueprints', 'trinity_care_actions', 'trinity_changelog',
    'trinity_constitutional_violations', 'trinity_deployments', 'trinity_evolution_log',
    'trinity_evolution_vault', 'trinity_execution_logs', 'trinity_hands_requests',
    'trinity_healing_events', 'trinity_heartbeats', 'trinity_immutable_records',
    'trinity_knowledge', 'trinity_knowledge_base', 'trinity_kv_store', 'trinity_learning_metrics',
    'trinity_managers', 'trinity_master_plan', 'trinity_mcp_registry', 'trinity_mcp_servers',
    'trinity_mock_calls', 'trinity_pending_actions', 'trinity_referrals', 'trinity_repid',
    'trinity_repid_events', 'trinity_research_log', 'trinity_retros', 'trinity_runtime_errors',
    'trinity_signals', 'trinity_spawn_patterns', 'trinity_task_activity', 'trinity_task_archive',
    'trinity_task_audit_log', 'trinity_task_tags', 'trinity_task_votes', 'trinity_tasks_archive',
    'trinity_truth_log', 'trinity_virtue_manifestations', 'trinity_wake_requests',
    'trustchat_sessions', 'trustex_identities', 'user_questions', 'user_voting_accuracy',
    'verification_votes', 'votes', 'workflow_artifacts', 'workspaces', 'x402_payment_gates',
    'zkp_proofs_staged'
  ];
  reopen_insert text[] := ARRAY[
    'community_waitlist', 'developer_waitlist', 'email_captures', 'trinity_access_requests',
    'trinity_leads'
  ];
  n text;
BEGIN
  FOREACH n IN ARRAY reopen_read LOOP
    -- A dropped table is skipped, not an error: a rollback must not stop halfway.
    IF to_regclass('public.' || quote_ident(n)) IS NULL THEN
      RAISE NOTICE 'public.% no longer exists; skipped', n;
    ELSE
      EXECUTE format('GRANT SELECT ON public.%I TO anon, authenticated', n);
    END IF;
  END LOOP;
  FOREACH n IN ARRAY reopen_insert LOOP
    IF to_regclass('public.' || quote_ident(n)) IS NOT NULL THEN
      EXECUTE format('GRANT INSERT ON public.%I TO anon, authenticated', n);
    END IF;
  END LOOP;
END
$$;

COMMIT;
