-- Data warehouse (OLAP) for committee analytics. Star schema:
--   facts: fact_task, fact_attendance
--   dimensions: dim_date, dim_member, dim_committee, dim_event
-- Filled by backend/etl.mjs. Run: mysql -uroot -P3307 < database/05_warehouse.sql

DROP DATABASE IF EXISTS committee_dw;
CREATE DATABASE committee_dw CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE committee_dw;

CREATE TABLE dim_date (
  date_key         INT         NOT NULL,          -- YYYYMMDD in Manila time
  full_date        DATE        NOT NULL,
  day_name         VARCHAR(9)  NOT NULL,
  month_no         TINYINT     NOT NULL,
  month_name       VARCHAR(9)  NOT NULL,
  year_month_label CHAR(7)     NOT NULL,          -- e.g. 2025-03
  school_year      CHAR(9)     NOT NULL,          -- August to July
  semester         VARCHAR(12) NOT NULL,
  is_weekend       TINYINT(1)  NOT NULL,
  CONSTRAINT pk_dim_date PRIMARY KEY (date_key)
) ENGINE=InnoDB;

CREATE TABLE dim_member (
  member_key   INT         NOT NULL AUTO_INCREMENT,
  user_id      VARCHAR(64) NOT NULL,
  student_id   VARCHAR(20) NOT NULL,
  role         VARCHAR(10) NOT NULL,
  is_active    TINYINT(1)  NOT NULL,
  cohort_year  SMALLINT    NULL,                  -- from the student ID, e.g. 2025
  CONSTRAINT pk_dim_member PRIMARY KEY (member_key),
  CONSTRAINT uq_dim_member_user UNIQUE (user_id)
) ENGINE=InnoDB;

CREATE TABLE dim_committee (
  committee_key  INT          NOT NULL AUTO_INCREMENT,
  committee_id   VARCHAR(64)  NOT NULL,
  committee_name VARCHAR(80)  NOT NULL,
  school_year    CHAR(9)      NOT NULL,
  head_name      VARCHAR(100) NOT NULL,
  member_count   INT          NOT NULL,
  CONSTRAINT pk_dim_committee PRIMARY KEY (committee_key),
  CONSTRAINT uq_dim_committee_id UNIQUE (committee_id)
) ENGINE=InnoDB;

CREATE TABLE dim_event (
  event_key        INT          NOT NULL AUTO_INCREMENT,
  event_id         VARCHAR(64)  NOT NULL,
  event_title      VARCHAR(150) NOT NULL,
  start_hour       TINYINT      NOT NULL,         -- Manila hour
  duration_minutes INT          NOT NULL,
  CONSTRAINT pk_dim_event PRIMARY KEY (event_key),
  CONSTRAINT uq_dim_event_id UNIQUE (event_id)
) ENGINE=InnoDB;

-- Grain: one row per task (current state at the time of the ETL run).
CREATE TABLE fact_task (
  task_key      INT         NOT NULL AUTO_INCREMENT,
  task_id       VARCHAR(64) NOT NULL,
  due_date_key  INT         NOT NULL,
  committee_key INT         NOT NULL,
  member_key    INT         NOT NULL,
  status        VARCHAR(10) NOT NULL,
  review        VARCHAR(20) NOT NULL,
  task_count    TINYINT     NOT NULL DEFAULT 1,
  is_completed  TINYINT(1)  NOT NULL,
  is_approved   TINYINT(1)  NOT NULL,
  is_overdue    TINYINT(1)  NOT NULL,             -- not Done and past due when the ETL ran
  CONSTRAINT pk_fact_task PRIMARY KEY (task_key),
  CONSTRAINT uq_fact_task_id UNIQUE (task_id),
  CONSTRAINT fk_fact_task_date FOREIGN KEY (due_date_key) REFERENCES dim_date(date_key),
  CONSTRAINT fk_fact_task_committee FOREIGN KEY (committee_key) REFERENCES dim_committee(committee_key),
  CONSTRAINT fk_fact_task_member FOREIGN KEY (member_key) REFERENCES dim_member(member_key)
) ENGINE=InnoDB;

-- Grain: one row per expected member per event. Absent members get attended = 0,
-- which the operational attendance table cannot show on its own.
CREATE TABLE fact_attendance (
  attendance_key  INT        NOT NULL AUTO_INCREMENT,
  event_key       INT        NOT NULL,
  member_key      INT        NOT NULL,
  committee_key   INT        NOT NULL,
  date_key        INT        NOT NULL,
  expected_count  TINYINT    NOT NULL DEFAULT 1,
  attended        TINYINT(1) NOT NULL,
  is_manual       TINYINT(1) NOT NULL,
  minutes_late    INT        NULL,                -- minutes after the event start
  CONSTRAINT pk_fact_attendance PRIMARY KEY (attendance_key),
  CONSTRAINT uq_fact_attendance UNIQUE (event_key, member_key),
  CONSTRAINT fk_fact_att_event FOREIGN KEY (event_key) REFERENCES dim_event(event_key),
  CONSTRAINT fk_fact_att_member FOREIGN KEY (member_key) REFERENCES dim_member(member_key),
  CONSTRAINT fk_fact_att_committee FOREIGN KEY (committee_key) REFERENCES dim_committee(committee_key),
  CONSTRAINT fk_fact_att_date FOREIGN KEY (date_key) REFERENCES dim_date(date_key)
) ENGINE=InnoDB;

-- ETL bookkeeping
CREATE TABLE etl_run_log (
  run_id            INT          NOT NULL AUTO_INCREMENT,
  started_at        DATETIME(3)  NOT NULL,
  finished_at       DATETIME(3)  NULL,
  status            VARCHAR(10)  NOT NULL,       -- running / success / failed
  source_tasks      INT          NULL,
  source_attendance INT          NULL,
  facts_task        INT          NULL,
  facts_attendance  INT          NULL,
  rejected_rows     INT          NULL,
  message           VARCHAR(255) NULL,
  CONSTRAINT pk_etl_run_log PRIMARY KEY (run_id)
) ENGINE=InnoDB;

CREATE TABLE etl_rejects (
  reject_id     INT          NOT NULL AUTO_INCREMENT,
  run_id        INT          NOT NULL,
  source_table  VARCHAR(30)  NOT NULL,
  source_id     VARCHAR(64)  NOT NULL,
  reason        VARCHAR(200) NOT NULL,
  CONSTRAINT pk_etl_rejects PRIMARY KEY (reject_id)
) ENGINE=InnoDB;

CREATE INDEX ix_fact_task_committee ON fact_task (committee_key, status);
CREATE INDEX ix_fact_att_date ON fact_attendance (date_key);
