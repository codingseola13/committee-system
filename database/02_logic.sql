-- Triggers, views and stored procedures for committee_db
USE committee_db;

-- Safe to run again
DROP TRIGGER IF EXISTS trg_tasks_after_update;
DROP TRIGGER IF EXISTS trg_tasks_after_delete;
DROP TRIGGER IF EXISTS trg_attendance_after_insert;
DROP TRIGGER IF EXISTS trg_users_after_update;
DROP PROCEDURE IF EXISTS sp_record_manual_attendance;
DROP PROCEDURE IF EXISTS sp_committee_summary;

DELIMITER $$

-- Log every status/review change on a task, whoever makes it.
-- USER() is the account that ran the statement; CURRENT_USER() would be the trigger owner.
CREATE TRIGGER trg_tasks_after_update AFTER UPDATE ON tasks
FOR EACH ROW
BEGIN
  IF NOT (OLD.status <=> NEW.status) OR NOT (OLD.review <=> NEW.review) THEN
    INSERT INTO db_change_log (table_name, row_id, operation, old_value, new_value, db_user)
    VALUES ('tasks', NEW.task_id, 'UPDATE',
            CONCAT(OLD.status, ' / ', OLD.review),
            CONCAT(NEW.status, ' / ', NEW.review),
            USER());
  END IF;
END$$

CREATE TRIGGER trg_tasks_after_delete AFTER DELETE ON tasks
FOR EACH ROW
BEGIN
  INSERT INTO db_change_log (table_name, row_id, operation, old_value, new_value, db_user)
  VALUES ('tasks', OLD.task_id, 'DELETE', OLD.title, NULL, USER());
END$$

CREATE TRIGGER trg_attendance_after_insert AFTER INSERT ON attendance
FOR EACH ROW
BEGIN
  INSERT INTO db_change_log (table_name, row_id, operation, old_value, new_value, db_user)
  VALUES ('attendance', NEW.attendance_id, 'INSERT', NULL,
          CONCAT(NEW.event_id, ' / ', NEW.user_id, ' / ', NEW.method),
          USER());
END$$

CREATE TRIGGER trg_users_after_update AFTER UPDATE ON users
FOR EACH ROW
BEGIN
  IF NOT (OLD.role <=> NEW.role) OR NOT (OLD.is_active <=> NEW.is_active) THEN
    INSERT INTO db_change_log (table_name, row_id, operation, old_value, new_value, db_user)
    VALUES ('users', NEW.user_id, 'UPDATE',
            CONCAT(OLD.role, ' / active=', OLD.is_active),
            CONCAT(NEW.role, ' / active=', NEW.is_active),
            USER());
  END IF;
END$$

-- Manual time-in recorded by a head. Everything happens in one transaction:
-- if any check fails, nothing is written.
CREATE PROCEDURE sp_record_manual_attendance(
  IN p_attendance_id VARCHAR(64),
  IN p_event_id      VARCHAR(64),
  IN p_user_id       VARCHAR(64),
  IN p_entered_by    VARCHAR(64)
)
BEGIN
  DECLARE v_committee VARCHAR(64);
  DECLARE v_head VARCHAR(64);
  DECLARE v_start DATETIME(3);
  DECLARE v_end DATETIME(3);
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    RESIGNAL;
  END;

  START TRANSACTION;
  SELECT e.committee_id, c.head_id, e.starts_at, e.ends_at
    INTO v_committee, v_head, v_start, v_end
    FROM events e JOIN committees c ON c.committee_id = e.committee_id
   WHERE e.event_id = p_event_id
   FOR UPDATE;

  IF v_committee IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Event not found';
  END IF;
  IF v_head <> p_entered_by AND NOT EXISTS (
    SELECT 1 FROM memberships WHERE committee_id = v_committee AND user_id = p_entered_by AND role = 'head'
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Only the committee head can enter manual attendance';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM memberships WHERE committee_id = v_committee AND user_id = p_user_id AND role = 'member') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Member does not belong to this committee';
  END IF;

  INSERT INTO attendance (attendance_id, event_id, user_id, time_in, method, entered_by, validation)
  VALUES (p_attendance_id, p_event_id, p_user_id, UTC_TIMESTAMP(3), 'manual', p_entered_by,
          IF(UTC_TIMESTAMP(3) BETWEEN v_start AND v_end, 'accepted', 'review'));

  INSERT INTO audit_log (audit_id, actor_id, action, target, logged_at)
  VALUES (CONCAT('audit-', p_attendance_id), p_entered_by, 'manual attendance', p_user_id, UTC_TIMESTAMP(3));
  COMMIT;
END$$

-- Quick per-committee summary used by heads and in testing.
CREATE PROCEDURE sp_committee_summary(IN p_committee_id VARCHAR(64))
BEGIN
  SELECT c.name,
         COUNT(t.task_id) AS total_tasks,
         SUM(t.status = 'Pending') AS pending,
         SUM(t.status = 'Ongoing') AS ongoing,
         SUM(t.status = 'Done') AS done,
         SUM(t.review = 'Awaiting review') AS awaiting_review,
         SUM(t.status <> 'Done' AND t.due_date < UTC_TIMESTAMP(3)) AS overdue
    FROM committees c
    LEFT JOIN tasks t ON t.committee_id = c.committee_id
   WHERE c.committee_id = p_committee_id
   GROUP BY c.committee_id, c.name;
END$$

DELIMITER ;

-- Attendance rate per event: people who timed in / members of that committee.
CREATE OR REPLACE VIEW v_event_attendance AS
SELECT e.event_id, e.title, e.committee_id, e.starts_at,
       (SELECT COUNT(*) FROM memberships m WHERE m.committee_id = e.committee_id AND m.role = 'member') AS expected,
       COUNT(a.attendance_id) AS attended,
       ROUND(100 * COUNT(a.attendance_id) /
             NULLIF((SELECT COUNT(*) FROM memberships m WHERE m.committee_id = e.committee_id AND m.role = 'member'), 0), 1) AS rate_pct
  FROM events e
  LEFT JOIN attendance a ON a.event_id = e.event_id
 GROUP BY e.event_id, e.title, e.committee_id, e.starts_at;

CREATE OR REPLACE VIEW v_committee_tasks AS
SELECT c.committee_id, c.name, c.school_year,
       COUNT(t.task_id) AS total_tasks,
       SUM(t.status = 'Done') AS done_tasks,
       SUM(t.review = 'Awaiting review') AS awaiting_review
  FROM committees c
  LEFT JOIN tasks t ON t.committee_id = c.committee_id
 GROUP BY c.committee_id, c.name, c.school_year;
