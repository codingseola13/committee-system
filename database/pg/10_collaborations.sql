-- Phase 7B (DEC-05 / FB-06): Scoped inter-committee collaborations on specific tasks/events.
-- Admin authorization OR mutual approval between authorized committee heads.
-- Additive and idempotent for existing PostgreSQL 16 / Supabase databases.

CREATE TABLE IF NOT EXISTS collaborations (
  collaboration_id     varchar(64) PRIMARY KEY,
  resource_type        varchar(10) NOT NULL CONSTRAINT ck_collab_type CHECK (resource_type IN ('task','event')),
  resource_id          varchar(64) NOT NULL,
  owner_committee_id   varchar(64) NOT NULL REFERENCES committees(committee_id) ON DELETE CASCADE,
  partner_committee_id varchar(64) NOT NULL REFERENCES committees(committee_id) ON DELETE CASCADE,
  status               varchar(12) NOT NULL DEFAULT 'pending'
                       CONSTRAINT ck_collab_status CHECK (status IN ('pending','approved','rejected','revoked')),
  requested_by         varchar(64) NOT NULL REFERENCES users(user_id),
  owner_approved_by    varchar(64) REFERENCES users(user_id),
  partner_approved_by  varchar(64) REFERENCES users(user_id),
  admin_approved_by    varchar(64) REFERENCES users(user_id),
  revoked_by           varchar(64) REFERENCES users(user_id),
  note                 varchar(255),
  revision             integer NOT NULL DEFAULT 0 CONSTRAINT ck_collab_revision CHECK (revision >= 0),
  created_at           timestamptz(3) NOT NULL DEFAULT now(),
  updated_at           timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT ck_collab_distinct_committees CHECK (owner_committee_id <> partner_committee_id),
  CONSTRAINT uq_collab_resource_partner UNIQUE (resource_type, resource_id, partner_committee_id)
);

CREATE INDEX IF NOT EXISTS idx_collab_owner    ON collaborations (owner_committee_id, status);
CREATE INDEX IF NOT EXISTS idx_collab_partner  ON collaborations (partner_committee_id, status);
CREATE INDEX IF NOT EXISTS idx_collab_resource ON collaborations (resource_type, resource_id, status);

-- Least-privilege grants matching 03_roles.sql and 06_supabase_hardening.sql
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE collaborations TO role_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_etl') THEN
    GRANT SELECT ON TABLE collaborations TO role_etl;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_backup') THEN
    GRANT SELECT ON TABLE collaborations TO role_backup;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE collaborations FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE collaborations FROM authenticated;
  END IF;
END $$;

-- RLS helpers for approved task/event collaborations (zero access while pending/rejected/revoked).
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

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_app') THEN
    GRANT EXECUTE ON FUNCTION app.collab_task_ids() TO role_app;
    GRANT EXECUTE ON FUNCTION app.collab_event_ids() TO role_app;
    GRANT EXECUTE ON FUNCTION app.collab_head_event_ids() TO role_app;
    GRANT EXECUTE ON FUNCTION app.committee_directory(char(9)) TO role_app;
  END IF;
END $$;

ALTER TABLE collaborations ENABLE ROW LEVEL SECURITY;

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

DROP POLICY IF EXISTS service_read ON collaborations;
CREATE POLICY service_read ON collaborations FOR SELECT TO role_etl, role_backup USING (true);

-- Split tasks / task_proofs / events / attendance policies so approved collaborations
-- grant strictly scoped READ access (and partner member QR time-in for shared events)
-- with ZERO write permission expansion on the owner committee's records.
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
