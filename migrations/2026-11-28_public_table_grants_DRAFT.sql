-- DRAFT. The owner applies this through the SQL editor; nothing runs it automatically. The name
-- keeps _DRAFT because that is this folder's word for "owner-applied".
-- The file is safe to run again.
-- Rollback: migrations/rollback/DOWN_2026-11-28_public_table_grants_DRAFT.sql.
--
-- WHAT THIS CLOSES. The publishable key ships in every frontend, so the `anon` role is the
-- internet, and `authenticated` is anyone who can make an account. The first lockdown
-- (2026-11-28_anon_surface_lockdown_DRAFT.sql) closed views and 14 named tables. This file is the
-- sweep of base tables that one said it was not. Measured on production 2026-11-28 (project
-- qnnpjhlxljtqyigedwkb), from pg_policy and the table grants, all 667 public tables:
--
--   1. close_write_open, 18 tables. A policy with no condition lets the internet-facing roles
--      WRITE. Three are not harmless:
--        - trinity_tasks, the agents' task queue: any signed-in account may insert, update and
--          delete any row, and `anon` may read every row (the "demo workspace" its read policy
--          names holds all of them).
--        - trinity_hitl_requests, the human-approval queue: same write rule, and readable by anon.
--        - sponsorship_records and dispute_claims: anyone may insert. The x402 gate reads both
--          (src/services/x402-gate.ts): a sponsorship row counts as posted collateral, and an
--          open dispute counts against the agent it names.
--      The rest are tables nothing writes with a public key: old sign-up and chat tables.
--   2. close_read_open, 177 tables. A policy with no condition lets anon or any signed-in account
--      READ: agent logs, the peer-verification queue, RepID scoring config, HAL validation runs,
--      the changelog, chat transcripts, investor targets, e-mail addresses on old waitlists.
--
-- WHY IT SHOULD BREAK NOTHING. Supabase edge logs, seven 24 h windows back to back
-- (2026-11-21 18:00Z to 2026-11-28 18:00Z), about 276,000 /rest/v1 requests a day:
--   - Not one request with a non-service key succeeded, on any table or view. The old anon JWT is
--     refused with 401 everywhere, including on views that are meant to be public, so every page
--     still sending it is already getting nothing: trusttrader.dev (/demo, /agents), a Node server
--     reading repid_credentials and trustshell_ecosystem_stats, and defuzzyai.com.
--   - No request used a publishable key until the test curls after the first lockdown.
--   - Everything that works goes through an sb_secret key or the service_role JWT. That is
--     service_role, which these REVOKEs do not touch and which bypasses row security.
--   - auth.users holds 4 accounts; the last sign-in was 2026-01-12.
-- A week of traffic is a sample, not a proof. A page nobody opened that week is not in it.
-- Every statement here is a REVOKE; the rollback gives the reads back.
--
-- WHAT STAYS OPEN, ON PURPOSE.
--   - keep_insert: waitlist, trustshell_v15_waitlist, leads. Anyone may INSERT, nobody may read.
--     Writers: trustshell components/builder-waitlist.tsx and components/roadmap-v15.tsx,
--     trusttrader app/demo/page.tsx, trustrails-dev app/WaitlistForm.tsx, repid
--     app/ecosystem/page.tsx, trustmarket index.html, trustrepid EmailCaptureForm.tsx,
--     aitrinitysymphony-landing index.html. This file does not touch them; it checks them.
--   - keep_public: the 15 views the first lockdown kept. This file reads each one as `anon`.
--   - 28 per-user tables (user_api_keys, user_credits, user_sessions, sms_verifications,
--     symphony_commands and the like). Every policy on them compares auth.uid() to the row's
--     owner, so anon gets nothing and an account gets its own rows. Not touched.
--
-- WHAT THIS IS NOT.
--   - It does not change or drop any policy, and it changes no data.
--   - It does not touch functions. `anon` may still EXECUTE whatever functions it is granted;
--     the ones that run with their owner's rights are a separate surface with its own evidence.
--   - It does not remove the unused grants on the roughly 430 tables that have no policy for
--     these roles. Row security already refuses them; a policy added later would open them.
--   - It does not set default privileges, so a table created later starts open to whatever its
--     policies allow. The check at the bottom covers what exists when this file runs.
--   - Pages that read these tables with a public key stay dark: trustrails.dev /dashboard
--     (trinity_tasks), trustrepid /demo (repid_config), aidebate.io (debates, ai_models). They
--     are refused today because of the dead key; after this they are refused by design.

BEGIN;

