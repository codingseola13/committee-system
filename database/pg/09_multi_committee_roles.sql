-- Phase 7A (DEC-04 Option A / FB-05): Per-committee head/member roles on memberships.
-- Additive and idempotent for existing PostgreSQL 16 / Supabase databases.
-- Preserves existing accounts, committees.head_id, and member rows.

ALTER TABLE memberships
  ADD COLUMN IF NOT EXISTS role varchar(10) NOT NULL DEFAULT 'member';

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ck_memberships_role'
  ) THEN
    ALTER TABLE memberships
      ADD CONSTRAINT ck_memberships_role CHECK (role IN ('member','head'));
  END IF;
END $$;

-- Backfill existing committee heads into memberships(role = 'head').
INSERT INTO memberships (committee_id, user_id, role)
SELECT committee_id, head_id, 'head'
  FROM committees
ON CONFLICT (committee_id, user_id) DO UPDATE SET role = 'head';

CREATE INDEX IF NOT EXISTS idx_memberships_user_role
  ON memberships (user_id, role, committee_id);

-- Update RLS helpers so a single non-admin user can hold Head in Committee A
-- and Member in Committee B with strict per-committee boundaries.
CREATE OR REPLACE FUNCTION app.head_committees() RETURNS varchar[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT coalesce(array_agg(DISTINCT committee_id), '{}') FROM (
     SELECT committee_id FROM committees WHERE head_id = app.uid()
     UNION
     SELECT committee_id FROM memberships WHERE user_id = app.uid() AND role = 'head'
   ) h $$;

CREATE OR REPLACE FUNCTION app.member_committees() RETURNS varchar[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT coalesce(array_agg(committee_id), '{}') FROM memberships WHERE user_id = app.uid() AND role = 'member' $$;

-- Update manual attendance procedure & event attendance view for per-committee roles.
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
  ) THEN
    RAISE EXCEPTION 'Only the committee head can enter manual attendance';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM memberships WHERE committee_id = v_committee AND user_id = p_user_id AND role = 'member') THEN
    RAISE EXCEPTION 'Member does not belong to this committee';
  END IF;
  INSERT INTO attendance (attendance_id, event_id, user_id, time_in, method, entered_by, validation)
  VALUES (p_attendance_id, p_event_id, p_user_id, now(), 'manual', p_entered_by,
          CASE WHEN now() BETWEEN v_start AND v_end THEN 'accepted' ELSE 'review' END);
  INSERT INTO audit_log (audit_id, actor_id, action, target, logged_at)
  VALUES ('audit-' || p_attendance_id, p_entered_by, 'manual attendance', p_user_id, now());
END $$;

CREATE OR REPLACE VIEW v_event_attendance AS
SELECT e.event_id, e.title, e.committee_id, e.starts_at,
       (SELECT COUNT(*) FROM memberships m WHERE m.committee_id = e.committee_id AND m.role = 'member') AS expected,
       COUNT(a.attendance_id) AS attended,
       ROUND(100.0 * COUNT(a.attendance_id) /
             NULLIF((SELECT COUNT(*) FROM memberships m WHERE m.committee_id = e.committee_id AND m.role = 'member'), 0), 1) AS rate_pct
  FROM events e LEFT JOIN attendance a ON a.event_id = e.event_id
 GROUP BY e.event_id, e.title, e.committee_id, e.starts_at;
