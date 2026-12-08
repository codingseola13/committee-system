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
$$ SELECT coalesce(array_agg(DISTINCT committee_id), '{}') FROM (
     SELECT committee_id FROM committees WHERE head_id = app.uid()
     UNION
     SELECT committee_id FROM memberships WHERE user_id = app.uid() AND role = 'head'
   ) h $$;

CREATE OR REPLACE FUNCTION app.member_committees() RETURNS varchar[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT coalesce(array_agg(committee_id), '{}') FROM memberships WHERE user_id = app.uid() AND role = 'member' $$;

CREATE OR REPLACE FUNCTION app.event_committee(p_event varchar) RETURNS varchar LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT committee_id FROM events WHERE event_id = p_event $$;

CREATE OR REPLACE FUNCTION app.collab_task_ids() RETURNS varchar[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT coalesce(array_agg(DISTINCT resource_id), '{}')
     FROM collaborations
    WHERE resource_type = 'task'
      AND status = 'approved'
      AND (partner_committee_id = ANY (app.head_committees()) OR partner_committee_id = ANY (app.member_committees())) $$;

CREATE OR REPLACE FUNCTION app.collab_event_ids() RETURNS varchar[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT coalesce(array_agg(DISTINCT resource_id), '{}')
     FROM collaborations
    WHERE resource_type = 'event'
      AND status = 'approved'
      AND (partner_committee_id = ANY (app.head_committees()) OR partner_committee_id = ANY (app.member_committees())) $$;

CREATE OR REPLACE FUNCTION app.collab_head_event_ids() RETURNS varchar[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT coalesce(array_agg(DISTINCT resource_id), '{}')
     FROM collaborations
    WHERE resource_type = 'event'
      AND status = 'approved'
      AND partner_committee_id = ANY (app.head_committees()) $$;

CREATE OR REPLACE FUNCTION app.committee_directory(p_year char(9))
RETURNS TABLE (committee_id varchar, name varchar, color char(7))
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT committee_id, name, color FROM committees WHERE school_year = p_year ORDER BY name $$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO role_app;

-- ---------------------------------------------------------------- policies
-- (SELECT fn()) makes PostgreSQL run each helper once per query, not once per row.
ALTER TABLE tasks                      ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_proofs                ENABLE ROW LEVEL SECURITY;
ALTER TABLE events                     ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE committees                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships                ENABLE ROW LEVEL SECURITY;
ALTER TABLE pending_offline_attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE collaborations             ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS app_tasks ON tasks;
DROP POLICY IF EXISTS app_tasks_select ON tasks;
DROP POLICY IF EXISTS app_tasks_insert ON tasks;
DROP POLICY IF EXISTS app_tasks_update ON tasks;
DROP POLICY IF EXISTS app_tasks_delete ON tasks;
CREATE POLICY app_tasks_select ON tasks FOR SELECT TO role_app
  USING (
    (SELECT app.is_admin())
    OR assigned_to = (SELECT app.uid())
    OR committee_id = ANY ((SELECT app.head_committees())::varchar[])
    OR task_id = ANY ((SELECT app.collab_task_ids())::varchar[])
  );
CREATE POLICY app_tasks_insert ON tasks FOR INSERT TO role_app
  WITH CHECK ((SELECT app.is_admin()) OR committee_id = ANY ((SELECT app.head_committees())::varchar[]));
CREATE POLICY app_tasks_update ON tasks FOR UPDATE TO role_app
  USING ((SELECT app.is_admin()) OR assigned_to = (SELECT app.uid()) OR committee_id = ANY ((SELECT app.head_committees())::varchar[]))
  WITH CHECK ((SELECT app.is_admin()) OR assigned_to = (SELECT app.uid()) OR committee_id = ANY ((SELECT app.head_committees())::varchar[]));
CREATE POLICY app_tasks_delete ON tasks FOR DELETE TO role_app
  USING ((SELECT app.is_admin()) OR committee_id = ANY ((SELECT app.head_committees())::varchar[]));

DROP POLICY IF EXISTS app_task_proofs ON task_proofs;
DROP POLICY IF EXISTS app_task_proofs_select ON task_proofs;
DROP POLICY IF EXISTS app_task_proofs_insert ON task_proofs;
DROP POLICY IF EXISTS app_task_proofs_update ON task_proofs;
DROP POLICY IF EXISTS app_task_proofs_delete ON task_proofs;
CREATE POLICY app_task_proofs_select ON task_proofs FOR SELECT TO role_app
  USING (EXISTS (SELECT 1 FROM tasks t WHERE t.task_id = task_proofs.task_id));
CREATE POLICY app_task_proofs_insert ON task_proofs FOR INSERT TO role_app
  WITH CHECK (EXISTS (
    SELECT 1 FROM tasks t WHERE t.task_id = task_proofs.task_id
      AND ((SELECT app.is_admin()) OR t.assigned_to = (SELECT app.uid()) OR t.committee_id = ANY ((SELECT app.head_committees())::varchar[]))
  ));
CREATE POLICY app_task_proofs_update ON task_proofs FOR UPDATE TO role_app
  USING (EXISTS (
    SELECT 1 FROM tasks t WHERE t.task_id = task_proofs.task_id
      AND ((SELECT app.is_admin()) OR t.assigned_to = (SELECT app.uid()) OR t.committee_id = ANY ((SELECT app.head_committees())::varchar[]))
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM tasks t WHERE t.task_id = task_proofs.task_id
      AND ((SELECT app.is_admin()) OR t.assigned_to = (SELECT app.uid()) OR t.committee_id = ANY ((SELECT app.head_committees())::varchar[]))
  ));
CREATE POLICY app_task_proofs_delete ON task_proofs FOR DELETE TO role_app
  USING (EXISTS (
    SELECT 1 FROM tasks t WHERE t.task_id = task_proofs.task_id
      AND ((SELECT app.is_admin()) OR t.committee_id = ANY ((SELECT app.head_committees())::varchar[]))
  ));

DROP POLICY IF EXISTS app_events ON events;
DROP POLICY IF EXISTS app_events_select ON events;
DROP POLICY IF EXISTS app_events_insert ON events;
DROP POLICY IF EXISTS app_events_update ON events;
DROP POLICY IF EXISTS app_events_delete ON events;
CREATE POLICY app_events_select ON events FOR SELECT TO role_app
  USING (
    (SELECT app.is_admin())
    OR committee_id = ANY ((SELECT app.head_committees())::varchar[])
    OR committee_id = ANY ((SELECT app.member_committees())::varchar[])
    OR event_id = ANY ((SELECT app.collab_event_ids())::varchar[])
  );
CREATE POLICY app_events_insert ON events FOR INSERT TO role_app
  WITH CHECK ((SELECT app.is_admin()) OR committee_id = ANY ((SELECT app.head_committees())::varchar[]));
CREATE POLICY app_events_update ON events FOR UPDATE TO role_app
  USING ((SELECT app.is_admin()) OR committee_id = ANY ((SELECT app.head_committees())::varchar[]))
  WITH CHECK ((SELECT app.is_admin()) OR committee_id = ANY ((SELECT app.head_committees())::varchar[]));
CREATE POLICY app_events_delete ON events FOR DELETE TO role_app
  USING ((SELECT app.is_admin()) OR committee_id = ANY ((SELECT app.head_committees())::varchar[]));

DROP POLICY IF EXISTS app_attendance ON attendance;
DROP POLICY IF EXISTS app_attendance_select ON attendance;
DROP POLICY IF EXISTS app_attendance_insert ON attendance;
CREATE POLICY app_attendance_select ON attendance FOR SELECT TO role_app
  USING (
    (SELECT app.is_admin())
    OR user_id = (SELECT app.uid())
    OR app.event_committee(event_id) = ANY ((SELECT app.head_committees())::varchar[])
    OR event_id = ANY ((SELECT app.collab_head_event_ids())::varchar[])
  );
CREATE POLICY app_attendance_insert ON attendance FOR INSERT TO role_app
  WITH CHECK (
    user_id = (SELECT app.uid())
    OR app.event_committee(event_id) = ANY ((SELECT app.head_committees())::varchar[])
  );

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

DROP POLICY IF EXISTS app_pending_offline_attendance ON pending_offline_attendance;
CREATE POLICY app_pending_offline_attendance ON pending_offline_attendance TO role_app
  USING ((SELECT app.is_admin()) OR user_id = (SELECT app.uid()) OR committee_id = ANY ((SELECT app.head_committees())::varchar[]))
  WITH CHECK (user_id = (SELECT app.uid()) AND committee_id = ANY ((SELECT app.member_committees())::varchar[]));

DROP POLICY IF EXISTS app_collaborations_select ON collaborations;
CREATE POLICY app_collaborations_select ON collaborations FOR SELECT TO role_app
  USING (
    (SELECT app.is_admin())
    OR owner_committee_id = ANY ((SELECT app.head_committees())::varchar[])
    OR partner_committee_id = ANY ((SELECT app.head_committees())::varchar[])
    OR (status = 'approved' AND partner_committee_id = ANY ((SELECT app.member_committees())::varchar[]))
  );
DROP POLICY IF EXISTS app_collaborations_insert ON collaborations;
CREATE POLICY app_collaborations_insert ON collaborations FOR INSERT TO role_app
  WITH CHECK (
    (SELECT app.is_admin())
    OR owner_committee_id = ANY ((SELECT app.head_committees())::varchar[])
  );
DROP POLICY IF EXISTS app_collaborations_update ON collaborations;
CREATE POLICY app_collaborations_update ON collaborations FOR UPDATE TO role_app
  USING (
    (SELECT app.is_admin())
    OR owner_committee_id = ANY ((SELECT app.head_committees())::varchar[])
    OR partner_committee_id = ANY ((SELECT app.head_committees())::varchar[])
  )
  WITH CHECK (
    (SELECT app.is_admin())
    OR owner_committee_id = ANY ((SELECT app.head_committees())::varchar[])
    OR partner_committee_id = ANY ((SELECT app.head_committees())::varchar[])
  );
DROP POLICY IF EXISTS app_collaborations_delete ON collaborations;
CREATE POLICY app_collaborations_delete ON collaborations FOR DELETE TO role_app
  USING ((SELECT app.is_admin()));

-- ETL and backup read every row.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['tasks','task_proofs','events','attendance','committees','memberships','pending_offline_attendance','collaborations'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS service_read ON %I', t);
    EXECUTE format('CREATE POLICY service_read ON %I FOR SELECT TO role_etl, role_backup USING (true)', t);
  END LOOP;
END $$;