DO $$
DECLARE
  -- Public sign-up tables. Insert-only for anon. Checked, not changed.
  keep_insert text[] := ARRAY[
    'waitlist', 'trustshell_v15_waitlist', 'leads'
  ];
  -- The public views the first lockdown kept. Read as anon at the end of this file.
  keep_public text[] := ARRAY[
    'trustshell_ecosystem_stats', 'v_public_repwrite_headline_truth', 'repid_leaderboard_public',
    'repid_leaderboard_performance', 'repid_leaderboard_value', 'repid_standings',
    'repid_agent_trust_leaderboard', 'llm_trust_leaderboard', 'v_hal_trutheval_accuracy_885',
    'hal_accuracy_by_mode', 'hal_accuracy_summary', 'hal_accuracy_summary_by_domain',
    'v_hal_accuracy_real', 'v_repid_by_vertical', 'v_antifragility_score'
  ];
  -- Writable by anon or by any signed-in account through a policy with no condition.
  close_write_open text[] := ARRAY[
    'care_actions', 'community_waitlist', 'developer_waitlist', 'dispute_claims',
    'email_captures', 'ideas', 'notifications', 'referrals', 'repid_votes', 'sponsorship_records',
    'squad', 'squad_membership', 'trinity_access_requests', 'trinity_bids',
    'trinity_chat_messages', 'trinity_hitl_requests', 'trinity_leads', 'trinity_tasks'
  ];
  -- Readable by anon or by any signed-in account through a policy with no condition.
  close_read_open text[] := ARRAY[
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
  n text;
  bad text;
BEGIN
  -- A name in a keep list and a close list would be closed and then asserted open.
  SELECT string_agg(x, ', ') INTO bad FROM unnest(keep_insert) x WHERE x = ANY (close_write_open || close_read_open);
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'in both keep_insert and a close list: %', bad;
  END IF;

  -- No privilege of any kind for the two internet-facing roles. The policies stay as they are:
  -- without a grant a policy is never consulted.
  FOREACH n IN ARRAY close_write_open || close_read_open LOOP
    IF to_regclass('public.' || quote_ident(n)) IS NULL THEN
      RAISE EXCEPTION 'table public.% is missing; this file was written against production of 2026-11-28', n;
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', n);
  END LOOP;

  -- CHECK 1. A REVOKE from anon does nothing if the privilege comes through PUBLIC or another
  -- role anon is a member of, and it reports no error. So ask Postgres what is true now.
  SELECT string_agg(x || ' (' || who || ')', ', ') INTO bad
  FROM unnest(close_write_open || close_read_open) x, unnest(ARRAY['anon', 'authenticated']) who
  WHERE has_table_privilege(who, ('public.' || quote_ident(x))::regclass,
    'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'still has a privilege after REVOKE: %', bad;
  END IF;

  -- CHECK 2. The lists above are a census taken on one day. Ask the catalog whether any OTHER
  -- public table still lets anon or a signed-in account through. "Through" means: the role holds
  -- the privilege, and a permissive policy for that command applies to the role, and the policy
  -- is neither tied to the caller's own id (auth.uid(), auth.jwt()) nor reserved for
  -- service_role. A table made or opened after the census lands here and stops the file.
  SELECT string_agg(DISTINCT c.relname || ' (' || who || ' ' || cmd || ')', ', ') INTO bad
  FROM pg_policy pol
    JOIN pg_class c ON c.oid = pol.polrelid
    JOIN pg_namespace ns ON ns.oid = c.relnamespace,
    unnest(ARRAY['anon', 'authenticated']) who,
    unnest(CASE pol.polcmd
      WHEN '*' THEN ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']
      WHEN 'r' THEN ARRAY['SELECT'] WHEN 'a' THEN ARRAY['INSERT']
      WHEN 'w' THEN ARRAY['UPDATE'] ELSE ARRAY['DELETE'] END) cmd,
    LATERAL (SELECT coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') || ' '
                 || coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '') AS x) e
  WHERE ns.nspname = 'public' AND c.relkind IN ('r', 'p') AND pol.polpermissive
    AND (0 = ANY (pol.polroles)
      OR EXISTS (SELECT 1 FROM pg_roles r WHERE r.oid = ANY (pol.polroles) AND r.rolname = who))
    AND has_table_privilege(who, c.oid, cmd)
    AND e.x !~ 'auth\.uid\(\)|auth\.jwt\(\)'
    AND NOT (e.x ~ 'service_role' AND e.x !~ 'authenticated')
    AND NOT (c.relname = ANY (keep_insert) AND cmd = 'INSERT');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'still open to anon or authenticated and in no list: %', bad;
  END IF;

  -- CHECK 3, the other direction: the sign-up forms must still work. Each keep_insert table
  -- must exist, have row security on, and still take an INSERT from anon.
  SELECT string_agg(x, ', ') INTO bad
  FROM unnest(keep_insert) x
  WHERE to_regclass('public.' || quote_ident(x)) IS NULL
     OR NOT has_table_privilege('anon', to_regclass('public.' || quote_ident(x)), 'INSERT')
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('public.' || quote_ident(x)))
     OR NOT EXISTS (
       SELECT 1 FROM pg_policy pol
       WHERE pol.polrelid = to_regclass('public.' || quote_ident(x)) AND pol.polpermissive
         AND pol.polcmd IN ('a', '*')
         AND (0 = ANY (pol.polroles)
           OR EXISTS (SELECT 1 FROM pg_roles r WHERE r.oid = ANY (pol.polroles) AND r.rolname = 'anon')));
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'keep_insert table no longer accepts a sign-up from anon: %', bad;
  END IF;

  -- CHECK 4. The public pages must still read. Not a privilege lookup: become anon and read
  -- each kept view, because a view that runs as its caller needs the tables under it too.
  bad := NULL;
  EXECUTE 'SET LOCAL ROLE anon';
  FOREACH n IN ARRAY keep_public LOOP
    IF to_regclass('public.' || quote_ident(n)) IS NOT NULL THEN
      BEGIN
        EXECUTE format('SELECT 1 FROM public.%I LIMIT 1', n);
      EXCEPTION WHEN OTHERS THEN
        bad := concat_ws(', ', bad, n || ' (' || SQLERRM || ')');
      END;
    END IF;
  END LOOP;
  EXECUTE 'RESET ROLE';
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'keep_public view no longer readable by anon: %', bad;
  END IF;
END
$$;

COMMIT;

-- AFTER APPLYING, from outside the database (the checks above ask Postgres; this asks the API):
--   curl -s "https://<project>.supabase.co/rest/v1/trinity_tasks?select=id&limit=1" -H "apikey: <publishable key>"
--     expect: a permission error, not rows
--   curl -s "https://<project>.supabase.co/rest/v1/trustshell_ecosystem_stats?select=*&limit=1" -H "apikey: <publishable key>"
--     expect: one row
--   then submit the waitlist form on trustshell.dev once and look for the row.
