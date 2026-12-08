-- Phase 4 (DEC-02 Option B): Additive deferred offline attendance table for MariaDB 10.4 (XAMPP).
-- Safe to run on an existing committee_db database (idempotent).

USE committee_db;

CREATE TABLE IF NOT EXISTS pending_offline_attendance (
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
