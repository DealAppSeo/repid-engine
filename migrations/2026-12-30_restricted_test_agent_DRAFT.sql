-- DRAFT, NOT APPLIED. One test agent that reaches the database only through five functions.
--
-- Today every agent logs in as the table owner, so no grant, policy or trigger can hold it. This role has
-- no login and no right to any table. It is reached through the API with a signed token naming it, and can
-- run only the restricted_* functions below. It gets no direct SQL login on purpose: any SQL login can use
-- the pg_net schema, which is open to everyone, to send web requests from inside the database.
--
-- Each function checks, in order: which agent is calling (from the role, never from an argument), that its
-- credential is the current one, its daily write limit, and the emergency halt. The halt row is locked while
-- the write runs, so once a halt has committed no later write can commit. Refusals are logged and returned,
-- not raised, so the agent cannot stop its own refusal from being recorded.
--
-- Finished work becomes 'pending_validation', never 'done': 'done' feeds scoring.
--
-- Run as the table owner, in one transaction. It stops, changing nothing, if the role already exists or
-- can reach anything beyond the five functions. Enrolling an agent is a separate INSERT.
-- Undo: migrations/rollback/DOWN_2026-12-30_restricted_test_agent_DRAFT.sql
BEGIN;

CREATE ROLE restricted_agent_test NOLOGIN NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS;
GRANT restricted_agent_test TO authenticator;

CREATE TABLE public.restricted_agents (
  role_name     text PRIMARY KEY,
  agent_name    text NOT NULL UNIQUE CHECK (agent_name LIKE 'trinity-%'),
  credential_id text NOT NULL,             -- the token's jti; change it to cancel the token at once
  enabled       boolean NOT NULL DEFAULT false,
  daily_writes  integer NOT NULL CHECK (daily_writes >= 0)
);
CREATE TABLE public.restricted_agent_usage (
  agent_key text NOT NULL,
  day       date NOT NULL,
  kind      text NOT NULL,
  used      bigint NOT NULL CHECK (used >= 0),
  PRIMARY KEY (agent_key, day, kind)
);
ALTER TABLE public.restricted_agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restricted_agent_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.restricted_agents, public.restricted_agent_usage FROM PUBLIC, anon, authenticated, service_role;

