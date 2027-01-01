-- DRAFT, NOT APPLIED. Each fleet agent gets its own database identity, and can write only as itself.
--
-- Today all of them log in as the table owner, so no grant, policy or trigger can hold one of them, and a
-- row that says "trinity-x did this" proves nothing. Here each agent has a role with no login. It is
-- reached through the API with a signed token that names the role.
--
--   * It can write to no table. It writes through the fleet_* functions below, and they take the agent's
--     name from its role, never from an argument.
--   * It can read only the tables and columns the agent code reads.
--   * A task can be changed only by the agent that holds it.
--   * Claiming, finishing, creating work and saving artifacts stop while the emergency halt is on, in the
--     database itself. The halt row is locked while the write runs, so nothing commits after a halt has.
--   * Setting enabled = false, or changing credential_id, cuts an agent off at once. The agent's row is locked
--     while a write runs, so nothing of its commits after that either, not even a call already under way.
--
-- No direct SQL login, on purpose: any SQL login can read and write the pg_net queue, which is open to
-- everyone and holds the headers of outgoing web requests.
--
-- Applying this moves nobody. An agent uses it only once its service has a token and its row is enabled.
-- Run as the table owner, in one transaction. It stops, changing nothing, if a role already exists or one
-- could reach more than is listed here.
-- Undo: migrations/rollback/DOWN_2027-01-01_fleet_agent_logins_DRAFT.sql
BEGIN;

CREATE ROLE fleet_agent NOLOGIN NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

CREATE TABLE public.fleet_agents (
  role_name     name PRIMARY KEY,
  agent_name    text NOT NULL UNIQUE CHECK (agent_name ~ '^trinity-[a-z0-9]+$'),
  credential_id text UNIQUE,                    -- the token's jti; change it to cancel the token at once
  enabled       boolean NOT NULL DEFAULT false CHECK (NOT enabled OR credential_id IS NOT NULL)
);
ALTER TABLE public.fleet_agents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fleet_agents FROM PUBLIC, anon, authenticated, service_role;

DO $$
DECLARE a text; r text;
BEGIN
  FOREACH a IN ARRAY ARRAY['orch','w3c','shofet','torch','veritas','gcm','chesed','mel','apm','sophia','nexus','hdm'] LOOP
    r := 'fleet_trinity_' || a;
    EXECUTE format('CREATE ROLE %I NOLOGIN NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT', r);
    EXECUTE format('GRANT fleet_agent TO %I', r);
    EXECUTE format('GRANT %I TO authenticator', r);
    INSERT INTO public.fleet_agents (role_name, agent_name) VALUES (r, 'trinity-' || a);
  END LOOP;
END $$;

-- Who is calling. Inside an owner function current_user is the owner, but the role setting still names the
-- caller. Null when the role is unknown, switched off, or holds a token that has been replaced.
CREATE FUNCTION public.fleet_caller_or_null() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT agent_name FROM fleet_agents
   WHERE role_name = current_setting('role', true) AND enabled
     AND credential_id = nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'jti'
$$;

-- For a write. NOWAIT: when the row is being changed right now the call is refused, and since it never waits
-- here, it cannot deadlock with whoever is cutting the agent off.
CREATE FUNCTION public.fleet_caller() RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE me text;
BEGIN
  SELECT agent_name INTO me FROM fleet_agents
   WHERE role_name = current_setting('role', true) AND enabled
     AND credential_id = nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'jti'
     FOR SHARE NOWAIT;
  IF me IS NULL THEN RAISE EXCEPTION 'agent credential refused' USING ERRCODE = '42501'; END IF;
  RETURN me;
END $$;

-- The caller, if it may act now. A missing or unreadable halt row counts as halted. The halt comes first: a call
-- can wait there, and who is calling has to be checked after the wait.
CREATE FUNCTION public.fleet_acting_caller() RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_halt boolean;
BEGIN
  SELECT emergency_halt INTO v_halt FROM trinity_system_config WHERE id = 1 FOR SHARE;
  IF v_halt IS DISTINCT FROM false THEN RAISE EXCEPTION 'emergency halt' USING ERRCODE = '55000'; END IF;
  RETURN fleet_caller();
END $$;

