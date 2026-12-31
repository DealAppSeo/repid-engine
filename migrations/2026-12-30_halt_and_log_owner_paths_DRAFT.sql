-- DRAFT. The owner applies this; nothing runs it automatically. Safe to run again.
-- Rollback: migrations/rollback/DOWN_2026-12-30_halt_and_log_owner_paths_DRAFT.sql.
--
-- WHAT THIS CLOSES. A holder of the API's service key could clear the emergency halt and rewrite the
-- tool-call log, directly or by having the database do it with its owner's rights:
--   1. exec_sql and run_sql ran any SQL as the owner. Now they run as the caller, and only read.
--   2. service_role could change the halt row. Now it reads it.
--   3. service_role could change or delete log rows, and could choose a new row's time, which decides
--      its place in the hash chain. Now it adds rows, and the database sets id, time and hash. The row
--      counter could be wound back so that no new row was accepted. Now it only moves forward.
--   4. throughput_observe runs, as the owner, query text stored in throughput_declarations, and
--      service_role could write that text. Now it reads it.
--   5. The log refuses UPDATE, DELETE and TRUNCATE from everyone, its owner included.
--
-- WHAT THIS IS NOT. A program that logs in as the owner can still change the halt, and can drop the
-- trigger in (5). Such programs need their own restricted login; this file does not give them one.
-- It also does not change who may EXECUTE anything, or pin search_path on other owner functions: exec_sql
-- and run_sql stay callable by service_role, for reads. And it keeps rows from changing, not from missing:
-- a caller can skip logging, and two rows added at the same moment can chain from the same earlier row.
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
-- On a table it takes column grants too.
REVOKE ALL ON public.trinity_system_config, public.throughput_declarations FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.trinity_system_config, public.throughput_declarations TO service_role;

-- 3. Every column a caller supplies today; not id, created_at or previous_entry_hash.
REVOKE ALL ON public.tool_call_log FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.tool_call_log TO service_role;
GRANT INSERT (agent_name, tool_name, tool_input, tool_output_hash, repid_at_call, confidence_at_call,
              autonomy_tier, hitl_required, hitl_decision)
  ON public.tool_call_log TO service_role;
-- USAGE takes the next id. UPDATE would also allow setval, which can wind the counter back so that every new
-- row collides and none is logged.
REVOKE ALL ON SEQUENCE public.tool_call_log_id_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SEQUENCE public.tool_call_log_id_seq TO service_role;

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

-- Ask Postgres what every role can do now, by any route: its own grant, a grant to everyone, or a role it
-- inherits. Left out: superusers, built-in pg_ roles, and roles that can act as the tables' owner, which
-- this file cannot bind. Anything left over stops the file, and nothing is applied.
DO $$
DECLARE
  owner_oid oid := (SELECT relowner FROM pg_class WHERE oid = 'public.tool_call_log'::regclass);
  fills text[] := ARRAY['agent_name', 'tool_name', 'tool_input', 'tool_output_hash', 'repid_at_call', 'confidence_at_call',
                        'autonomy_tier', 'hitl_required', 'hitl_decision'];
  bad text;
BEGIN
  WITH r AS (
    SELECT oid, rolname::text AS name FROM pg_roles
     WHERE NOT rolsuper AND rolname !~ '^pg_' AND NOT pg_has_role(oid, owner_oid, 'MEMBER')
  ), t AS (
    SELECT oid, relname::text AS name FROM pg_class
     WHERE oid IN ('public.trinity_system_config'::regclass, 'public.throughput_declarations'::regclass, 'public.tool_call_log'::regclass)
  ), found AS (
    SELECT format('%s may %s %s', r.name, p, t.name) AS f
      FROM r CROSS JOIN t CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
     WHERE has_table_privilege(r.oid, t.oid, p)
    UNION ALL
    SELECT format('%s may %s %s.%s', r.name, p, t.name, a.attname)
      FROM r CROSS JOIN t CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'REFERENCES']) p
      JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
     WHERE has_column_privilege(r.oid, t.oid, a.attnum, p)
       AND NOT (p = 'INSERT' AND t.name = 'tool_call_log' AND a.attname = ANY (fills) AND pg_has_role(r.oid, 'service_role', 'USAGE'))
    UNION ALL
    SELECT format('%s may set the log row counter', r.name) FROM r
     WHERE has_sequence_privilege(r.oid, 'public.tool_call_log_id_seq', 'UPDATE')
    UNION ALL
    SELECT format('%s may create objects in schema public', r.name) FROM r
     WHERE has_schema_privilege(r.oid, 'public', 'CREATE') AND r.name IN ('service_role', 'anon', 'authenticated')
    UNION ALL
    SELECT format('%s can act as the owner', rolname) FROM pg_roles
     WHERE rolname IN ('service_role', 'anon', 'authenticated') AND pg_has_role(oid, owner_oid, 'MEMBER')
    UNION ALL
    SELECT format('%s may run %s', r.name, f.oid::regprocedure) FROM r CROSS JOIN pg_proc f
     WHERE f.pronamespace = 'public'::regnamespace AND f.proname IN ('exec_sql', 'run_sql')
       AND has_function_privilege(r.oid, f.oid, 'EXECUTE') AND NOT pg_has_role(r.oid, 'service_role', 'USAGE')
    UNION ALL
    SELECT format('%s runs as its owner', oid::regprocedure) FROM pg_proc
     WHERE pronamespace = 'public'::regnamespace AND proname IN ('exec_sql', 'run_sql') AND prosecdef
    UNION ALL
    SELECT 'the hash chain trigger is missing or off'
     WHERE NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.tool_call_log'::regclass
                         AND tgname = 'trg_audit_hash_chain' AND tgenabled IN ('O', 'A'))
  )
  SELECT string_agg(f, ', ') INTO bad FROM found;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'still open: %', bad;
  END IF;
END $$;

COMMIT;
