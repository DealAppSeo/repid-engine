-- 2026-11-28_agent_service_stats_DRAFT.sql
--
-- DRAFT. NOT APPLIED. The owner applies it by hand (CLAUDE_RULES r6); nothing in this repo runs it.
--
-- WHAT IS WRONG TODAY. `agent_services` has three track-record columns, `total_fulfilled`,
-- `total_satisfied` and `avg_satisfaction`. They were created with defaults in
-- supabase/migrations/20260516000001_phase2_9_agent_services.sql and nothing has ever written
-- them: no code path and no trigger. On production (2026-11-28) all three are 0 / 0 / NULL on every
-- listing, while `service_contracts` holds 221 delivered and 109 settled non-simulated contracts.
-- Three readers trust those columns (src/routes/v1/market-discover.ts, src/routes/v1/negotiation.ts,
-- src/repid/selection-score.ts), so every seller is ranked as having no track record.
--
-- WHAT THIS DOES. It makes the three columns a COUNT OF ROWS, recomputed from `service_contracts`
-- each time a contract of that listing changes, and fills them in once for the history.
--   total_fulfilled   contracts of the listing that were delivered (`fulfilled_at` is set)
--   total_satisfied   contracts of the listing that settled (`status = 'settled'`)
--   avg_satisfaction  the mean `buyer_satisfaction_score` of those settled contracts, NULL if none
-- Simulated contracts are left out of all three: a contract whose `payload` or `metadata` carries a
-- truthy top-level `is_simulated`, or whose linked `x402_settlements` row is simulated. A test batch
-- must not become a seller's track record. (The engine's own check also looks inside nested
-- objects; this one reads the top level only.)
--
-- WHY RECOMPUTE AND NOT ADD ONE. A counter that is incremented drifts the first time a write is
-- missed or repeated, and then nothing can tell. A recount is always equal to the rows it counts,
-- repairs itself on the next write, and makes the history fill-in and the live path the same code.
--
-- WHAT IT CANNOT BREAK. The trigger runs AFTER the contract row is written and swallows its own
-- errors with a WARNING, so a failed recount can never refuse a contract step or a payment.
-- The only cost of a failure is a stale number until the next write to that listing.
--
-- SIDE EFFECTS. A recount that changes a listing's numbers updates that `agent_services` row, so its
-- `updated_at` moves, and the existing price-band trigger re-checks the listing's price (0 listings
-- were outside their band on 2026-11-28). A recount that changes nothing writes nothing.
-- Once applied, the selection score stops treating every seller as new: sellers with delivered
-- work rank above sellers with none. That is the intended effect and it is a visible change.
--
-- Safe to run twice. Rollback: migrations/rollback/DOWN_2026-11-28_agent_service_stats_DRAFT.sql

BEGIN;

CREATE OR REPLACE FUNCTION public.refresh_agent_service_stats(p_service_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.agent_services s
     SET total_fulfilled  = z.fulfilled,
         total_satisfied  = z.satisfied,
         avg_satisfaction = z.avg_sat
    FROM (
      SELECT count(*) FILTER (WHERE c.fulfilled_at IS NOT NULL)                              AS fulfilled,
             count(*) FILTER (WHERE c.status = 'settled')                                    AS satisfied,
             round(avg(c.buyer_satisfaction_score) FILTER (WHERE c.status = 'settled'), 4)   AS avg_sat
        FROM public.service_contracts c
        LEFT JOIN public.x402_settlements x ON x.id = c.x402_payment_id
       WHERE c.service_id = p_service_id
         AND lower(coalesce(c.payload  ->> 'is_simulated', '')) NOT IN ('true', '1', 'yes', 't')
         AND lower(coalesce(c.metadata ->> 'is_simulated', '')) NOT IN ('true', '1', 'yes', 't')
         AND NOT coalesce(x.is_simulated, false)
    ) z
   WHERE s.id = p_service_id
     AND (s.total_fulfilled, s.total_satisfied, s.avg_satisfaction)
         IS DISTINCT FROM (z.fulfilled, z.satisfied, z.avg_sat);
$$;

CREATE OR REPLACE FUNCTION public.trg_refresh_agent_service_stats()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  BEGIN
    PERFORM public.refresh_agent_service_stats(NEW.service_id);
    IF TG_OP = 'UPDATE' AND OLD.service_id IS DISTINCT FROM NEW.service_id THEN
      PERFORM public.refresh_agent_service_stats(OLD.service_id);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    -- Never refuse a contract step because a derived number could not be recounted.
    RAISE WARNING 'agent_service_stats: recount failed for listing % (contract %): %', NEW.service_id, NEW.id, SQLERRM;
  END;
  RETURN NULL;
END;
$$;

-- Both run with their owner's rights, so nobody but the engine's role may call them directly.
-- (A trigger fires whatever the caller may execute.)
REVOKE ALL ON FUNCTION public.refresh_agent_service_stats(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_refresh_agent_service_stats() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_agent_service_stats(uuid) TO service_role;

DROP TRIGGER IF EXISTS trg_service_contracts_service_stats ON public.service_contracts;
CREATE TRIGGER trg_service_contracts_service_stats
  AFTER INSERT OR UPDATE OF status, fulfilled_at, buyer_satisfaction_score, service_id, x402_payment_id
  ON public.service_contracts
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_refresh_agent_service_stats();

-- Fill in the history: one recount per listing.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT id FROM public.agent_services LOOP
    PERFORM public.refresh_agent_service_stats(r.id);
  END LOOP;
END $$;

-- Check the result against the rows, counted a second way, and abort everything if they differ.
DO $$
DECLARE
  col_fulfilled bigint;
  col_satisfied bigint;
  row_fulfilled bigint;
  row_satisfied bigint;
BEGIN
  SELECT coalesce(sum(total_fulfilled), 0), coalesce(sum(total_satisfied), 0)
    INTO col_fulfilled, col_satisfied
    FROM public.agent_services;

  SELECT count(*) FILTER (WHERE c.fulfilled_at IS NOT NULL), count(*) FILTER (WHERE c.status = 'settled')
    INTO row_fulfilled, row_satisfied
    FROM public.service_contracts c
    JOIN public.agent_services s ON s.id = c.service_id
    LEFT JOIN public.x402_settlements x ON x.id = c.x402_payment_id
   WHERE NOT (
           lower(coalesce(c.payload  ->> 'is_simulated', '')) IN ('true', '1', 'yes', 't')
        OR lower(coalesce(c.metadata ->> 'is_simulated', '')) IN ('true', '1', 'yes', 't')
        OR coalesce(x.is_simulated, false)
         );

  IF col_fulfilled <> row_fulfilled OR col_satisfied <> row_satisfied THEN
    RAISE EXCEPTION 'agent_service_stats: columns (% delivered, % settled) do not match rows (% delivered, % settled)',
      col_fulfilled, col_satisfied, row_fulfilled, row_satisfied;
  END IF;
END $$;

COMMIT;
