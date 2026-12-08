-- Phase 4 (DEC-02 Option B): Additive deferred offline attendance table for PostgreSQL / Supabase.
-- Holds provisional QR scans submitted by a member who reconnected before the committee head
-- uploaded a newly created offline event. Treated as untrusted until reconciled against the
-- authorized head's synced event row inside the event.create transaction.
-- Safe to run on an existing database (idempotent).

CREATE TABLE IF NOT EXISTS pending_offline_attendance (
  attendance_id varchar(64)    PRIMARY KEY,
  operation_id  varchar(64)    NOT NULL UNIQUE,
  event_id      varchar(64)    NOT NULL,
  committee_id  varchar(64)    NOT NULL REFERENCES committees(committee_id) ON DELETE CASCADE,
  user_id       varchar(64)    NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  qr_token      varchar(100)   NOT NULL,
  time_in       timestamptz(3) NOT NULL,
  entered_by    varchar(64)    NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  event_title   varchar(150),
  queued_at     timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT uq_pending_offline_event_user UNIQUE (event_id, user_id)
);

CREATE INDEX IF NOT EXISTS fk_pending_offline_event     ON pending_offline_attendance (event_id);
CREATE INDEX IF NOT EXISTS fk_pending_offline_committee ON pending_offline_attendance (committee_id);
CREATE INDEX IF NOT EXISTS fk_pending_offline_user      ON pending_offline_attendance (user_id);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE pending_offline_attendance TO role_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_etl') THEN
    GRANT SELECT ON TABLE pending_offline_attendance TO role_etl;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_backup') THEN
    GRANT SELECT ON TABLE pending_offline_attendance TO role_backup;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE pending_offline_attendance FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE pending_offline_attendance FROM authenticated;
  END IF;
END $$;

ALTER TABLE pending_offline_attendance ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS app_pending_offline_attendance ON pending_offline_attendance;
CREATE POLICY app_pending_offline_attendance ON pending_offline_attendance TO role_app
  USING (
    (SELECT app.is_admin())
    OR user_id = (SELECT app.uid())
    OR committee_id = ANY ((SELECT app.head_committees())::varchar[])
  )
  WITH CHECK (
    user_id = (SELECT app.uid())
    AND committee_id = ANY ((SELECT app.member_committees())::varchar[])
  );

DROP POLICY IF EXISTS service_read ON pending_offline_attendance;
CREATE POLICY service_read ON pending_offline_attendance FOR SELECT TO role_etl, role_backup USING (true);
