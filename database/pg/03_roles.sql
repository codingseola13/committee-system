-- Access control for PostgreSQL / Supabase.
-- 1) Group roles per program (no login). Login accounts are created by
--    database/pg/create-logins.mjs with passwords from .env (never stored here).
-- 2) Row Level Security: the API sets app.user_id for each request, and the
--    database itself only returns rows that person may see.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_app') THEN CREATE ROLE role_app NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_etl') THEN CREATE ROLE role_etl NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_report') THEN CREATE ROLE role_report NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_backup') THEN CREATE ROLE role_backup NOLOGIN; END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS dw;
CREATE SCHEMA IF NOT EXISTS app;

-- API: day-to-day reads and writes on live data, read the warehouse; no schema changes.
GRANT USAGE ON SCHEMA public, dw, app TO role_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO role_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO role_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO role_app;
GRANT SELECT ON ALL TABLES IN SCHEMA dw TO role_app;
-- ETL: read live data, rebuild the warehouse.
GRANT USAGE ON SCHEMA public TO role_etl;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO role_etl;
GRANT USAGE, CREATE ON SCHEMA dw TO role_etl;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON ALL TABLES IN SCHEMA dw TO role_etl;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA dw TO role_etl;
-- Dashboard: read the warehouse only.
GRANT USAGE ON SCHEMA dw TO role_report;
GRANT SELECT ON ALL TABLES IN SCHEMA dw TO role_report;
-- Backups: read everything.
GRANT USAGE ON SCHEMA public, dw TO role_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA public, dw TO role_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public, dw TO role_backup;

-- ---------------------------------------------------------------- RLS helpers
-- SECURITY DEFINER so they can read users/committees without being blocked by RLS themselves.
CREATE OR REPLACE FUNCTION app.uid() RETURNS varchar LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.user_id', true), '') $$;

CREATE OR REPLACE FUNCTION app.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT EXISTS (SELECT 1 FROM users WHERE user_id = app.uid() AND role = 'admin' AND is_active) $$;

CREATE OR REPLACE FUNCTION app.head_committees() RETURNS varchar[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT coalesce(array_agg(committee_id), '{}') FROM committees WHERE head_id = app.uid() $$;

CREATE OR REPLACE FUNCTION app.member_committees() RETURNS varchar[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT coalesce(array_agg(committee_id), '{}') FROM memberships WHERE user_id = app.uid() $$;

CREATE OR REPLACE FUNCTION app.event_committee(p_event varchar) RETURNS varchar LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT committee_id FROM events WHERE event_id = p_event $$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO role_app;

-- ---------------------------------------------------------------- policies
-- (SELECT fn()) makes PostgreSQL run each helper once per query, not once per row.
ALTER TABLE tasks       ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_proofs ENABLE ROW LEVEL SECURITY;
ALTER TABLE events      ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance  ENABLE ROW LEVEL SECURITY;
ALTER TABLE committees  ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS app_tasks ON tasks;
CREATE POLICY app_tasks ON tasks TO role_app
  USING ((SELECT app.is_admin()) OR assigned_to = (SELECT app.uid()) OR committee_id = ANY ((SELECT app.head_committees())::varchar[]))
  WITH CHECK ((SELECT app.is_admin()) OR assigned_to = (SELECT app.uid()) OR committee_id = ANY ((SELECT app.head_committees())::varchar[]));

DROP POLICY IF EXISTS app_task_proofs ON task_proofs;
CREATE POLICY app_task_proofs ON task_proofs TO role_app
  USING (EXISTS (SELECT 1 FROM tasks t WHERE t.task_id = task_proofs.task_id))
  WITH CHECK (EXISTS (SELECT 1 FROM tasks t WHERE t.task_id = task_proofs.task_id));

DROP POLICY IF EXISTS app_events ON events;
CREATE POLICY app_events ON events TO role_app
  USING ((SELECT app.is_admin()) OR committee_id = ANY ((SELECT app.head_committees())::varchar[]) OR committee_id = ANY ((SELECT app.member_committees())::varchar[]))
  WITH CHECK ((SELECT app.is_admin()) OR committee_id = ANY ((SELECT app.head_committees())::varchar[]));

DROP POLICY IF EXISTS app_attendance ON attendance;
CREATE POLICY app_attendance ON attendance TO role_app
  USING ((SELECT app.is_admin()) OR user_id = (SELECT app.uid()) OR app.event_committee(event_id) = ANY ((SELECT app.head_committees())::varchar[]))
  WITH CHECK (user_id = (SELECT app.uid()) OR app.event_committee(event_id) = ANY ((SELECT app.head_committees())::varchar[]));

DROP POLICY IF EXISTS app_committees_read ON committees;
CREATE POLICY app_committees_read ON committees FOR SELECT TO role_app
  USING ((SELECT app.is_admin()) OR committee_id = ANY ((SELECT app.head_committees())::varchar[]) OR committee_id = ANY ((SELECT app.member_committees())::varchar[]));
DROP POLICY IF EXISTS app_committees_write ON committees;
CREATE POLICY app_committees_write ON committees FOR ALL TO role_app
  USING ((SELECT app.is_admin()) OR head_id = (SELECT app.uid()))
  WITH CHECK ((SELECT app.is_admin()) OR head_id = (SELECT app.uid()));

DROP POLICY IF EXISTS app_memberships ON memberships;
CREATE POLICY app_memberships ON memberships TO role_app
  USING ((SELECT app.is_admin()) OR committee_id = ANY ((SELECT app.head_committees())::varchar[]) OR committee_id = ANY ((SELECT app.member_committees())::varchar[]))
  WITH CHECK ((SELECT app.is_admin()) OR committee_id = ANY ((SELECT app.head_committees())::varchar[]));

-- ETL and backup read every row.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['tasks','task_proofs','events','attendance','committees','memberships'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS service_read ON %I', t);
    EXECUTE format('CREATE POLICY service_read ON %I FOR SELECT TO role_etl, role_backup USING (true)', t);
  END LOOP;
END $$;
