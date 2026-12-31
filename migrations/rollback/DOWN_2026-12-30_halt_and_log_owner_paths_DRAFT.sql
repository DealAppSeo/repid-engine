-- DRAFT rollback for migrations/2026-12-30_halt_and_log_owner_paths_DRAFT.sql. The owner applies it;
-- nothing runs it automatically.
--
-- LAST RESORT: THIS REOPENS THE HOLES. Afterwards the service key can again clear the halt, rewrite the log
-- and run any SQL as the owner. Changes no data.
-- If something breaks, first stop the agents and leave the file in place. Then grant back only the one right
-- that the broken caller needs, by name. Run this whole file only with every agent stopped.

BEGIN;

CREATE OR REPLACE FUNCTION public.exec_sql(query text)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
DECLARE
  result json;
  is_select boolean;
BEGIN
  is_select := (LOWER(TRIM(query)) LIKE 'select%');
  IF is_select THEN
    EXECUTE 'SELECT json_agg(t) FROM (' || query || ') t' INTO result;
    RETURN COALESCE(result, '[]'::json);
  ELSE
    EXECUTE query;
    RETURN json_build_object('success', true);
  END IF;
EXCEPTION WHEN OTHERS THEN
  RETURN json_build_object('success', false, 'error', SQLERRM);
END;
$function$;
ALTER FUNCTION public.run_sql(text) SECURITY DEFINER;

GRANT ALL ON public.trinity_system_config, public.throughput_declarations, public.tool_call_log TO service_role;
GRANT ALL ON SEQUENCE public.tool_call_log_id_seq TO service_role;

DROP TRIGGER IF EXISTS trg_append_only ON public.tool_call_log;
DROP FUNCTION IF EXISTS public.fn_refuse_change_append_only();

COMMIT;
