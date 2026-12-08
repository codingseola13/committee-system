-- Committee Task Monitoring and Attendance System
-- Operational database (OLTP) for MariaDB 10.4 (XAMPP)
-- Run: mysql -uroot -P3307 < database/01_schema.sql

DROP DATABASE IF EXISTS committee_db;
CREATE DATABASE committee_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE committee_db;

-- People who can sign in. Passwords are stored only as salted scrypt hashes.
CREATE TABLE users (
  user_id        VARCHAR(64)  NOT NULL,
  student_id     VARCHAR(20)  NOT NULL,
  full_name      VARCHAR(100) NOT NULL,
  role           VARCHAR(10)  NOT NULL,
  is_active      TINYINT(1)   NOT NULL DEFAULT 1,
  password_hash  VARCHAR(200) NOT NULL,
  created_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT pk_users PRIMARY KEY (user_id),
  CONSTRAINT uq_users_student UNIQUE (student_id),
  CONSTRAINT ck_users_role CHECK (role IN ('member','head','admin')),
  CONSTRAINT ck_users_active CHECK (is_active IN (0,1))
) ENGINE=InnoDB;

-- A committee belongs to one school year and is led by one head.
CREATE TABLE committees (
  committee_id  VARCHAR(64)  NOT NULL,
  name          VARCHAR(80)  NOT NULL,
  description   VARCHAR(255) NULL,
  head_id       VARCHAR(64)  NOT NULL,
  color         CHAR(7)      NOT NULL DEFAULT '#17665d',
  school_year   CHAR(9)      NOT NULL,
  revision      INT          NOT NULL DEFAULT 0,
  CONSTRAINT pk_committees PRIMARY KEY (committee_id),
  CONSTRAINT uq_committees_name_year UNIQUE (name, school_year),
  CONSTRAINT fk_committees_head FOREIGN KEY (head_id) REFERENCES users(user_id),
  CONSTRAINT ck_committees_year CHECK (school_year REGEXP '^[0-9]{4}-[0-9]{4}$'),
  CONSTRAINT ck_committees_revision CHECK (revision >= 0)
) ENGINE=InnoDB;

-- Many-to-many link between members/heads and committees (DEC-04 Option A).
CREATE TABLE memberships (
  committee_id  VARCHAR(64) NOT NULL,
  user_id       VARCHAR(64) NOT NULL,
  role          VARCHAR(10) NOT NULL DEFAULT 'member',
  joined_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT pk_memberships PRIMARY KEY (committee_id, user_id),
  CONSTRAINT fk_memberships_committee FOREIGN KEY (committee_id)
    REFERENCES committees(committee_id) ON DELETE CASCADE,
  CONSTRAINT fk_memberships_user FOREIGN KEY (user_id)
    REFERENCES users(user_id) ON DELETE CASCADE,
  CONSTRAINT ck_memberships_role CHECK (role IN ('member','head'))
) ENGINE=InnoDB;

CREATE TABLE tasks (
  task_id       VARCHAR(64)  NOT NULL,
  title         VARCHAR(150) NOT NULL,
  committee_id  VARCHAR(64)  NOT NULL,
  assigned_to   VARCHAR(64)  NOT NULL,
  assigned_by   VARCHAR(64)  NOT NULL,
  due_date      DATETIME(3)  NOT NULL,
  status        VARCHAR(10)  NOT NULL DEFAULT 'Pending',
  review        VARCHAR(20)  NOT NULL DEFAULT 'Not submitted',
  return_reason VARCHAR(255) NULL,
  approved_by   VARCHAR(64)  NULL,
  revision      INT          NOT NULL DEFAULT 0,
  updated_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT pk_tasks PRIMARY KEY (task_id),
  CONSTRAINT fk_tasks_committee FOREIGN KEY (committee_id) REFERENCES committees(committee_id),
  CONSTRAINT fk_tasks_assigned_to FOREIGN KEY (assigned_to) REFERENCES users(user_id),
  CONSTRAINT fk_tasks_assigned_by FOREIGN KEY (assigned_by) REFERENCES users(user_id),
  CONSTRAINT fk_tasks_approved_by FOREIGN KEY (approved_by) REFERENCES users(user_id),
  CONSTRAINT ck_tasks_status CHECK (status IN ('Pending','Ongoing','Done')),
  CONSTRAINT ck_tasks_review CHECK (review IN ('Not submitted','Awaiting review','Approved','Returned')),
  CONSTRAINT ck_tasks_returned_reason CHECK (review <> 'Returned' OR return_reason IS NOT NULL),
  CONSTRAINT ck_tasks_revision CHECK (revision >= 0)
) ENGINE=InnoDB;