-- Adds to today's count only if the total stays within the limit. One statement, so parallel calls cannot
-- both take the last of it. Nothing here lowers a count.
CREATE FUNCTION public.restricted_take(p_key text, p_kind text, p_amount bigint, p_limit bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_day date := (now() AT TIME ZONE 'utc')::date;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 OR p_limit IS NULL OR p_amount > p_limit THEN RETURN false; END IF;
  INSERT INTO restricted_agent_usage AS u VALUES (p_key, v_day, p_kind, p_amount)
  ON CONFLICT (agent_key, day, kind) DO UPDATE SET used = u.used + p_amount WHERE u.used + p_amount <= p_limit;
  RETURN FOUND;
END $$;

-- The engine calls this before a model call. Both limits must pass or neither is charged.
CREATE FUNCTION public.reserve_restricted_model_call(p_agent_id uuid, p_tokens bigint, p_max_calls bigint, p_max_tokens bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT restricted_take(p_agent_id::text, 'model_calls', 1, p_max_calls) THEN RETURN false; END IF;
  IF NOT restricted_take(p_agent_id::text, 'model_tokens', p_tokens, p_max_tokens) THEN
    RAISE EXCEPTION 'over budget' USING ERRCODE = 'P0100';
  END IF;
  RETURN true;
EXCEPTION WHEN SQLSTATE 'P0100' THEN RETURN false;
END $$;

-- Who is calling. The API sets the role per request; inside an owner function current_user is the owner,
-- but the role setting still names the caller. A direct login has no role set, so it is refused.
CREATE FUNCTION public.restricted_caller() RETURNS public.restricted_agents
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a restricted_agents;
BEGIN
  SELECT * INTO a FROM restricted_agents
   WHERE role_name = current_setting('role', true) AND enabled
     AND credential_id = nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'jti';
  IF a.role_name IS NULL THEN RAISE EXCEPTION 'agent credential refused' USING ERRCODE = '42501'; END IF;
  RETURN a;
END $$;

CREATE FUNCTION public.restricted_record(p_agent text, p_tool text, p_input jsonb, p_decision text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
  INSERT INTO tool_call_log (agent_name, tool_name, tool_input, hitl_required, hitl_decision)
  VALUES (p_agent, p_tool, p_input, false, p_decision)
$$;

-- NULL when the action may go ahead, otherwise the reason. A missing halt row counts as halted.
CREATE FUNCTION public.restricted_refusal(a public.restricted_agents, p_action text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_halt boolean; v_reason text;
BEGIN
  IF NOT restricted_take(a.role_name, 'writes', 1, a.daily_writes) THEN
    RETURN 'daily_limit'; -- Not logged: past the limit the log itself must not grow.
  END IF;
  SELECT emergency_halt INTO v_halt FROM trinity_system_config WHERE id = 1 FOR SHARE;
  IF v_halt IS DISTINCT FROM false THEN v_reason := 'halted'; END IF;
  IF v_reason IS NOT NULL THEN PERFORM restricted_record(a.agent_name, 'db.' || p_action, '{}', 'refused:' || v_reason); END IF;
  RETURN v_reason;
END $$;

CREATE FUNCTION public.restricted_status() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a restricted_agents := restricted_caller();
BEGIN
  RETURN jsonb_build_object('agent', a.agent_name, 'halted',
    coalesce((SELECT emergency_halt FROM trinity_system_config WHERE id = 1), true));
END $$;

-- Allowed during a halt, so a halted agent still shows as alive.
CREATE FUNCTION public.restricted_heartbeat(p_status text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a restricted_agents := restricted_caller();
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('idle', 'working', 'halted') THEN RETURN '{"ok":false,"refused":"bad_status"}'; END IF;
  IF NOT restricted_take(a.role_name, 'writes', 1, a.daily_writes) THEN RETURN '{"ok":false,"refused":"daily_limit"}'; END IF;
  INSERT INTO agent_heartbeat (agent_name, status, last_ping) VALUES (a.agent_name, p_status, now())
  ON CONFLICT (agent_name) DO UPDATE SET status = excluded.status, last_ping = excluded.last_ping;
  RETURN '{"ok":true}';
END $$;

-- Only work assigned to this agent by name, one task at a time. While it holds one, that one is returned
-- again, so a worker that crashed can resume.
CREATE FUNCTION public.restricted_claim_task() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE a restricted_agents := restricted_caller(); v_reason text; t record;
BEGIN
  v_reason := restricted_refusal(a, 'claim_task');
  IF v_reason IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'refused', v_reason); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('restricted_claim:' || a.role_name, 0));
  SELECT id, title, description INTO t FROM trinity_tasks WHERE claimed_by = a.agent_name AND status = 'doing' ORDER BY id LIMIT 1;
  IF t.id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'task', jsonb_build_object('id', t.id, 'title', t.title, 'description', t.description));
  END IF;
  UPDATE trinity_tasks SET status = 'doing', claimed_by = a.agent_name, claimed_at = now(), started_at = now(), claim_count = claim_count + 1
   WHERE id = (SELECT id FROM trinity_tasks WHERE assigned_to = a.agent_name AND status = 'pending' AND claimed_by IS NULL
               ORDER BY priority DESC, id LIMIT 1 FOR UPDATE SKIP LOCKED)
  RETURNING id, title, description INTO t;
  IF t.id IS NULL THEN RETURN '{"ok":true,"task":null}'; END IF;
  PERFORM restricted_record(a.agent_name, 'db.claim_task', jsonb_build_object('task_id', t.id), 'allowed');
  RETURN jsonb_build_object('ok', true, 'task', jsonb_build_object('id', t.id, 'title', t.title, 'description', t.description));
END $$;

CREATE FUNCTION public.restricted_save_result(p_task_id bigint, p_content text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE a restricted_agents := restricted_caller(); v_reason text; v_artifact bigint;
BEGIN
  v_reason := restricted_refusal(a, 'save_result');
  IF v_reason IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'refused', v_reason); END IF;
  IF p_content IS NULL OR length(p_content) NOT BETWEEN 1 AND 50000 THEN RETURN '{"ok":false,"refused":"bad_content"}'; END IF;
  UPDATE trinity_tasks SET status = 'pending_validation', result = p_content, completed_at = now()
   WHERE id = p_task_id AND claimed_by = a.agent_name AND status = 'doing';
  IF NOT FOUND THEN
    PERFORM restricted_record(a.agent_name, 'db.save_result', jsonb_build_object('task_id', p_task_id), 'refused:not_your_task');
    RETURN '{"ok":false,"refused":"not_your_task"}';
  END IF;
  INSERT INTO trinity_artifacts (task_id, agent, creator_agent, artifact_type, title, content, content_preview, status)
  VALUES (p_task_id::text, a.agent_name, a.agent_name, 'result', 'Task ' || p_task_id, p_content, left(p_content, 5000), 'created')
  RETURNING id INTO v_artifact;
  PERFORM restricted_record(a.agent_name, 'db.save_result', jsonb_build_object('task_id', p_task_id, 'artifact_id', v_artifact), 'allowed');
  RETURN jsonb_build_object('ok', true, 'artifact_id', v_artifact);
END $$;

-- What the agent says it did. The 'agent.' prefix keeps it apart from the 'db.' rows written above.
CREATE FUNCTION public.restricted_log_tool_call(p_tool text, p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a restricted_agents := restricted_caller(); v_reason text;
BEGIN
  IF p_tool IS NULL OR p_tool !~ '^[a-z_]{1,40}$' OR length(p_input::text) > 4000 THEN RETURN '{"ok":false,"refused":"bad_input"}'; END IF;
  v_reason := restricted_refusal(a, 'log_tool_call');
  IF v_reason IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'refused', v_reason); END IF;
  PERFORM restricted_record(a.agent_name, 'agent.' || p_tool, p_input, NULL);
  RETURN '{"ok":true}';
END $$;

DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace = 'public'::regnamespace
            AND (proname LIKE 'restricted\_%' OR proname = 'reserve_restricted_model_call') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.reserve_restricted_model_call(uuid, bigint, bigint, bigint) TO service_role;
GRANT USAGE ON SCHEMA public TO restricted_agent_test;
GRANT EXECUTE ON FUNCTION public.restricted_status(), public.restricted_heartbeat(text), public.restricted_claim_task(),
  public.restricted_save_result(bigint, text), public.restricted_log_tool_call(text, jsonb) TO restricted_agent_test;

-- Last check: PUBLIC grants reach every role, so ask what this role can really do.
DO $$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(what, ', ') INTO v_bad FROM (
    SELECT c.oid::regclass::text AS what FROM pg_class c
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','v','m','p','f')
       AND (has_table_privilege('restricted_agent_test', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
         OR has_any_column_privilege('restricted_agent_test', c.oid, 'SELECT,INSERT,UPDATE'))
    UNION ALL
    SELECT p.oid::regprocedure::text FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
       AND has_function_privilege('restricted_agent_test', p.oid, 'EXECUTE')
       AND p.proname NOT IN ('restricted_status','restricted_heartbeat','restricted_claim_task','restricted_save_result','restricted_log_tool_call')
    UNION ALL
    SELECT 'create in schema public' WHERE has_schema_privilege('restricted_agent_test', 'public', 'CREATE')
    UNION ALL
    SELECT 'member of ' || r.rolname FROM pg_roles r
     WHERE r.rolname <> 'restricted_agent_test' AND pg_has_role('restricted_agent_test', r.oid, 'MEMBER')
  ) x;
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'restricted_agent_test can also reach: %', v_bad; END IF;
END $$;

COMMIT;
