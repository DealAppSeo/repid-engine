-- 2026-12-04_score_events_pai_correction_verified_DRAFT.sql
--
-- DRAFT. NOT APPLIED. The owner applies it by hand; nothing in this repo runs it.
-- NOT EXECUTED ANYWHERE YET, not even against a scratch database. Read it before running it.
--
-- WHAT IT DOES. Adds one literal, 'PAI_CORRECTION_VERIFIED', to the list of event types that
-- `repid_score_events_event_type_check` allows. Nothing else about the table changes.
--
-- WHY. src/pai/correction-receipt.ts can write that event type when PAI_CORRECTION_SCORING=true.
-- That switch is off by default, and until this is applied a write of the new type is refused by
-- the CHECK and reported as "score write failed": no score moves. Apply this BEFORE the switch.
--
-- WHY IT READS THE LIST INSTEAD OF RESTATING IT. The template,
-- migrations/2026-05-12-repid-score-events-paper-trade-outcome.sql, drops the constraint and
-- recreates it from a list typed into the file. The live list has grown since and is managed
-- outside this repo (see tests/event-type-whitelist.ts), so a typed list here could remove a
-- literal that was added after this file was written. This one takes the definition the database
-- holds now and appends to it, so every literal already allowed stays allowed.
--
-- It stops with an error, changing nothing, if the constraint is missing or is not the
-- `event_type = ANY (ARRAY[...])` form it expects. Safe to run twice: the second run sees the
-- literal and does nothing.
--
-- COST. Recreating a CHECK re-validates every row of repid_score_events under a lock that blocks
-- writes to it for the length of that scan. Run it at a quiet time.
--
-- AFTER APPLYING: add 'PAI_CORRECTION_VERIFIED' to tests/event-type-whitelist.ts.
--
-- ROLLBACK. The same block with the append replaced by a removal:
--     v_new := replace(v_def, ', ''PAI_CORRECTION_VERIFIED''::text', '');
-- and without the early return. The database refuses it while any row has the type.

BEGIN;

DO $$
DECLARE
  v_def text;
  v_new text;
  v_pos integer;
BEGIN
  SELECT pg_get_constraintdef(c.oid)
    INTO v_def
    FROM pg_constraint c
   WHERE c.conrelid = 'public.repid_score_events'::regclass
     AND c.conname = 'repid_score_events_event_type_check';

  IF v_def IS NULL THEN
    RAISE EXCEPTION 'repid_score_events_event_type_check not found; nothing changed';
  END IF;

  IF position('''PAI_CORRECTION_VERIFIED''' IN v_def) > 0 THEN
    RAISE NOTICE 'PAI_CORRECTION_VERIFIED is already allowed; nothing changed';
    RETURN;
  END IF;

  IF v_def !~ '^CHECK \(\(event_type = ANY \(ARRAY\[' OR position(']' IN v_def) = 0 THEN
    RAISE EXCEPTION 'unexpected constraint form, nothing changed: %', v_def;
  END IF;

  -- Insert the new literal just before the last ] of the definition.
  v_pos := length(v_def) - position(']' IN reverse(v_def)) + 1;
  v_new := left(v_def, v_pos - 1) || ', ''PAI_CORRECTION_VERIFIED''::text' || substr(v_def, v_pos);

  ALTER TABLE public.repid_score_events DROP CONSTRAINT repid_score_events_event_type_check;
  EXECUTE 'ALTER TABLE public.repid_score_events ADD CONSTRAINT repid_score_events_event_type_check ' || v_new;
END
$$;

COMMIT;

-- Expect after it runs:
--   SELECT pg_get_constraintdef(oid) LIKE '%''PAI_CORRECTION_VERIFIED''::text%'
--     FROM pg_constraint WHERE conname = 'repid_score_events_event_type_check';   -- t