-- Photo proof is kept apart from tasks so task lists stay small.
CREATE TABLE task_proofs (
  task_id      VARCHAR(64) NOT NULL,
  image_data   MEDIUMTEXT  NOT NULL,
  uploaded_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT pk_task_proofs PRIMARY KEY (task_id),
  CONSTRAINT fk_task_proofs_task FOREIGN KEY (task_id) REFERENCES tasks(task_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE events (
  event_id      VARCHAR(64)  NOT NULL,
  title         VARCHAR(150) NOT NULL,
  committee_id  VARCHAR(64)  NOT NULL,
  event_date    DATETIME(3)  NOT NULL,
  starts_at     DATETIME(3)  NOT NULL,
  ends_at       DATETIME(3)  NOT NULL,
  qr_token      VARCHAR(100) NOT NULL,
  created_by    VARCHAR(64)  NOT NULL,
  revision      INT          NOT NULL DEFAULT 0,
  CONSTRAINT pk_events PRIMARY KEY (event_id),
  CONSTRAINT uq_events_qr UNIQUE (qr_token),
  CONSTRAINT fk_events_committee FOREIGN KEY (committee_id) REFERENCES committees(committee_id),
  CONSTRAINT fk_events_created_by FOREIGN KEY (created_by) REFERENCES users(user_id),
  CONSTRAINT ck_events_window CHECK (ends_at > starts_at)
) ENGINE=InnoDB;

CREATE TABLE attendance (
  attendance_id VARCHAR(64) NOT NULL,
  event_id      VARCHAR(64) NOT NULL,
  user_id       VARCHAR(64) NOT NULL,
  time_in       DATETIME(3) NOT NULL,
  method        VARCHAR(6)  NOT NULL,
  entered_by    VARCHAR(64) NOT NULL,
  validation    VARCHAR(10) NOT NULL DEFAULT 'accepted',
  CONSTRAINT pk_attendance PRIMARY KEY (attendance_id),
  CONSTRAINT uq_attendance_event_user UNIQUE (event_id, user_id),
  CONSTRAINT fk_attendance_event FOREIGN KEY (event_id) REFERENCES events(event_id),
  CONSTRAINT fk_attendance_user FOREIGN KEY (user_id) REFERENCES users(user_id),
  CONSTRAINT fk_attendance_entered_by FOREIGN KEY (entered_by) REFERENCES users(user_id),
  CONSTRAINT ck_attendance_method CHECK (method IN ('QR','manual')),
  CONSTRAINT ck_attendance_validation CHECK (validation IN ('accepted','review'))
) ENGINE=InnoDB;

-- Application audit trail: written by the API inside the same transaction as the change.
CREATE TABLE audit_log (
  audit_id    VARCHAR(64)  NOT NULL,
  actor_id    VARCHAR(64)  NOT NULL,
  action      VARCHAR(60)  NOT NULL,
  target      VARCHAR(200) NULL,
  logged_at   DATETIME(3)  NOT NULL,
  CONSTRAINT pk_audit_log PRIMARY KEY (audit_id),
  CONSTRAINT fk_audit_actor FOREIGN KEY (actor_id) REFERENCES users(user_id)
) ENGINE=InnoDB;

-- Database-level audit trail: written by triggers, even for edits made outside the app (e.g. phpMyAdmin).
CREATE TABLE db_change_log (
  change_id   BIGINT       NOT NULL AUTO_INCREMENT,
  table_name  VARCHAR(30)  NOT NULL,
  row_id      VARCHAR(64)  NOT NULL,
  operation   VARCHAR(6)   NOT NULL,
  old_value   VARCHAR(255) NULL,
  new_value   VARCHAR(255) NULL,
  db_user     VARCHAR(100) NOT NULL,
  changed_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT pk_db_change_log PRIMARY KEY (change_id)
) ENGINE=InnoDB;

-- Review conflicts that need a person to look at them.
CREATE TABLE flags (
  flag_id       VARCHAR(64)  NOT NULL,
  actor_id      VARCHAR(64)  NOT NULL,
  target        VARCHAR(200) NULL,
  message       VARCHAR(255) NOT NULL,
  acknowledged  TINYINT(1)   NOT NULL DEFAULT 0,
  flagged_at    DATETIME(3)  NOT NULL,
  CONSTRAINT pk_flags PRIMARY KEY (flag_id),
  CONSTRAINT fk_flags_actor FOREIGN KEY (actor_id) REFERENCES users(user_id)
) ENGINE=InnoDB;

-- Operation IDs already applied, so a retried offline sync never applies twice.
CREATE TABLE processed_operations (
  operation_id  VARCHAR(64) NOT NULL,
  actor_id      VARCHAR(64) NOT NULL,
  applied_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT pk_processed_operations PRIMARY KEY (operation_id)
) ENGINE=InnoDB;

-- Provisional QR scans submitted by a member before the head uploads an offline-created event.
CREATE TABLE pending_offline_attendance (
  attendance_id VARCHAR(64)  NOT NULL,
  operation_id  VARCHAR(64)  NOT NULL,
  event_id      VARCHAR(64)  NOT NULL,
  committee_id  VARCHAR(64)  NOT NULL,
  user_id       VARCHAR(64)  NOT NULL,
  qr_token      VARCHAR(100) NOT NULL,
  time_in       DATETIME(3)  NOT NULL,
  entered_by    VARCHAR(64)  NOT NULL,
  event_title   VARCHAR(150) NULL,
  queued_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT pk_pending_offline_attendance PRIMARY KEY (attendance_id),
  CONSTRAINT uq_pending_offline_op UNIQUE (operation_id),
  CONSTRAINT uq_pending_offline_event_user UNIQUE (event_id, user_id),
  CONSTRAINT fk_pending_offline_committee FOREIGN KEY (committee_id)
    REFERENCES committees(committee_id) ON DELETE CASCADE,
  CONSTRAINT fk_pending_offline_user FOREIGN KEY (user_id)
    REFERENCES users(user_id) ON DELETE CASCADE,
  CONSTRAINT fk_pending_offline_entered_by FOREIGN KEY (entered_by)
    REFERENCES users(user_id) ON DELETE CASCADE,
  INDEX idx_pending_offline_event (event_id)
) ENGINE=InnoDB;

-- Scoped inter-committee collaborations on specific tasks or events (DEC-05).
CREATE TABLE collaborations (
  collaboration_id     VARCHAR(64)  NOT NULL,
  resource_type        VARCHAR(10)  NOT NULL,
  resource_id          VARCHAR(64)  NOT NULL,
  owner_committee_id   VARCHAR(64)  NOT NULL,
  partner_committee_id VARCHAR(64)  NOT NULL,
  status               VARCHAR(12)  NOT NULL DEFAULT 'pending',
  requested_by         VARCHAR(64)  NOT NULL,
  owner_approved_by    VARCHAR(64)  NULL,
  partner_approved_by  VARCHAR(64)  NULL,
  admin_approved_by    VARCHAR(64)  NULL,
  revoked_by           VARCHAR(64)  NULL,
  note                 VARCHAR(255) NULL,
  revision             INT          NOT NULL DEFAULT 0,
  created_at           DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at           DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT pk_collaborations PRIMARY KEY (collaboration_id),
  CONSTRAINT uq_collab_resource_partner UNIQUE (resource_type, resource_id, partner_committee_id),
  CONSTRAINT fk_collab_owner FOREIGN KEY (owner_committee_id) REFERENCES committees(committee_id) ON DELETE CASCADE,
  CONSTRAINT fk_collab_partner FOREIGN KEY (partner_committee_id) REFERENCES committees(committee_id) ON DELETE CASCADE,
  CONSTRAINT fk_collab_requested_by FOREIGN KEY (requested_by) REFERENCES users(user_id),
  CONSTRAINT fk_collab_owner_approved FOREIGN KEY (owner_approved_by) REFERENCES users(user_id),
  CONSTRAINT fk_collab_partner_approved FOREIGN KEY (partner_approved_by) REFERENCES users(user_id),
  CONSTRAINT fk_collab_admin_approved FOREIGN KEY (admin_approved_by) REFERENCES users(user_id),
  CONSTRAINT fk_collab_revoked_by FOREIGN KEY (revoked_by) REFERENCES users(user_id),
  CONSTRAINT ck_collab_type CHECK (resource_type IN ('task','event')),
  CONSTRAINT ck_collab_status CHECK (status IN ('pending','approved','rejected','revoked')),
  CONSTRAINT ck_collab_revision CHECK (revision >= 0),
  CONSTRAINT ck_collab_distinct_committees CHECK (owner_committee_id <> partner_committee_id),
  INDEX idx_collab_owner (owner_committee_id, status),
  INDEX idx_collab_partner (partner_committee_id, status),
  INDEX idx_collab_resource (resource_type, resource_id, status)
) ENGINE=InnoDB;
