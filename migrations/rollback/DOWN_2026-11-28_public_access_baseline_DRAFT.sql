-- DOWN_2026-11-28_public_access_baseline_DRAFT.sql
--
-- Undoes the parts of the baseline that changed what a public role could actually do on
-- production on 2026-11-28:
--   * EXECUTE on the owner-rights functions that PUBLIC or `authenticated` held before
--   * `anon` privileges on the per-user tables (their policies gave anon no rows either way)
--   * the defaults that grant new tables and new functions to the public roles
--
-- Deliberately NOT undone: privileges on tables that no policy lets a public role through.
-- They did nothing before the baseline and restoring them would do nothing now. Row security
-- stays on. The inner view under the reputation-writes headline keeps running with its owner's
-- rights: putting it back would make the public page show 0 again. Objects that do not exist are skipped.

BEGIN;

DO $$
DECLARE
  was_public text[] := ARRAY[
    'check_email_verified()', 'get_validation_queue_status_24h()', 'handle_new_user()',
    'handle_new_user_notification()', 'handle_referral_signup()', 'handle_signup_notification()',
    'notify_sophia_trade()', 'trg_repid_score_events_peer_verify()',
    'trigger_auto_validation_artifact()', 'trigger_waitlist_welcome_email()',
    'update_ai_reputation_on_campaign_completion()', 'update_campaign_status()',
    'validate_ai_personality()'
  ];
  was_signed_in text[] := ARRAY[
    'get_user_ai_name(uuid)', 'get_user_latest_ai_personality(uuid)', 'trustrails_activity_summary()'
  ];
  per_user text[] := ARRAY[
    'achievements', 'agent_performance', 'ai_collaboration_logs', 'ai_consensus_decisions',
    'ai_musings', 'ai_personalities', 'ai_tasks', 'automated_campaigns', 'automation_campaigns',
    'automation_payments', 'campaign_cost_tracking', 'campaign_performance_metrics',
    'campaign_safety_events', 'conversations', 'free_tier_usage',
    'progressive_questions', 'sms_verifications', 'social_media_accounts', 'symphony_commands',
    'usage_analytics', 'user_api_keys', 'user_credits', 'user_keys', 'user_memory',
    'user_profiles', 'user_sessions', 'value_assessments'
  ];
  x text;
BEGIN
  FOREACH x IN ARRAY was_public LOOP
    IF to_regprocedure('public.' || x) IS NULL THEN RAISE NOTICE 'function public.% is gone, skipped', x; CONTINUE; END IF;
    EXECUTE format('GRANT EXECUTE ON ROUTINE public.%s TO PUBLIC, anon, authenticated', x);
  END LOOP;
  FOREACH x IN ARRAY was_signed_in LOOP
    IF to_regprocedure('public.' || x) IS NULL THEN RAISE NOTICE 'function public.% is gone, skipped', x; CONTINUE; END IF;
    EXECUTE format('GRANT EXECUTE ON ROUTINE public.%s TO authenticated', x);
  END LOOP;
  FOREACH x IN ARRAY per_user LOOP
    IF to_regclass('public.' || quote_ident(x)) IS NULL THEN RAISE NOTICE 'table public.% is gone, skipped', x; CONTINUE; END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO anon', x);
  END LOOP;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
  ALTER DEFAULT PRIVILEGES GRANT EXECUTE ON FUNCTIONS TO PUBLIC;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated;
END $$;

COMMIT;
