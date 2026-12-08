-- Committee Task Monitoring and Attendance System
-- Operational schema for PostgreSQL 16 / Supabase (schema "public").
-- Same tables and rules as the MariaDB version (database/01_schema.sql).
-- Run: psql "$LOCAL_DB_URL" -f database/pg/01_schema.sql

DROP TABLE IF EXISTS collaborations, pending_offline_attendance, processed_operations, flags, db_change_log, audit_log, attendance,
  events, task_proofs, tasks, memberships, committees, users CASCADE;

CREATE TABLE users (
  user_id        varchar(64)  PRIMARY KEY,
  student_id     varchar(20)  NOT NULL CONSTRAINT uq_users_student UNIQUE,
  full_name      varchar(100) NOT NULL,
  role           varchar(10)  NOT NULL CONSTRAINT ck_users_role CHECK (role IN ('member','head','admin')),
  is_active      boolean      NOT NULL DEFAULT true,
  password_hash  varchar(200) NOT NULL,
  created_at     timestamptz(3) NOT NULL DEFAULT now()
);

CREATE TABLE committees (
  committee_id  varchar(64)  PRIMARY KEY,
  name          varchar(80)  NOT NULL,
  description   varchar(255),
  head_id       varchar(64)  NOT NULL REFERENCES users(user_id),
  color         char(7)      NOT NULL DEFAULT '#17665d',
  school_year   char(9)      NOT NULL CONSTRAINT ck_committees_year CHECK (school_year ~ '^[0-9]{4}-[0-9]{4}$'),
  revision      integer      NOT NULL DEFAULT 0 CONSTRAINT ck_committees_revision CHECK (revision >= 0),
  CONSTRAINT uq_committees_name_year UNIQUE (name, school_year)
);

CREATE TABLE memberships (
  committee_id  varchar(64) NOT NULL REFERENCES committees(committee_id) ON DELETE CASCADE,
  user_id       varchar(64) NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  role          varchar(10) NOT NULL DEFAULT 'member' CONSTRAINT ck_memberships_role CHECK (role IN ('member','head')),
  joined_at     timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY (committee_id, user_id)
);

CREATE TABLE tasks (
  task_id       varchar(64)  PRIMARY KEY,
  title         varchar(150) NOT NULL,
  committee_id  varchar(64)  NOT NULL REFERENCES committees(committee_id),
  assigned_to   varchar(64)  NOT NULL REFERENCES users(user_id),
  assigned_by   varchar(64)  NOT NULL REFERENCES users(user_id),
  due_date      timestamptz(3) NOT NULL,
  status        varchar(10)  NOT NULL DEFAULT 'Pending' CONSTRAINT ck_tasks_status CHECK (status IN ('Pending','Ongoing','Done')),
  review        varchar(20)  NOT NULL DEFAULT 'Not submitted'
                CONSTRAINT ck_tasks_review CHECK (review IN ('Not submitted','Awaiting review','Approved','Returned')),
  return_reason varchar(255),
  approved_by   varchar(64)  REFERENCES users(user_id),
  revision      integer      NOT NULL DEFAULT 0 CONSTRAINT ck_tasks_revision CHECK (revision >= 0),
  updated_at    timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT ck_tasks_returned_reason CHECK (review <> 'Returned' OR return_reason IS NOT NULL)
);

CREATE TABLE task_proofs (
  task_id     varchar(64) PRIMARY KEY REFERENCES tasks(task_id) ON DELETE CASCADE,
  image_data  text,                           -- inline data URL (local / fallback)
  image_path  varchar(255),                   -- Supabase Storage object path (bucket "proofs")
  uploaded_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT ck_task_proofs_source CHECK (image_data IS NOT NULL OR image_path IS NOT NULL)
);

CREATE TABLE events (
  event_id      varchar(64)  PRIMARY KEY,
  title         varchar(150) NOT NULL,
  committee_id  varchar(64)  NOT NULL REFERENCES committees(committee_id),
  event_date    timestamptz(3) NOT NULL,
  starts_at     timestamptz(3) NOT NULL,
  ends_at       timestamptz(3) NOT NULL,
  qr_token      varchar(100) NOT NULL CONSTRAINT uq_events_qr UNIQUE,
  created_by    varchar(64)  NOT NULL REFERENCES users(user_id),
  revision      integer      NOT NULL DEFAULT 0,
  CONSTRAINT ck_events_window CHECK (ends_at > starts_at)
);

