-- DOWN_2026-11-28_agent_service_stats_DRAFT.sql
--
-- Undoes 2026-11-28_agent_service_stats_DRAFT.sql: removes the trigger and its two functions, and
-- puts the three track-record columns back to what they were on every listing before it
-- (0 / 0 / NULL, measured on production 2026-11-28).
--
-- It touches no contract and no payment. After it, every seller reads as having no track record
-- again, which is the state the forward migration exists to fix. Safe to run twice.

BEGIN;

DROP TRIGGER IF EXISTS trg_service_contracts_service_stats ON public.service_contracts;
DROP FUNCTION IF EXISTS public.trg_refresh_agent_service_stats();
DROP FUNCTION IF EXISTS public.refresh_agent_service_stats(uuid);

UPDATE public.agent_services
   SET total_fulfilled = 0, total_satisfied = 0, avg_satisfaction = NULL
 WHERE total_fulfilled <> 0 OR total_satisfied <> 0 OR avg_satisfaction IS NOT NULL;

COMMIT;
