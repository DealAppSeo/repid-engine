-- DRAFT. The owner applies this; nothing runs it automatically. Safe to run again.
-- Rollback: migrations/rollback/DOWN_2026-12-30_halt_and_log_owner_paths_DRAFT.sql.
--
-- WHAT THIS CLOSES. A holder of the API's service key could clear the emergency halt and rewrite the
-- tool-call log, directly or by having the database do it with its owner's rights:
--   1. exec_sql and run_sql ran any SQL as the owner. Now they run as the caller, and only read.
--   2. service_role could change the halt row. Now it reads it.
--   3. service_role could change or delete log rows, and could choose a new row's time, which decides
--      its place in the hash chain. Now it adds rows, and the database sets id, time and hash.
--   4. throughput_observe runs, as the owner, query text stored in throughput_declarations, and
--      service_role could write that text. Now it reads it.
--   5. The log refuses UPDATE, DELETE and TRUNCATE from everyone, its owner included.
--
-- WHAT THIS IS NOT. A program that logs in as the owner can still change the halt, and can drop the
-- trigger in (5). Such programs need their own restricted login; this file does not give them one.
-- It also does not change who may EXECUTE anything, or pin search_path on other owner functions.
--
-- WHAT MAY BREAK. Anything that writes or changes tables through exec_sql or run_sql: it now gets
-- {"success": false, "error": "... read-only transaction"}. The callers in this repository's src and
-- scripts only read. Callers in other repositories were found by search and not checked.
-- Both functions leave the rest of the calling transaction read-only. Over the API that is one request.
--
-- Tested by tests/halt-and-log-owner-paths.test.ts, which applies this to a throwaway database.

BEGIN;

-- 1. A session cannot turn writes back on once its transaction has run a query, and by the time the
-- caller's text runs, one has.
CREATE OR REPLACE FUNCTION public.exec_sql(query text)
RETURNS json
LANGUAGE plpgsql
SECURITY INVOKER
AS $function$
DECLARE
  result json;
BEGIN
  PERFORM set_config('transaction_read_only', 'on', true);
  IF LOWER(TRIM(query)) LIKE 'select%' THEN
    EXECUTE 'SELECT json_agg(t) FROM (' || query || ') t' INTO result;
    RETURN COALESCE(result, '[]'::json);
  END IF;
  EXECUTE query;
  RETURN json_build_object('success', true);
EXCEPTION WHEN OTHERS THEN
  RETURN json_build_object('success', false, 'error', SQLERRM);
END;
$function$;
ALTER FUNCTION public.run_sql(text) SECURITY INVOKER;

-- 2 and 4. Readable, not writable. REVOKE ALL also takes TRUNCATE, TRIGGER and REFERENCES.
REVOKE ALL ON public.trinity_system_config, public.throughput_declarations FROM service_role;
GRANT SELECT ON public.trinity_system_config, public.throughput_declarations TO service_role;

-- 3. Every column a caller supplies today; not id, created_at or previous_entry_hash.
REVOKE ALL ON public.tool_call_log FROM service_role;
GRANT SELECT ON public.tool_call_log TO service_role;
GRANT INSERT (agent_name, tool_name, tool_input, tool_output_hash, repid_at_call, confidence_at_call,
              autonomy_tier, hitl_required, hitl_decision)
  ON public.tool_call_log TO service_role;

-- 5.
CREATE OR REPLACE FUNCTION public.fn_refuse_change_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  RAISE EXCEPTION '% is append-only: % refused', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_refuse_change_append_only() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_append_only ON public.tool_call_log;
CREATE TRIGGER trg_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON public.tool_call_log
  FOR EACH STATEMENT EXECUTE FUNCTION public.fn_refuse_change_append_only();
-- ALWAYS: also fires for a session that sets session_replication_role to skip triggers.
ALTER TABLE public.tool_call_log ENABLE ALWAYS TRIGGER trg_append_only;

-- Ask Postgres what the API roles can do now. Anything left over stops the file, and nothing is applied.
DO $$
DECLARE
  bad text;
BEGIN
  SELECT string_agg(format('%s may %s %s', r, p, t), ', ') INTO bad
    FROM unnest(ARRAY['service_role', 'anon', 'authenticated']) r
    JOIN pg_roles ON rolname = r
    CROSS JOIN unnest(ARRAY['trinity_system_config', 'throughput_declarations', 'tool_call_log']) t
    CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'TRIGGER']) p
   WHERE has_table_privilege(r, 'public.' || t, p)
      OR (p IN ('INSERT', 'UPDATE') AND NOT (t = 'tool_call_log' AND p = 'INSERT') AND has_any_column_privilege(r, 'public.' || t, p));
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'still open: %', bad;
  END IF;
  SELECT string_agg(proname, ', ') INTO bad FROM pg_proc
   WHERE pronamespace = 'public'::regnamespace AND proname IN ('exec_sql', 'run_sql') AND prosecdef;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'still runs as its owner: %', bad;
  END IF;
END $$;

COMMIT;
