-- 2026-11-28_public_access_baseline_DRAFT.sql
--
-- THE ACCESS BASELINE FOR THE `public` SCHEMA. Run it last, on any database built from this repo,
-- and the two public roles (`anon` = anyone holding the publishable key, `authenticated` = any
-- signed-in account) can reach only what the three allowlists below name. Everything else in
-- `public` is closed to them, whatever an older migration granted.
--
-- Why one file instead of edits to old migrations: the older files were written while Supabase's
-- default (every new table granted to both public roles) was still in force, and many of them
-- read as "open" on their own. Production was closed by hand on 2026-11-28. This file is that
-- end state, written down once. A reviewer or a rebuild needs to read only this file to know who
-- can reach what.
--
-- TO OPEN SOMETHING TO THE PUBLIC ROLES: add its name to one of the three lists here, in the same
-- change that creates it. tests/public-access-baseline.test.ts fails for anything reachable that
-- is not listed.
--
-- What it does, in order:
--   1. turns row security on for every public table that has it off
--   2. takes every table and view privilege in `public` away from PUBLIC, anon and authenticated
--   3. takes EXECUTE on every owner-rights (SECURITY DEFINER) function away from the same three
--      (triggers keep firing: Postgres checks that privilege when a trigger is created, not when
--      it fires); service_role keeps whatever it could run before
--   4. stops new tables from being granted to the public roles by default
--   5. grants back exactly the allowlists
--   6. checks the result and aborts the whole transaction if Postgres disagrees
--
-- It changes no policy, no row, and nothing for service_role. Safe to run twice.
-- An allowlisted name that does not exist in this database is skipped with a NOTICE, because a
-- database rebuilt from this repo does not contain every production object.

BEGIN;

DO $$
DECLARE
  -- Read-only public pages. Views that run with their owner's rights and select only columns
  -- meant for the public. Both roles may SELECT.
  public_read text[] := ARRAY[
    'trustshell_ecosystem_stats', 'v_public_repwrite_headline_truth',
    'repid_leaderboard_public', 'repid_leaderboard_performance', 'repid_leaderboard_value',
    'repid_standings', 'repid_agent_trust_leaderboard', 'llm_trust_leaderboard',
    'v_hal_trutheval_accuracy_885', 'hal_accuracy_by_mode', 'hal_accuracy_summary',
    'hal_accuracy_summary_by_domain', 'v_hal_accuracy_real', 'v_repid_by_vertical',
    'v_antifragility_score'
  ];
  -- Sign-up forms on the public sites. Both roles may INSERT and nothing else; each table's own
  -- policy decides what a row may contain. Nobody reads them back with a public key.
  signup_insert text[] := ARRAY['waitlist', 'trustshell_v15_waitlist', 'leads'];
  -- Per-user tables. Only a signed-in account, and each table's policy compares the row to the
  -- caller's own id. `anon` gets nothing here.
  per_user text[] := ARRAY[
    'achievements', 'agent_performance', 'ai_collaboration_logs', 'ai_consensus_decisions',
    'ai_musings', 'ai_personalities', 'ai_tasks', 'automated_campaigns', 'automation_campaigns',
    'automation_payments', 'campaign_cost_tracking', 'campaign_performance_metrics',
    'campaign_safety_events', 'conversations', 'free_tier_usage', 'institution_members',
    'progressive_questions', 'sms_verifications', 'social_media_accounts', 'symphony_commands',
    'usage_analytics', 'user_api_keys', 'user_credits', 'user_keys', 'user_memory',
    'user_profiles', 'user_sessions', 'value_assessments'
  ];
  everything text[] := public_read || signup_insert || per_user;
  r record;
  x text;
  bad text;
  present text[];
