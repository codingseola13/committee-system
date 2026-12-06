-- Data warehouse for PostgreSQL / Supabase: star schema in schema "dw".
-- facts: fact_task, fact_attendance · dimensions: dim_date, dim_member, dim_committee, dim_event
CREATE SCHEMA IF NOT EXISTS dw;
DROP TABLE IF EXISTS dw.fact_attendance, dw.fact_task, dw.dim_event, dw.dim_committee, dw.dim_member, dw.dim_date, dw.etl_run_log, dw.etl_rejects CASCADE;

CREATE TABLE dw.dim_date (
  date_key         integer         NOT NULL,          -- YYYYMMDD in Manila time
  full_date        DATE        NOT NULL,
  day_name         VARCHAR(9)  NOT NULL,
  month_no         smallint     NOT NULL,
  month_name       VARCHAR(9)  NOT NULL,
  year_month_label CHAR(7)     NOT NULL,          -- e.g. 2025-03
  school_year      CHAR(9)     NOT NULL,          -- August to July
  semester         VARCHAR(12) NOT NULL,
  is_weekend       smallint NOT NULL,
  CONSTRAINT pk_dim_date PRIMARY KEY (date_key)
);

CREATE TABLE dw.dim_member (
  member_key   integer GENERATED ALWAYS AS IDENTITY,
  user_id      VARCHAR(64) NOT NULL,
  student_id   VARCHAR(20) NOT NULL,
  role         VARCHAR(10) NOT NULL,
  is_active    smallint  NOT NULL,
  cohort_year  smallint    NULL,                  -- from the student ID, e.g. 2025
  CONSTRAINT pk_dim_member PRIMARY KEY (member_key),
  CONSTRAINT uq_dim_member_user UNIQUE (user_id)
);

CREATE TABLE dw.dim_committee (
  committee_key  integer GENERATED ALWAYS AS IDENTITY,
  committee_id   VARCHAR(64)  NOT NULL,
  committee_name VARCHAR(80)  NOT NULL,
  school_year    CHAR(9)      NOT NULL,
  head_name      VARCHAR(100) NOT NULL,
  member_count   integer          NOT NULL,
  CONSTRAINT pk_dim_committee PRIMARY KEY (committee_key),
  CONSTRAINT uq_dim_committee_id UNIQUE (committee_id)
);

CREATE TABLE dw.dim_event (
  event_key        integer GENERATED ALWAYS AS IDENTITY,
  event_id         VARCHAR(64)  NOT NULL,
  event_title      VARCHAR(150) NOT NULL,
  start_hour       smallint      NOT NULL,         -- Manila hour
  duration_minutes integer          NOT NULL,
  CONSTRAINT pk_dim_event PRIMARY KEY (event_key),
  CONSTRAINT uq_dim_event_id UNIQUE (event_id)
);

-- Grain: one row per task (current state at the time of the ETL run).
CREATE TABLE dw.fact_task (
  task_key      integer GENERATED ALWAYS AS IDENTITY,
  task_id       VARCHAR(64) NOT NULL,
  due_date_key  integer         NOT NULL,
  committee_key integer         NOT NULL,
  member_key    integer         NOT NULL,
  status        VARCHAR(10) NOT NULL,
  review        VARCHAR(20) NOT NULL,
  task_count    smallint     NOT NULL DEFAULT 1,
  is_completed  smallint  NOT NULL,
  is_approved   smallint  NOT NULL,
  is_overdue    smallint  NOT NULL,             -- not Done and past due when the ETL ran
  CONSTRAINT pk_fact_task PRIMARY KEY (task_key),
  CONSTRAINT uq_fact_task_id UNIQUE (task_id),
  CONSTRAINT fk_fact_task_date FOREIGN KEY (due_date_key) REFERENCES dw.dim_date(date_key),
  CONSTRAINT fk_fact_task_committee FOREIGN KEY (committee_key) REFERENCES dw.dim_committee(committee_key),
  CONSTRAINT fk_fact_task_member FOREIGN KEY (member_key) REFERENCES dw.dim_member(member_key)
);

-- Grain: one row per expected member per event. Absent members get attended = 0,
-- which the operational attendance table cannot show on its own.
CREATE TABLE dw.fact_attendance (
  attendance_key  integer GENERATED ALWAYS AS IDENTITY,
  event_key       integer        NOT NULL,
  member_key      integer        NOT NULL,
  committee_key   integer        NOT NULL,
  date_key        integer        NOT NULL,
  expected_count  smallint    NOT NULL DEFAULT 1,
  attended        smallint NOT NULL,
  is_manual       smallint NOT NULL,
  minutes_late    integer        NULL,                -- minutes after the event start
  CONSTRAINT pk_fact_attendance PRIMARY KEY (attendance_key),
  CONSTRAINT uq_fact_attendance UNIQUE (event_key, member_key),
  CONSTRAINT fk_fact_att_event FOREIGN KEY (event_key) REFERENCES dw.dim_event(event_key),
  CONSTRAINT fk_fact_att_member FOREIGN KEY (member_key) REFERENCES dw.dim_member(member_key),
  CONSTRAINT fk_fact_att_committee FOREIGN KEY (committee_key) REFERENCES dw.dim_committee(committee_key),
  CONSTRAINT fk_fact_att_date FOREIGN KEY (date_key) REFERENCES dw.dim_date(date_key)
);

-- ETL bookkeeping
CREATE TABLE dw.etl_run_log (
  run_id            integer GENERATED ALWAYS AS IDENTITY,
  started_at        timestamptz(3)  NOT NULL,
  finished_at       timestamptz(3)  NULL,
  status            VARCHAR(10)  NOT NULL,       -- running / success / failed
  source_tasks      integer          NULL,
  source_attendance integer          NULL,
  facts_task        integer          NULL,
  facts_attendance  integer          NULL,
  rejected_rows     integer          NULL,
  message           VARCHAR(255) NULL,
  CONSTRAINT pk_etl_run_log PRIMARY KEY (run_id)
);

CREATE TABLE dw.etl_rejects (
  reject_id     integer GENERATED ALWAYS AS IDENTITY,
  run_id        integer          NOT NULL,
  source_table  VARCHAR(30)  NOT NULL,
  source_id     VARCHAR(64)  NOT NULL,
  reason        VARCHAR(200) NOT NULL,
  CONSTRAINT pk_etl_rejects PRIMARY KEY (reject_id)
);

CREATE INDEX ix_fact_task_committee ON dw.fact_task (committee_key, status);
CREATE INDEX ix_fact_att_date ON dw.fact_attendance (date_key);