-- Refuses a field the function does not handle, so a caller never believes something was saved when it was not.
CREATE FUNCTION public.fleet_only_keys(p jsonb, VARIADIC p_allowed text[]) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
DECLARE v_bad text;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'expected an object' USING ERRCODE = '22023'; END IF;
  SELECT string_agg(k, ', ') INTO v_bad FROM jsonb_object_keys(p) k WHERE k <> ALL (p_allowed);
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'not allowed: %', v_bad USING ERRCODE = '42501'; END IF;
END $$;

-- ---- Work ------------------------------------------------------------------------------------------------

-- The next task open to this agent: assigned to it, or to nobody.
CREATE FUNCTION public.fleet_claim_task(p_skip bigint[], p_types text[], p_max_claims integer)
RETURNS TABLE (id bigint, title text, description text, metadata jsonb, priority integer, task_type text, agent_assigned text,
               status text, claim_count integer, success_criteria text, requires_external_artifact boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
#variable_conflict use_column
DECLARE me text := fleet_acting_caller();
BEGIN
  RETURN QUERY
  UPDATE trinity_tasks t
     SET status = 'doing', claimed_by = me, claimed_at = now(), started_at = now(), claim_count = coalesce(t.claim_count, 0) + 1
   WHERE t.id = (
     SELECT c.id FROM trinity_tasks c
      WHERE (c.assigned_to = me OR (c.assigned_to IS NULL AND (c.agent_assigned = me OR c.agent_assigned IS NULL)))
        AND c.status IN ('pending', 'todo', 'assigned', 'pending_clarification')
        AND c.claimed_by IS NULL
        AND c.metadata->>'created_by_agent' IS DISTINCT FROM me -- Finished work is scored, so nobody does their own.
        AND (p_types IS NULL OR c.task_type IS NULL OR c.task_type = ANY (p_types))
        AND NOT (c.id = ANY (coalesce(p_skip, '{}')))
        AND coalesce(c.claim_count, 0) < least(p_max_claims, 100)
      ORDER BY c.priority DESC, c.created_at ASC LIMIT 1 FOR UPDATE SKIP LOCKED)
  RETURNING t.id, t.title, t.description, t.metadata, t.priority, t.task_type, t.agent_assigned::text, t.status::text,
            t.claim_count, t.success_criteria, t.requires_external_artifact;
END $$;

-- Why nothing was claimable: counts only.
CREATE FUNCTION public.fleet_idle_reasons(p_skip bigint[], p_types text[], p_max_claims integer)
RETURNS TABLE (reason text, n integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE me text := fleet_caller_or_null();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'agent credential refused' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  SELECT r.why, count(*)::int FROM (
    SELECT CASE
      WHEN c.claimed_by IS NOT NULL THEN 'claimed_by_set'
      WHEN NOT coalesce(c.assigned_to = me OR (c.assigned_to IS NULL AND (c.agent_assigned = me OR c.agent_assigned IS NULL)), false) THEN 'assigned_elsewhere'
      WHEN c.metadata->>'created_by_agent' = me THEN 'own_task'
      WHEN coalesce(c.claim_count, 0) >= p_max_claims THEN 'claim_cap'
      WHEN NOT (p_types IS NULL OR c.task_type IS NULL OR c.task_type = ANY (p_types)) THEN 'type_filtered'
      WHEN c.id = ANY (coalesce(p_skip, '{}')) THEN 'blacklisted'
      ELSE 'claimable' END AS why
    FROM trinity_tasks c WHERE c.status IN ('pending', 'todo', 'assigned', 'pending_clarification')) r
  GROUP BY r.why ORDER BY 2 DESC;
END $$;

-- Changes a task this agent holds. Returns false when it does not hold it. It can let go of a task, never
-- hand it to someone. 'verified' is not one of its choices, and a verified task is closed to it.
-- Letting go is allowed during a halt; nothing else is, so then a reason given for it is replaced by a fixed one.
-- In the metadata it can set only the fields listed here, which say how it got its result. Everything else there
-- stays as it was: the engine trusts it to decide who may review a claim, which answer is right and what was already
-- scored. Anything else an agent sends is dropped, so a new result field has to be added here first.
-- substance_gate_event_id is left out on purpose: it makes the engine skip scoring and peer review, and agents report
-- those records themselves. The record still names its task.
-- A task can be let go only to be redone or given up. Once finished it is closed to the agent: the engine scores what is
-- there, for whoever holds it.
CREATE FUNCTION public.fleet_update_task(p_id bigint, p_patch jsonb, p_if_status text DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE
  me text; v_running boolean;
  v_own constant text[] := ARRAY['provider', 'provider_used', 'model_used', 'lessons_arm', 'lessons_sha256_prefix', 'quote_gate',
    'substance_gate_failure', 'substance_gate_reasoning', 'substance_gate_outcome', 'declared_not_checked',
    'peer_verify', 'peer_verify_verdict', 'peer_verify_timeout_reason', 'low_certainty', 'delivery'];
BEGIN
  IF p_patch->>'status' = 'pending' AND p_patch ? 'claimed_by' AND p_patch - ARRAY['status', 'claimed_by', 'claimed_at', 'result'] = '{}' THEN
    SELECT emergency_halt IS FALSE INTO v_running FROM trinity_system_config WHERE id = 1 FOR SHARE;
    me := fleet_caller();
    IF v_running IS NOT TRUE AND p_patch ? 'result' THEN p_patch := p_patch || '{"result": "[RELEASED] during the emergency halt"}'; END IF;
  ELSE
    me := fleet_acting_caller();
  END IF;
  PERFORM fleet_only_keys(p_patch, 'status', 'result', 'completed_at', 'claimed_by', 'claimed_at', 'metadata', 'artifact_url',
    'belief', 'disbelief', 'uncertainty', 'verification_result');
  IF p_patch->>'claimed_by' IS NOT NULL OR p_patch->>'claimed_at' IS NOT NULL OR (p_patch ? 'claimed_by') <> (p_patch ? 'claimed_at') THEN
    RAISE EXCEPTION 'a claim can only be let go' USING ERRCODE = '42501';
  END IF;
  IF p_patch ? 'claimed_by' AND coalesce(p_patch->>'status', '') NOT IN ('pending', 'pending_clarification', 'failed') THEN
    RAISE EXCEPTION 'finished work stays with the agent that did it' USING ERRCODE = '42501';
  END IF;
  IF p_patch ? 'status' AND coalesce(p_patch->>'status', '') NOT IN
     ('pending', 'done', 'failed', 'pending_clarification', 'shadow_reject', 'not_checked', 'needs_artifact') THEN
    RAISE EXCEPTION 'status not allowed' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_patch->'metadata') NOT IN ('object', 'null') THEN RAISE EXCEPTION 'metadata must be an object' USING ERRCODE = '22023'; END IF;
  UPDATE trinity_tasks t SET
    status              = CASE WHEN p_patch ? 'status' THEN p_patch->>'status' ELSE t.status END,
    result              = CASE WHEN p_patch ? 'result' THEN p_patch->>'result' ELSE t.result END,
    completed_at        = CASE WHEN p_patch ? 'completed_at' THEN (p_patch->>'completed_at')::timestamptz ELSE t.completed_at END,
    claimed_by          = CASE WHEN p_patch ? 'claimed_by' THEN NULL ELSE t.claimed_by END,
    claimed_at          = CASE WHEN p_patch ? 'claimed_by' THEN NULL ELSE t.claimed_at END,
    metadata            = CASE WHEN jsonb_typeof(p_patch->'metadata') = 'object' THEN
                            CASE WHEN jsonb_typeof(t.metadata) = 'object' THEN t.metadata ELSE '{}' END || coalesce(
                            (SELECT jsonb_object_agg(k.key, k.value) FROM jsonb_each(p_patch->'metadata') k WHERE k.key = ANY (v_own)), '{}')
                          ELSE t.metadata END,
    artifact_url        = CASE WHEN p_patch ? 'artifact_url' THEN p_patch->>'artifact_url' ELSE t.artifact_url END,
    belief              = CASE WHEN p_patch ? 'belief' THEN (p_patch->>'belief')::numeric ELSE t.belief END,
    disbelief           = CASE WHEN p_patch ? 'disbelief' THEN (p_patch->>'disbelief')::numeric ELSE t.disbelief END,
    uncertainty         = CASE WHEN p_patch ? 'uncertainty' THEN (p_patch->>'uncertainty')::numeric ELSE t.uncertainty END,
    verification_result = CASE WHEN p_patch ? 'verification_result' THEN p_patch->>'verification_result' ELSE t.verification_result END
  WHERE t.id = p_id AND t.claimed_by = me AND t.status NOT IN ('done', 'shadow_reject', 'verified') AND (p_if_status IS NULL OR t.status = p_if_status);
  RETURN FOUND;
END $$;

-- New work for the queue. The creator recorded on it is always the caller. Of the metadata it keeps the notes agents
-- use, listed here, and drops the rest: the engine acts on other fields, such as who gets the score.
-- A task with a case_id is never scored, so that is allowed once per due slot of a repeating task, for whoever that is for.
CREATE FUNCTION public.fleet_create_task(p jsonb) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE me text := fleet_acting_caller(); v_id bigint; v_meta jsonb := coalesce(nullif(p->'metadata', 'null'), '{}');
BEGIN
  PERFORM fleet_only_keys(p, 'title', 'description', 'task_type', 'assigned_to', 'priority', 'status', 'is_evergreen', 'parent_task_id',
    'success_criteria', 'max_duration_minutes', 'metadata');
  IF coalesce(p->>'status', 'pending') <> 'pending' OR coalesce((p->>'is_evergreen')::boolean, false) THEN
    RAISE EXCEPTION 'a new task starts pending and does not repeat' USING ERRCODE = '42501';
  END IF;
  IF p->>'assigned_to' = me THEN RAISE EXCEPTION 'an agent cannot do a task it created' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(v_meta) <> 'object' THEN RAISE EXCEPTION 'metadata must be an object' USING ERRCODE = '22023'; END IF;
  SELECT coalesce(jsonb_object_agg(k.key, k.value), '{}') || jsonb_build_object('created_by_agent', me) INTO v_meta FROM jsonb_each(v_meta) k
    WHERE k.key IN ('case_pool', 'case_id', 'case_category', 'ab', 'ab_arm', 'ab_experiment', 'spawned_from_evergreen', 'spawned_at', 'spawner_agent', 'spawner_phase',
      'parent_task_id', 'handoff', 'disputed_task_id', 'disputed_agent', 'test_tier', 'test_source', 'external_party_id', 'external_party_aware', 'adversarial_planted',
      'brain_provenance', 'patent_eligible', 'patent_classes', 'provenance_notes', 'provenance_tagged_at');
  IF v_meta ? 'case_id' THEN
    PERFORM 1 FROM trinity_tasks t WHERE t.id = (p->>'parent_task_id')::bigint AND t.is_evergreen AND t.metadata->'case_pool' = v_meta->'case_pool'
      AND t.assigned_to IS NOT DISTINCT FROM p->>'assigned_to' AND t.last_spawned_at > now() - interval '5 minutes' FOR UPDATE;
    IF NOT FOUND OR EXISTS (SELECT 1 FROM trinity_tasks c JOIN trinity_tasks t ON t.id = c.parent_task_id
                            WHERE t.id = (p->>'parent_task_id')::bigint AND c.created_at >= t.last_spawned_at) THEN
      RAISE EXCEPTION 'a known-answer task comes only from a repeating one that is due' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF v_meta ? 'spawner_agent' THEN v_meta := v_meta || jsonb_build_object('spawner_agent', me); END IF;
  INSERT INTO trinity_tasks (title, description, task_type, assigned_to, priority, status, is_evergreen, parent_task_id, success_criteria, max_duration_minutes, metadata)
  VALUES (p->>'title', p->>'description', p->>'task_type', p->>'assigned_to', coalesce((p->>'priority')::int, 5), 'pending', false,
    (p->>'parent_task_id')::bigint, p->>'success_criteria', (p->>'max_duration_minutes')::int, v_meta)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- Takes one due slot of a repeating task. The database decides whether it is due.
CREATE FUNCTION public.fleet_take_repeat_slot(p_id bigint, p_last timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
BEGIN
  PERFORM fleet_acting_caller();
  UPDATE trinity_tasks SET last_spawned_at = now()
   WHERE id = p_id AND is_evergreen AND recurring_minutes IS NOT NULL
     -- The API shows milliseconds to some clients, the row holds microseconds.
     AND date_trunc('milliseconds', last_spawned_at) IS NOT DISTINCT FROM date_trunc('milliseconds', p_last)
     AND (last_spawned_at IS NULL OR last_spawned_at <= now() - make_interval(mins => recurring_minutes));
  RETURN FOUND;
END $$;

-- Puts a task back in the queue when whoever holds it has had it for over an hour. The one way to touch
-- another agent's task. It cannot be finished, edited or taken this way, and who did it is recorded.
CREATE FUNCTION public.fleet_release_stale_task(p_id bigint) RETURNS TABLE (id bigint, claim_count integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
#variable_conflict use_column
DECLARE me text := fleet_acting_caller();
BEGIN
  RETURN QUERY
  UPDATE trinity_tasks t
     SET status = 'pending', claimed_by = NULL, claimed_at = NULL,
         claim_count = CASE WHEN t.status = 'doing' THEN greatest(coalesce(t.claim_count, 0) - 1, 0) ELSE coalesce(t.claim_count, 0) END,
         metadata = CASE WHEN jsonb_typeof(t.metadata) = 'object' THEN t.metadata ELSE '{}' END || jsonb_build_object(
           'reap_count', coalesce(CASE WHEN t.metadata->>'reap_count' ~ '^\d{1,8}$' THEN (t.metadata->>'reap_count')::int END, 0) + 1,
           'last_reaped_at', now(), 'last_reaped_by', me)
   WHERE t.id = p_id AND t.status IN ('doing', 'in_progress') AND t.claimed_at < now() - interval '1 hour'
  RETURNING t.id, t.claim_count;
END $$;

-- The claim to be judged, for an agent that holds the review task for it. agent_assigned is what makes it a real
-- one: the engine sets it, and no agent can.
CREATE FUNCTION public.fleet_open_review(p_queue_id bigint, p_lease_minutes integer)
RETURNS TABLE (id bigint, claim_text text, certainty_at_claim double precision, source_agent_id uuid, verification_status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
#variable_conflict use_column
DECLARE me text := fleet_acting_caller(); v_panel boolean;
BEGIN
  SELECT coalesce(t.metadata->>'panel' = 'blind_2of3', false) INTO v_panel FROM trinity_tasks t
   WHERE t.claimed_by = me AND t.status = 'doing' AND t.task_type = 'peer_verify' AND t.agent_assigned = me
     AND t.metadata->>'peer_verification_queue_id' = p_queue_id::text LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'not your review' USING ERRCODE = '42501'; END IF;
  IF v_panel THEN -- A panel has no single owner, so it takes no claim.
    RETURN QUERY SELECT q.id, q.claim_text, q.certainty_at_claim, q.source_agent_id, q.verification_status FROM peer_verification_queue q
     WHERE q.id = p_queue_id AND q.verification_status IN ('pending', 'in_review');
  ELSE
    RETURN QUERY UPDATE peer_verification_queue q SET verification_status = 'in_review', claimed_at = now()
     WHERE q.id = p_queue_id AND (q.verification_status = 'pending' OR (q.verification_status = 'in_review'
       AND q.claimed_at < now() - make_interval(mins => greatest(p_lease_minutes, 5))))
    RETURNING q.id, q.claim_text, q.certainty_at_claim, q.source_agent_id, q.verification_status;
  END IF;
END $$;

CREATE FUNCTION public.fleet_save_artifact(p jsonb) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE me text := fleet_acting_caller(); v_id bigint;
BEGIN
  PERFORM fleet_only_keys(p, 'task_id', 'title', 'artifact_type', 'content', 'content_preview', 'created_at', 'creator_agent', 'agent', 'status');
  IF NOT EXISTS (SELECT 1 FROM trinity_tasks WHERE id::text = p->>'task_id' AND claimed_by = me) THEN
    RAISE EXCEPTION 'that task is not yours' USING ERRCODE = '42501';
  END IF;
  INSERT INTO trinity_artifacts (task_id, agent, creator_agent, artifact_type, title, content, content_preview, status)
  VALUES (p->>'task_id', me, me, coalesce(p->>'artifact_type', 'markdown'), p->>'title', p->>'content', left(coalesce(p->>'content', p->>'content_preview'), 5000), 'created')
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- ---- Saying how it is doing. Allowed during a halt, so a halted agent still shows as alive. ----------------

CREATE FUNCTION public.fleet_heartbeat(p_status text, p_task_summary text, p_tier text, p_tasks_completed integer, p_loop_count bigint,
  p_current_task_id bigint, p_tasks_failed integer, p_version text, p_service_id text, p_config jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE me text := fleet_caller();
BEGIN
  INSERT INTO trinity_agent_registry (agent_name, status, last_active, current_tier, tasks_completed, current_task_summary)
  VALUES (me, p_status, now(), p_tier, p_tasks_completed, p_task_summary)
  ON CONFLICT (agent_name) DO UPDATE SET status = excluded.status, last_active = excluded.last_active, current_tier = excluded.current_tier,
    tasks_completed = excluded.tasks_completed, current_task_summary = excluded.current_task_summary;
  INSERT INTO agent_heartbeat (agent_name, status, last_ping, loop_count, current_task_id, tasks_completed_session, tasks_failed_session, code_version, railway_service_id)
  VALUES (me, p_status, now(), p_loop_count, p_current_task_id, p_tasks_completed, p_tasks_failed, p_version, p_service_id)
  ON CONFLICT (agent_name) DO UPDATE SET status = excluded.status, last_ping = excluded.last_ping, loop_count = excluded.loop_count,
    current_task_id = excluded.current_task_id, tasks_completed_session = excluded.tasks_completed_session,
    tasks_failed_session = excluded.tasks_failed_session, code_version = excluded.code_version, railway_service_id = excluded.railway_service_id;
  INSERT INTO trinity_heartbeat (agent, status, last_seen, version, current_task_summary, config)
  VALUES (me, p_status, now(), p_version, p_task_summary, p_config)
  ON CONFLICT (agent) DO UPDATE SET status = excluded.status, last_seen = excluded.last_seen, version = excluded.version,
    current_task_summary = excluded.current_task_summary, config = excluded.config;
END $$;

CREATE FUNCTION public.fleet_save_settings(p_system_prompt text, p_directive_source text, p_suggested_prompt text, p_suggestion_status text,
  p_suggestion_source text, p_repid_proof text, p_dbt_metadata jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE me text := fleet_caller();
BEGIN
  UPDATE trinity_agent_registry SET system_prompt = p_system_prompt, directive_source = p_directive_source, suggested_prompt = p_suggested_prompt,
    repid_proof = p_repid_proof, dbt_metadata = p_dbt_metadata WHERE agent_name = me;
END $$;

-- A log line, a request for a person, or an escalation. Always in the caller's own name.
CREATE FUNCTION public.fleet_report(p_kind text, p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE me text := fleet_caller();
BEGIN
  IF p_kind = 'log' THEN
    PERFORM fleet_only_keys(p, 'agent', 'action', 'message', 'metadata', 'created_at');
    INSERT INTO trinity_agent_logs (agent, action, message, metadata) VALUES (me, p->>'action', left(p->>'message', 5000), p->'metadata');
  ELSIF p_kind = 'ask_person' THEN
    PERFORM fleet_only_keys(p, 'task_id', 'agent_id', 'status', 'reason', 'context', 'requested_at');
    INSERT INTO trinity_hitl_requests (task_id, agent_id, status, reason, context, requested_at)
    VALUES ((p->>'task_id')::bigint, me, 'pending', p->>'reason', p->'context', now());
  ELSIF p_kind = 'escalate' THEN
    PERFORM fleet_only_keys(p, 'from_agent', 'blocker', 'status', 'severity', 'escalation_path', 'created_at');
    INSERT INTO escalation_log (from_agent, blocker, status, severity, escalation_path)
    VALUES (me, p->>'blocker', 'sean_needed', coalesce(p->>'severity', 'high'), me || ' -> Contract Escalation');
  ELSE
    RAISE EXCEPTION 'unknown kind' USING ERRCODE = '22023';
  END IF;
END $$;

CREATE FUNCTION public.fleet_log_tool_call(p_tool text, p_input jsonb, p_output_hash text, p_repid integer, p_confidence numeric,
  p_autonomy_tier text, p_hitl_required boolean, p_hitl_decision text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE me text := fleet_caller();
BEGIN
  INSERT INTO tool_call_log (agent_name, tool_name, tool_input, tool_output_hash, repid_at_call, confidence_at_call, autonomy_tier, hitl_required, hitl_decision)
  VALUES (me, p_tool, p_input, p_output_hash, p_repid, p_confidence, p_autonomy_tier, coalesce(p_hitl_required, false), p_hitl_decision);
END $$;

-- ---- Rights ----------------------------------------------------------------------------------------------

DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'fleet\_%' LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f);
    IF f::text !~ '^(fleet_caller|fleet_acting_caller|fleet_only_keys)\(' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO fleet_agent', f);
    END IF;
  END LOOP;
END $$;
GRANT USAGE ON SCHEMA public TO fleet_agent;

GRANT SELECT ON public.trinity_tasks, public.trinity_artifacts, public.trinity_agent_registry, public.trinity_heartbeat, public.agent_health_probes TO fleet_agent;
GRANT SELECT (id, emergency_halt) ON public.trinity_system_config TO fleet_agent;
GRANT SELECT (agent_name, enabled) ON public.agent_controls TO fleet_agent;
GRANT SELECT (agent_id, delta, created_at) ON public.repid_score_events TO fleet_agent;
GRANT SELECT (key, value, updated_at) ON public.trinity_kv_store TO fleet_agent;
GRANT SELECT (id, status, requested_at) ON public.trinity_hitl_requests TO fleet_agent;
GRANT SELECT (ground_truth_is_hallucination, hal_vetoed, was_caught, false_positive, created_at) ON public.hal_runner_results TO fleet_agent;
-- Not the expected answers: the agents are the ones being tested.
GRANT SELECT (id, source, prompt_text, category) ON public.hal_test_cases TO fleet_agent;

-- The restrictive policy is the one that cuts off a cancelled token and keeps private keys private: some of these
-- tables also have a policy that lets every role read, and that would win over a narrower ordinary one.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['trinity_tasks','trinity_artifacts','trinity_agent_registry','trinity_heartbeat','agent_health_probes','trinity_system_config',
      'agent_controls','repid_score_events','trinity_kv_store','trinity_hitl_requests','hal_runner_results','hal_test_cases'] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = format('public.%I', t)::regclass) THEN
      RAISE EXCEPTION 'row security is off on %', t;
    END IF;
    EXECUTE format('CREATE POLICY fleet_agent_enrolled ON public.%I AS RESTRICTIVE FOR ALL TO fleet_agent USING ((SELECT public.fleet_caller_or_null()) IS NOT NULL AND %s)', t,
      CASE t WHEN 'trinity_kv_store' THEN $q$key LIKE 'receipt\_indexer\_cursor:%'$q$ ELSE 'true' END);
    EXECUTE format('CREATE POLICY fleet_agent_read ON public.%I FOR SELECT TO fleet_agent USING (true)', t);
  END LOOP;
END $$;

-- Last check: PUBLIC grants reach every role, so ask what each of these can really do.
DO $$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(DISTINCT what, ', ') INTO v_bad FROM (SELECT rolname FROM pg_roles WHERE rolname = 'fleet_agent' OR rolname LIKE 'fleet\_trinity\_%') g, LATERAL (
    SELECT 'write to ' || c.oid::regclass AS what FROM pg_class c
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','v','m','p','f')
       AND (has_table_privilege(g.rolname, c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE') OR has_any_column_privilege(g.rolname, c.oid, 'INSERT,UPDATE'))
    UNION ALL
    SELECT 'read ' || c.oid::regclass FROM pg_class c
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','v','m','p','f') AND has_any_column_privilege(g.rolname, c.oid, 'SELECT')
       AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'fleet_agent_enrolled')
    UNION ALL
    SELECT 'run ' || p.oid::regprocedure FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef AND has_function_privilege(g.rolname, p.oid, 'EXECUTE')
       AND (p.proname NOT LIKE 'fleet\_%' OR p.proname IN ('fleet_caller', 'fleet_acting_caller'))
    UNION ALL
    SELECT 'create in schema public' WHERE has_schema_privilege(g.rolname, 'public', 'CREATE')
    UNION ALL
    SELECT 'act as ' || r.rolname FROM pg_roles r WHERE r.rolname NOT IN (g.rolname, 'fleet_agent') AND pg_has_role(g.rolname, r.oid, 'MEMBER')
  ) x;
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'an agent role could also: %', v_bad; END IF;
END $$;

COMMIT;