BEGIN
  IF (SELECT count(*) FROM unnest(everything) n) <> (SELECT count(DISTINCT n) FROM unnest(everything) n) THEN
    RAISE EXCEPTION 'a name is in more than one allowlist';
  END IF;

  -- 1. Row security on everywhere.
  FOR r IN SELECT c.oid::regclass AS t FROM pg_class c
           WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', r.t);
  END LOOP;

  -- 2. Nothing for the public roles on any table or view. PUBLIC is included because anon and
  --    authenticated inherit whatever PUBLIC holds.
  REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;

  -- 3. Owner-rights functions run with the owner's access, so row security does not protect what
  --    they touch. None may be called with a public key.
  FOR r IN SELECT p.oid::regprocedure AS f, has_function_privilege('service_role', p.oid, 'EXECUTE') AS svc
           FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef LOOP
    EXECUTE format('REVOKE EXECUTE ON ROUTINE %s FROM PUBLIC, anon, authenticated', r.f);
    IF r.svc THEN EXECUTE format('GRANT EXECUTE ON ROUTINE %s TO service_role', r.f); END IF;
  END LOOP;

  -- 4. A table created after today starts closed. (This covers tables created by the role running
  --    this file. Supabase's own admin role keeps its defaults; the checks and the test catch those.)
  ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
  --    Functions too. Postgres gives EXECUTE on every new function to PUBLIC, which both public
  --    roles inherit, and Supabase adds anon and authenticated by name in this schema. The PUBLIC
  --    default is global: a per-schema revoke cannot remove it, so the second statement has no
  --    IN SCHEMA and covers every schema this role creates functions in. A new function that a
  --    public role is meant to call now needs its own GRANT.
  ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;
  ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role;

  -- 4b. One public view reads through this inner view. The 2026-11-28 view sweep made the inner
  --     view run with its caller's rights, so the public page counted rows as anon, saw none, and
  --     showed 0 verified writes where the owner sees the real figure. It runs with its owner's
  --     rights again. Step 2 took its grants away, so it is reachable only through the public view.
  ALTER VIEW IF EXISTS public.v_onchain_repwrite_verify_435105 RESET (security_invoker);

  -- 5. The allowlists.
  SELECT coalesce(array_agg(n), '{}') INTO present FROM unnest(everything) n WHERE to_regclass('public.' || quote_ident(n)) IS NOT NULL;
  FOREACH x IN ARRAY everything LOOP
    IF NOT x = ANY (present) THEN
      RAISE NOTICE 'allowlisted object public.% does not exist here, skipped', x;
    ELSIF x = ANY (public_read) THEN
      EXECUTE format('GRANT SELECT ON public.%I TO anon, authenticated', x);
    ELSIF x = ANY (signup_insert) THEN
      EXECUTE format('GRANT INSERT ON public.%I TO anon, authenticated', x);
    ELSE
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', x);
    END IF;
  END LOOP;

  -- CHECK 1. Row security is on for every public table.
  SELECT string_agg(c.relname, ', ') INTO bad FROM pg_class c
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity;
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'row security is off: %', bad; END IF;

  -- CHECK 2. Ask Postgres, not the lists: no public role holds any privilege on anything in
  --    `public` that its allowlist does not name. has_table_privilege also sees a privilege that
  --    arrives through role membership, which the REVOKE above would not remove.
  SELECT string_agg(c.relname || ' (' || who || ')', ', ') INTO bad
  FROM pg_class c, unnest(ARRAY['anon', 'authenticated']) who
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
    AND has_table_privilege(who, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
    AND NOT (c.relname = ANY (public_read || signup_insert) OR (who = 'authenticated' AND c.relname = ANY (per_user)));
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'reachable by a public role and on no allowlist: %', bad; END IF;

  -- CHECK 3. No owner-rights function can be called with a public key.
  SELECT string_agg(p.proname, ', ') INTO bad FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
    AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'));
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'owner-rights function still callable by a public role: %', bad; END IF;

  -- CHECK 3b. A function created from now on starts closed. Not a catalog read: make one and ask.
  CREATE FUNCTION public.baseline_probe_fn() RETURNS int LANGUAGE sql SECURITY DEFINER AS 'SELECT 1';
  IF has_function_privilege('anon', 'public.baseline_probe_fn()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.baseline_probe_fn()', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.baseline_probe_fn()', 'EXECUTE') THEN
    RAISE EXCEPTION 'a new owner-rights function does not start closed to the public roles and open to the engine';
  END IF;
  DROP FUNCTION public.baseline_probe_fn();

  -- CHECK 4, the other direction: the sign-up forms still work. Row security on, anon may
  --    INSERT, and an insert policy applies to anon.
  SELECT string_agg(n, ', ') INTO bad FROM unnest(signup_insert) n
  WHERE n = ANY (present) AND (
       NOT has_table_privilege('anon', to_regclass('public.' || quote_ident(n)), 'INSERT')
    OR has_table_privilege('anon', to_regclass('public.' || quote_ident(n)), 'SELECT')
    OR NOT EXISTS (
       SELECT 1 FROM pg_policy pol
       WHERE pol.polrelid = to_regclass('public.' || quote_ident(n)) AND pol.polpermissive
         AND pol.polcmd IN ('a', '*')
         AND (0 = ANY (pol.polroles)
           OR EXISTS (SELECT 1 FROM pg_roles ro WHERE ro.oid = ANY (pol.polroles) AND ro.rolname = 'anon'))));
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'sign-up table does not take an insert-only sign-up from anon: %', bad; END IF;

  -- CHECK 5a. No public view reads through a view that runs with its caller's rights. Such a view
  --    counts rows as anon, which sees none, and the page shows a wrong number without any error.
  WITH RECURSIVE dep(top, ref) AS (
    SELECT w.ev_class, d.refobjid FROM pg_rewrite w
      JOIN pg_depend d ON d.objid = w.oid AND d.refclassid = 'pg_class'::regclass AND d.refobjid <> w.ev_class
    WHERE w.ev_class IN (SELECT to_regclass('public.' || quote_ident(n)) FROM unnest(public_read) n)
    UNION
    SELECT dep.top, d.refobjid FROM dep
      JOIN pg_rewrite w ON w.ev_class = dep.ref
      JOIN pg_depend d ON d.objid = w.oid AND d.refclassid = 'pg_class'::regclass AND d.refobjid <> w.ev_class
  )
  SELECT string_agg(DISTINCT t.relname || ' -> ' || i.relname, ', ') INTO bad
  FROM dep JOIN pg_class t ON t.oid = dep.top JOIN pg_class i ON i.oid = dep.ref
  WHERE i.relkind = 'v' AND coalesce(i.reloptions::text, '') ~ 'security_invoker=(true|on)';
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'public view reads through a caller-rights view: %', bad; END IF;

  -- CHECK 5. The public pages still read. Not a privilege lookup: become anon and read each
  --    view, because a view that runs as its caller needs the tables under it too, and those
  --    are closed now.
  bad := NULL;
  SET LOCAL ROLE anon;
  FOREACH x IN ARRAY public_read LOOP
    CONTINUE WHEN NOT x = ANY (present);
    BEGIN
      EXECUTE format('SELECT 1 FROM public.%I LIMIT 1', x);
    EXCEPTION WHEN OTHERS THEN
      bad := concat_ws(', ', bad, x || ' (' || SQLERRM || ')');
    END;
  END LOOP;
  RESET ROLE;
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'public view no longer readable by anon: %', bad; END IF;
END $$;

COMMIT;