CREATE TABLE attendance (
  attendance_id varchar(64) PRIMARY KEY,
  event_id      varchar(64) NOT NULL REFERENCES events(event_id),
  user_id       varchar(64) NOT NULL REFERENCES users(user_id),
  time_in       timestamptz(3) NOT NULL,
  method        varchar(6)  NOT NULL CONSTRAINT ck_attendance_method CHECK (method IN ('QR','manual')),
  entered_by    varchar(64) NOT NULL REFERENCES users(user_id),
  validation    varchar(10) NOT NULL DEFAULT 'accepted' CONSTRAINT ck_attendance_validation CHECK (validation IN ('accepted','review')),
  CONSTRAINT uq_attendance_event_user UNIQUE (event_id, user_id)
);

CREATE TABLE audit_log (
  audit_id   varchar(64)  PRIMARY KEY,
  actor_id   varchar(64)  NOT NULL REFERENCES users(user_id),
  action     varchar(60)  NOT NULL,
  target     varchar(200),
  logged_at  timestamptz(3) NOT NULL
);

CREATE TABLE db_change_log (
  change_id   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  table_name  varchar(30)  NOT NULL,
  row_id      varchar(64)  NOT NULL,
  operation   varchar(6)   NOT NULL,
  old_value   varchar(255),
  new_value   varchar(255),
  db_user     varchar(100) NOT NULL,
  changed_at  timestamptz(3) NOT NULL DEFAULT now()
);

CREATE TABLE flags (
  flag_id       varchar(64)  PRIMARY KEY,
  actor_id      varchar(64)  NOT NULL REFERENCES users(user_id),
  target        varchar(200),
  message       varchar(255) NOT NULL,
  acknowledged  boolean      NOT NULL DEFAULT false,
  flagged_at    timestamptz(3) NOT NULL
);

CREATE TABLE processed_operations (
  operation_id  varchar(64) PRIMARY KEY,
  actor_id      varchar(64) NOT NULL,
  applied_at    timestamptz(3) NOT NULL DEFAULT now()
);

CREATE TABLE pending_offline_attendance (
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

CREATE TABLE collaborations (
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

-- PostgreSQL does not index foreign keys automatically (MariaDB/InnoDB does).
-- These match the baseline the MariaDB performance test used.
CREATE INDEX fk_committees_head          ON committees (head_id);
CREATE INDEX fk_memberships_user         ON memberships (user_id);
CREATE INDEX idx_memberships_user_role   ON memberships (user_id, role, committee_id);
CREATE INDEX fk_tasks_committee          ON tasks (committee_id);
CREATE INDEX fk_tasks_assigned_to        ON tasks (assigned_to);
CREATE INDEX fk_tasks_assigned_by        ON tasks (assigned_by);
CREATE INDEX fk_tasks_approved_by        ON tasks (approved_by);
CREATE INDEX fk_events_committee         ON events (committee_id);
CREATE INDEX fk_events_created_by        ON events (created_by);
CREATE INDEX fk_attendance_user          ON attendance (user_id);
CREATE INDEX fk_attendance_entered       ON attendance (entered_by);
CREATE INDEX fk_audit_actor              ON audit_log (actor_id, logged_at);
CREATE INDEX fk_flags_actor              ON flags (actor_id);
CREATE INDEX fk_pending_offline_event     ON pending_offline_attendance (event_id);
CREATE INDEX fk_pending_offline_committee ON pending_offline_attendance (committee_id);
CREATE INDEX fk_pending_offline_user      ON pending_offline_attendance (user_id);
CREATE INDEX idx_collab_owner             ON collaborations (owner_committee_id, status);
CREATE INDEX idx_collab_partner           ON collaborations (partner_committee_id, status);
CREATE INDEX idx_collab_resource          ON collaborations (resource_type, resource_id, status);
