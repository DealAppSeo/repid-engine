-- Undoes 2026-12-30_restricted_test_agent_DRAFT.sql. Run as the table owner.
-- Stops the agent first. Keeps every task, artifact and log row the agent wrote; drops its limits and counts.
-- Before running, move any task it still holds: status 'doing' with claimed_by set to its name.
BEGIN;
UPDATE public.restricted_agents SET enabled = false;
REVOKE restricted_agent_test FROM authenticator;
DROP FUNCTION public.restricted_status();
DROP FUNCTION public.restricted_heartbeat(text);
DROP FUNCTION public.restricted_claim_task();
DROP FUNCTION public.restricted_save_result(bigint, text);
DROP FUNCTION public.restricted_log_tool_call(text, jsonb);
DROP FUNCTION public.restricted_refusal(public.restricted_agents, text);
DROP FUNCTION public.restricted_record(text, text, jsonb, text);
DROP FUNCTION public.restricted_caller();
DROP FUNCTION public.reserve_restricted_model_call(uuid, bigint, bigint, bigint);
DROP FUNCTION public.restricted_take(text, text, bigint, bigint);
DROP TABLE public.restricted_agent_usage;
DROP TABLE public.restricted_agents;
REVOKE USAGE ON SCHEMA public FROM restricted_agent_test;
DROP ROLE restricted_agent_test;
COMMIT;
