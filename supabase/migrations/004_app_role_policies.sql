-- =====================================================================
-- ProjectMate — access for a restricted database user
--
-- This file is idempotent: it is safe to run more than once.
--
-- The live site connects as `groupmate_app`, which does not own the tables, so
-- Row Level Security applies to it. The original tables already have this
-- policy; this adds it to the two tables from migrations 002 and 003.
-- Does nothing when that user does not exist (local development, tests).
-- =====================================================================

DO $$
DECLARE
  t text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'groupmate_app') THEN
    RETURN;
  END IF;
  FOREACH t IN ARRAY ARRAY['pending_signups', 'password_resets'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'groupmate_app_all'
    ) THEN
      EXECUTE format('CREATE POLICY groupmate_app_all ON public.%I FOR ALL TO groupmate_app USING (true) WITH CHECK (true)', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO groupmate_app', t);
  END LOOP;
END;
$$;
