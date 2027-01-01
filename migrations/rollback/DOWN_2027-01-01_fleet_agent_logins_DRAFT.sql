-- Undoes 2027-01-01_fleet_agent_logins_DRAFT.sql. Run as the table owner.
-- First put every agent back on its old login: one still using its own stops working here, and this file
-- refuses to run while any is enabled. Keeps every row the agents wrote.
BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.fleet_agents WHERE enabled) THEN
    RAISE EXCEPTION 'still in use by %', (SELECT string_agg(agent_name, ', ') FROM public.fleet_agents WHERE enabled);
  END IF;
END $$;
DO $$
DECLARE t text; f regprocedure; r text;
BEGIN
  FOR t IN SELECT polrelid::regclass::text FROM pg_policy WHERE polname = 'fleet_agent_read' LOOP
    EXECUTE format('DROP POLICY fleet_agent_read ON %s', t);
    EXECUTE format('DROP POLICY fleet_agent_enrolled ON %s', t);
    EXECUTE format('REVOKE ALL ON %s FROM fleet_agent', t);
  END LOOP;
  FOR f IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'fleet\_%' LOOP
    EXECUTE format('DROP FUNCTION %s', f);
  END LOOP;
  REVOKE USAGE ON SCHEMA public FROM fleet_agent;
  FOR r IN SELECT role_name FROM public.fleet_agents LOOP EXECUTE format('DROP ROLE %I', r); END LOOP;
  DROP ROLE fleet_agent;
END $$;
DROP TABLE public.fleet_agents;
COMMIT;
