-- Phase 7A (DEC-04 Option A / FB-05): Per-committee head/member roles on memberships.
-- Additive and idempotent for existing MariaDB 10.4 databases.
USE committee_db;

ALTER TABLE memberships
  ADD COLUMN IF NOT EXISTS role VARCHAR(10) NOT NULL DEFAULT 'member';

-- Backfill existing committee heads into memberships(role = 'head').
INSERT INTO memberships (committee_id, user_id, role)
SELECT committee_id, head_id, 'head'
  FROM committees
ON DUPLICATE KEY UPDATE role = 'head';

CREATE INDEX IF NOT EXISTS idx_memberships_user_role
  ON memberships (user_id, role, committee_id);

DROP PROCEDURE IF EXISTS sp_record_manual_attendance;
DELIMITER $$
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
DELIMITER ;

CREATE OR REPLACE VIEW v_event_attendance AS
SELECT e.event_id, e.title, e.committee_id, e.starts_at,
       (SELECT COUNT(*) FROM memberships m WHERE m.committee_id = e.committee_id AND m.role = 'member') AS expected,
       COUNT(a.attendance_id) AS attended,
       ROUND(100 * COUNT(a.attendance_id) /
             NULLIF((SELECT COUNT(*) FROM memberships m WHERE m.committee_id = e.committee_id AND m.role = 'member'), 0), 1) AS rate_pct
  FROM events e
  LEFT JOIN attendance a ON a.event_id = e.event_id
 GROUP BY e.event_id, e.title, e.committee_id, e.starts_at;
