-- Triggers, functions and views (PostgreSQL version of database/02_logic.sql).

-- Change log: records who changed a task/attendance/user, even outside the app.
-- session_user = the database account that ran the statement.
CREATE OR REPLACE FUNCTION log_task_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status OR OLD.review IS DISTINCT FROM NEW.review THEN
    INSERT INTO db_change_log (table_name, row_id, operation, old_value, new_value, db_user)
    VALUES ('tasks', NEW.task_id, 'UPDATE', OLD.status || ' / ' || OLD.review,
            NEW.status || ' / ' || NEW.review, session_user);
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION log_task_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO db_change_log (table_name, row_id, operation, old_value, db_user)
  VALUES ('tasks', OLD.task_id, 'DELETE', OLD.title, session_user);
  RETURN OLD;
END $$;

CREATE OR REPLACE FUNCTION log_attendance_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO db_change_log (table_name, row_id, operation, new_value, db_user)
  VALUES ('attendance', NEW.attendance_id, 'INSERT',
          NEW.event_id || ' / ' || NEW.user_id || ' / ' || NEW.method, session_user);
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION log_user_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.role IS DISTINCT FROM NEW.role OR OLD.is_active IS DISTINCT FROM NEW.is_active THEN
    INSERT INTO db_change_log (table_name, row_id, operation, old_value, new_value, db_user)
    VALUES ('users', NEW.user_id, 'UPDATE', OLD.role || ' / active=' || OLD.is_active,
            NEW.role || ' / active=' || NEW.is_active, session_user);
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_tasks_after_update ON tasks;
DROP TRIGGER IF EXISTS trg_tasks_after_delete ON tasks;
DROP TRIGGER IF EXISTS trg_attendance_after_insert ON attendance;
DROP TRIGGER IF EXISTS trg_users_after_update ON users;
CREATE TRIGGER trg_tasks_after_update AFTER UPDATE ON tasks FOR EACH ROW EXECUTE FUNCTION log_task_update();
CREATE TRIGGER trg_tasks_after_delete AFTER DELETE ON tasks FOR EACH ROW EXECUTE FUNCTION log_task_delete();
CREATE TRIGGER trg_attendance_after_insert AFTER INSERT ON attendance FOR EACH ROW EXECUTE FUNCTION log_attendance_insert();
CREATE TRIGGER trg_users_after_update AFTER UPDATE ON users FOR EACH ROW EXECUTE FUNCTION log_user_update();

-- Manual time-in by a head. A function call is all-or-nothing: if any check
-- fails, the exception undoes everything it did.
CREATE OR REPLACE FUNCTION sp_record_manual_attendance(
  p_attendance_id varchar, p_event_id varchar, p_user_id varchar, p_entered_by varchar
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_committee varchar; v_head varchar; v_start timestamptz; v_end timestamptz;
BEGIN
  SELECT e.committee_id, c.head_id, e.starts_at, e.ends_at
    INTO v_committee, v_head, v_start, v_end
    FROM events e JOIN committees c ON c.committee_id = e.committee_id
   WHERE e.event_id = p_event_id
   FOR UPDATE OF e;
  IF v_committee IS NULL THEN RAISE EXCEPTION 'Event not found'; END IF;
  IF v_head <> p_entered_by AND NOT EXISTS (
    SELECT 1 FROM memberships WHERE committee_id = v_committee AND user_id = p_entered_by AND role = 'head'
  ) THEN RAISE EXCEPTION 'Only the committee head can enter manual attendance'; END IF;
  IF NOT EXISTS (SELECT 1 FROM memberships WHERE committee_id = v_committee AND user_id = p_user_id AND role = 'member') THEN
    RAISE EXCEPTION 'Member does not belong to this committee';
  END IF;
  INSERT INTO attendance (attendance_id, event_id, user_id, time_in, method, entered_by, validation)
  VALUES (p_attendance_id, p_event_id, p_user_id, now(), 'manual', p_entered_by,
          CASE WHEN now() BETWEEN v_start AND v_end THEN 'accepted' ELSE 'review' END);
  INSERT INTO audit_log (audit_id, actor_id, action, target, logged_at)
  VALUES ('audit-' || p_attendance_id, p_entered_by, 'manual attendance', p_user_id, now());
END $$;

CREATE OR REPLACE FUNCTION sp_committee_summary(p_committee_id varchar)
RETURNS TABLE (name varchar, total_tasks bigint, pending bigint, ongoing bigint, done bigint,
               awaiting_review bigint, overdue bigint)
LANGUAGE sql STABLE AS $$
  SELECT c.name, COUNT(t.task_id),
         COUNT(*) FILTER (WHERE t.status = 'Pending'),
         COUNT(*) FILTER (WHERE t.status = 'Ongoing'),
         COUNT(*) FILTER (WHERE t.status = 'Done'),
         COUNT(*) FILTER (WHERE t.review = 'Awaiting review'),
         COUNT(*) FILTER (WHERE t.status <> 'Done' AND t.due_date < now())
    FROM committees c LEFT JOIN tasks t ON t.committee_id = c.committee_id
   WHERE c.committee_id = p_committee_id
   GROUP BY c.committee_id, c.name;
$$;

CREATE OR REPLACE VIEW v_event_attendance AS
SELECT e.event_id, e.title, e.committee_id, e.starts_at,
       (SELECT COUNT(*) FROM memberships m WHERE m.committee_id = e.committee_id AND m.role = 'member') AS expected,
       COUNT(a.attendance_id) AS attended,
       ROUND(100.0 * COUNT(a.attendance_id) /
             NULLIF((SELECT COUNT(*) FROM memberships m WHERE m.committee_id = e.committee_id AND m.role = 'member'), 0), 1) AS rate_pct
  FROM events e LEFT JOIN attendance a ON a.event_id = e.event_id
 GROUP BY e.event_id, e.title, e.committee_id, e.starts_at;

CREATE OR REPLACE VIEW v_committee_tasks AS
SELECT c.committee_id, c.name, c.school_year,
       COUNT(t.task_id) AS total_tasks,
       COUNT(*) FILTER (WHERE t.status = 'Done') AS done_tasks,
       COUNT(*) FILTER (WHERE t.review = 'Awaiting review') AS awaiting_review
  FROM committees c LEFT JOIN tasks t ON t.committee_id = c.committee_id
 GROUP BY c.committee_id, c.name, c.school_year;
