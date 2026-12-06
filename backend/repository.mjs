// Maps between MariaDB rows and the Dataset shape the Ionic app already uses.
// Only the current school year is loaded into the app; older years stay in the
// database for history, performance testing and the data warehouse.

import { storageEnabled, uploadProof, STORED } from "./storage.mjs";

const PG = () => (process.env.DB_ENGINE || "mariadb") === "postgres";
const iso = (d) => (d instanceof Date ? d.toISOString() : d);
const date = (s) => (s ? new Date(s) : null);

// Builds a Dataset from only the rows a request needs.
// spec: { committeeIds, tasks: {where, args, limit, lock}, events: {where, args, lock},
//         attendance: {where, args}, allUsers, extraUserIds, auditActor, flagsActor }
async function queryDataset(conn, spec) {
  // PostgreSQL cannot lock the nullable side of a LEFT JOIN, so lock only the main table there.
  const lock = (on, alias) => (on ? (PG() && alias ? ` FOR UPDATE OF ${alias}` : " FOR UPDATE") : "");
  const ids = spec.committeeIds.length ? spec.committeeIds : ["__none__"];
  const [committees] = await conn.query(
    `SELECT committee_id, name, description, head_id, color, revision FROM committees WHERE committee_id IN (?)${lock(spec.lockCommittees)}`,
    [ids],
  );
  const [members] = await conn.query(
    "SELECT committee_id, user_id FROM memberships WHERE committee_id IN (?) ORDER BY joined_at, user_id",
    [ids],
  );
  let tasks = [];
  if (spec.tasks) {
    const proofCols = PG() ? "p.image_data, p.image_path" : "p.image_data";
    [tasks] = await conn.query(
      `SELECT t.*, ${proofCols} FROM tasks t LEFT JOIN task_proofs p ON p.task_id = t.task_id
        WHERE ${spec.tasks.where} ORDER BY t.due_date${spec.tasks.limit ? ` LIMIT ${Number(spec.tasks.limit)}` : ""}${lock(spec.tasks.lock, "t")}`,
      spec.tasks.args,
    );
  }
  let events = [];
  if (spec.events) {
    [events] = await conn.query(`SELECT * FROM events WHERE ${spec.events.where} ORDER BY starts_at${lock(spec.events.lock)}`, spec.events.args);
  }
  let attendance = [];
  if (spec.attendance) {
    [attendance] = await conn.query(`SELECT a.* FROM attendance a WHERE ${spec.attendance.where} ORDER BY a.time_in`, spec.attendance.args);
  }
  const userIds = new Set(spec.extraUserIds || []);
  for (const c of committees) userIds.add(c.head_id);
  for (const m of members) userIds.add(m.user_id);
  for (const t of tasks) [t.assigned_to, t.assigned_by, t.approved_by].forEach((x) => x && userIds.add(x));
  for (const a of attendance) [a.user_id, a.entered_by].forEach((x) => userIds.add(x));
  const [users] = spec.allUsers
    ? await conn.query("SELECT user_id, student_id, full_name, role, is_active FROM users ORDER BY user_id")
    : await conn.query("SELECT user_id, student_id, full_name, role, is_active FROM users WHERE user_id IN (?) ORDER BY user_id", [[...userIds, "__none__"]]);
  const [audit] = spec.auditActor
    ? await conn.query("SELECT * FROM audit_log WHERE actor_id = ? ORDER BY logged_at DESC LIMIT 100", [spec.auditActor])
    : spec.auditAll ? await conn.query("SELECT * FROM audit_log ORDER BY logged_at DESC LIMIT 300") : [[]];
  const [flags] = spec.flagsAll
    ? await conn.query("SELECT * FROM flags ORDER BY flagged_at DESC LIMIT 300")
    : spec.flagsActor ? await conn.query("SELECT * FROM flags WHERE actor_id = ? ORDER BY flagged_at DESC", [spec.flagsActor]) : [[]];
  return toDataset({ users, committees, members, tasks, events, attendance, audit, flags });
}

// Current-year committees a user can see.
async function committeesFor(conn, user, schoolYear) {
  if (user.role === "admin") {
    const [r] = await conn.query("SELECT committee_id FROM committees WHERE school_year = ?", [schoolYear]);
    return r.map((x) => x.committee_id);
  }
  const [r] = user.role === "head"
    ? await conn.query("SELECT committee_id FROM committees WHERE school_year = ? AND head_id = ?", [schoolYear, user.user_id])
    : await conn.query(
        `SELECT c.committee_id FROM committees c JOIN memberships m ON m.committee_id = c.committee_id
          WHERE c.school_year = ? AND m.user_id = ?`, [schoolYear, user.user_id]);
  return r.map((x) => x.committee_id);
}

export const ADMIN_TASK_LIMIT = 2000;

// What one person sees in the app. Members: own tasks. Heads: their committees.
// Admin: open tasks + most recent (capped), and true totals counted in SQL.
export async function loadForUser(conn, userId, schoolYear) {
  const [[user]] = await conn.query("SELECT user_id, role, is_active FROM users WHERE user_id = ?", [userId]);
  if (!user) return { user: null, data: null };
  const committeeIds = await committeesFor(conn, user, schoolYear);
  const inList = committeeIds.length ? committeeIds : ["__none__"];
  const spec = { committeeIds, extraUserIds: [userId], auditActor: user.role === "admin" ? null : userId,
    auditAll: user.role === "admin", flagsActor: userId, flagsAll: user.role === "admin", allUsers: user.role === "admin",
    events: { where: "committee_id IN (?)", args: [inList] } };
  if (user.role === "member") {
    spec.tasks = { where: "t.assigned_to = ? AND t.committee_id IN (?)", args: [userId, inList] };
    spec.attendance = { where: "a.user_id = ? AND a.event_id IN (SELECT event_id FROM events WHERE committee_id IN (?))", args: [userId, inList] };
  } else {
    // admin: unfinished/awaiting work first, then the most recent; capped
    spec.tasks = user.role === "admin"
      ? { where: `t.task_id IN (SELECT task_id FROM (SELECT task_id FROM tasks WHERE committee_id IN (?)
                ORDER BY (status <> 'Done' OR review = 'Awaiting review') DESC, due_date DESC LIMIT ${ADMIN_TASK_LIMIT}) x)`, args: [inList] }
      : { where: "t.committee_id IN (?)", args: [inList] };
    // Admin: only attendance for recent/upcoming events (older history lives in the warehouse).
    spec.attendance = user.role === "admin"
      ? { where: `a.event_id IN (SELECT event_id FROM events WHERE committee_id IN (?) AND ends_at >= ${PG() ? "now() - interval '45 days'" : "UTC_TIMESTAMP() - INTERVAL 45 DAY"})`, args: [inList] }
      : { where: "a.event_id IN (SELECT event_id FROM events WHERE committee_id IN (?))", args: [inList] };
  }
  const data = await queryDataset(conn, spec);
  const [[totals]] = await conn.query(
    `SELECT COUNT(*) total, SUM(CASE WHEN status='Pending' THEN 1 ELSE 0 END) pending,
            SUM(CASE WHEN status='Ongoing' THEN 1 ELSE 0 END) ongoing, SUM(CASE WHEN status='Done' THEN 1 ELSE 0 END) done,
            SUM(CASE WHEN review='Awaiting review' THEN 1 ELSE 0 END) awaiting, SUM(CASE WHEN review='Approved' THEN 1 ELSE 0 END) approved
       FROM tasks WHERE committee_id IN (?)${user.role === "member" ? " AND assigned_to = ?" : ""}`,
    user.role === "member" ? [inList, userId] : [inList]);
  data.meta = { taskTotals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, Number(v || 0)])),
    tasksTruncated: user.role === "admin" && Number(totals.total) > data.tasks.length };
  return { user: data.users.find((u) => u.id === userId), data };
}

// Only the rows one command touches, locked for the transaction.
export async function loadForCommand(conn, op, schoolYear) {
  const c = op.command;
  const committeeIds = new Set();
  let taskIds = [], eventIds = [], extraUsers = [op.actorId], allUsers = false, committeeTasks = false;
  const taskById = async (id) => {
    const [[t]] = await conn.query("SELECT committee_id FROM tasks WHERE task_id = ?", [id]);
    if (t) committeeIds.add(t.committee_id);
  };
  const eventById = async (id) => {
    const [[e]] = await conn.query("SELECT committee_id FROM events WHERE event_id = ?", [id]);
    if (e) committeeIds.add(e.committee_id);
  };
  if (c.type === "task.create") { committeeIds.add(c.task.committeeId); taskIds = [c.task.id]; extraUsers.push(c.task.assignedTo); }
  else if (c.type.startsWith("task.")) { await taskById(c.id); taskIds = [c.id]; if (c.type === "task.update") extraUsers.push(c.assignedTo); }
  else if (c.type === "attendance.create") { await eventById(c.record.eventId); eventIds = [c.record.eventId]; extraUsers.push(c.record.userId); }
  else if (c.type === "event.create") { committeeIds.add(c.event.committeeId); eventIds = [c.event.id]; }
  else if (c.type.startsWith("event.")) { await eventById(c.id); eventIds = [c.id]; }
  else if (c.type === "membership") { committeeIds.add(c.committeeId); extraUsers.push(c.userId); committeeTasks = true; }
  else if (c.type === "committee.create") { committeeIds.add(c.committee.id); extraUsers.push(c.committee.headId); allUsers = true; }
  else if (c.type.startsWith("committee.")) { committeeIds.add(c.id); committeeTasks = true; }
  else if (c.type.startsWith("user.")) { allUsers = true; }
  const ids = [...committeeIds];
  const inList = ids.length ? ids : ["__none__"];
  // The actor's own committees are needed for role checks (canCommittee).
  const [[actor]] = await conn.query("SELECT user_id, role FROM users WHERE user_id = ?", [op.actorId]);
  if (actor) for (const id of await committeesFor(conn, actor, schoolYear)) if (actor.role !== "admin" && !committeeIds.has(id)) committeeIds.add(id);
  const spec = {
    committeeIds: [...committeeIds], lockCommittees: committeeTasks, extraUserIds: extraUsers, allUsers,
    flagsActor: op.actorId,
    tasks: c.type === "committee.delete"
      ? { where: "t.committee_id IN (?)", args: [inList], limit: 1 } // any task blocks deletion
      : committeeTasks
      ? { where: "t.committee_id IN (?) AND t.status <> 'Done'", args: [inList], lock: true } // unfinished work
      : { where: "t.task_id IN (?)", args: [[...taskIds, "__none__"]], lock: true },
    events: committeeTasks
      ? { where: "committee_id IN (?)", args: [inList] }
      : { where: "event_id IN (?) OR event_id = ?", args: [[...eventIds, "__none__"], "__none__"], lock: eventIds.length > 0 },
    attendance: { where: "a.event_id IN (?)", args: [[...eventIds, "__none__"]] },
  };
  if (c.type === "event.create") spec.events = { where: "event_id = ? OR qr_token = ?", args: [c.event.id, c.event.qrToken] };
  return queryDataset(conn, spec);
}

// Full dataset (kept for tools and comparisons).
export async function loadDataset(conn, schoolYear) {

  const [users] = await conn.query(
    "SELECT user_id, student_id, full_name, role, is_active FROM users ORDER BY user_id",
  );
  const [committees] = await conn.query(
    "SELECT committee_id, name, description, head_id, color, revision FROM committees WHERE school_year = ?",
    [schoolYear],
  );
  const ids = committees.map((c) => c.committee_id);
  const inList = ids.length ? ids : ["__none__"];
  const [members] = await conn.query(
    "SELECT committee_id, user_id FROM memberships WHERE committee_id IN (?) ORDER BY joined_at, user_id",
    [inList],
  );
  const proofCols = PG() ? "p.image_data, p.image_path" : "p.image_data";
  const [tasks] = await conn.query(
    `SELECT t.*, ${proofCols} FROM tasks t LEFT JOIN task_proofs p ON p.task_id = t.task_id
      WHERE t.committee_id IN (?) ORDER BY t.due_date`,
    [inList],
  );
  const [events] = await conn.query(
    "SELECT * FROM events WHERE committee_id IN (?) ORDER BY starts_at",
    [inList],
  );
  const [attendance] = await conn.query(
    `SELECT a.* FROM attendance a JOIN events e ON e.event_id = a.event_id
      WHERE e.committee_id IN (?) ORDER BY a.time_in`,
    [inList],
  );
  const [audit] = await conn.query(
    "SELECT * FROM audit_log ORDER BY logged_at DESC LIMIT 300",
  );
  const [flags] = await conn.query("SELECT * FROM flags ORDER BY flagged_at DESC");

  return toDataset({ users, committees, members, tasks, events, attendance, audit, flags });
}

function toDataset({ users, committees, members, tasks, events, attendance, audit, flags }) {
  const byCommittee = new Map(committees.map((c) => [c.committee_id, []]));
  const byUser = new Map();
  for (const m of members) {
    byCommittee.get(m.committee_id).push(m.user_id);
    if (!byUser.has(m.user_id)) byUser.set(m.user_id, []);
    byUser.get(m.user_id).push(m.committee_id);
  }
  // Heads see their committees through headId; the app also lists them in committeeIds.
  for (const c of committees) {
    if (!byUser.has(c.head_id)) byUser.set(c.head_id, []);
    if (!byUser.get(c.head_id).includes(c.committee_id)) byUser.get(c.head_id).push(c.committee_id);
  }

  return {
    users: users.map((u) => ({
      id: u.user_id,
      studentId: u.student_id,
      name: u.full_name,
      role: u.role,
      active: !!u.is_active,
      committeeIds: byUser.get(u.user_id) || [],
    })),
    committees: committees.map((c) => ({
      id: c.committee_id,
      name: c.name,
      description: c.description || "",
      headId: c.head_id,
      memberIds: byCommittee.get(c.committee_id),
      color: c.color,
      revision: c.revision,
    })),
    tasks: tasks.map((t) => ({
      id: t.task_id,
      title: t.title,
      committeeId: t.committee_id,
      assignedTo: t.assigned_to,
      assignedBy: t.assigned_by,
      dueDate: iso(t.due_date),
      status: t.status,
      review: t.review,
      ...(t.return_reason ? { reason: t.return_reason } : {}),
      ...(t.image_path ? { proof: STORED + t.image_path } : t.image_data ? { proof: t.image_data } : {}),
      ...(t.approved_by ? { approvedBy: t.approved_by } : {}),
      updatedAt: iso(t.updated_at),
      revision: t.revision,
    })),
    events: events.map((e) => ({
      id: e.event_id,
      title: e.title,
      committeeId: e.committee_id,
      date: iso(e.event_date),
      start: iso(e.starts_at),
      end: iso(e.ends_at),
      qrToken: e.qr_token,
      createdBy: e.created_by,
      revision: e.revision,
    })),
    attendance: attendance.map((a) => ({
      id: a.attendance_id,
      eventId: a.event_id,
      userId: a.user_id,
      timeIn: iso(a.time_in),
      method: a.method,
      enteredBy: a.entered_by,
      validation: a.validation,
    })),
    audit: audit.map((a) => ({
      id: a.audit_id,
      actorId: a.actor_id,
      action: a.action,
      target: a.target || "",
      time: iso(a.logged_at),
    })),
    flags: flags.map((f) => ({
      id: f.flag_id,
      actorId: f.actor_id,
      target: f.target || "",
      message: f.message,
      acknowledged: !!f.acknowledged,
      time: iso(f.flagged_at),
    })),
    seen: [],
  };
}

const index = (list) => new Map(list.map((x) => [x.id, x]));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Writes the difference between two datasets. Must run inside a transaction.
export async function saveChanges(conn, before, after, ctx) {
  const { schoolYear, defaultPasswordHash, operationId, actorId } = ctx;

  // users
  const oldUsers = index(before.users);
  const newUsers = index(after.users);
  for (const u of after.users) {
    const old = oldUsers.get(u.id);
    if (!old) {
      await conn.query(
        "INSERT INTO users (user_id, student_id, full_name, role, is_active, password_hash) VALUES (?,?,?,?,?,?)",
        [u.id, u.studentId, u.name, u.role, !!u.active, defaultPasswordHash],
      );
    } else if (old.studentId !== u.studentId || old.name !== u.name || old.role !== u.role || old.active !== u.active) {
      await conn.query(
        "UPDATE users SET student_id=?, full_name=?, role=?, is_active=? WHERE user_id=?",
        [u.studentId, u.name, u.role, !!u.active, u.id],
      );
    }
  }

  // committees (current school year only)
  const oldCommittees = index(before.committees);
  const newCommittees = index(after.committees);
  for (const c of after.committees) {
    const old = oldCommittees.get(c.id);
    if (!old) {
      await conn.query(
        "INSERT INTO committees (committee_id, name, description, head_id, color, school_year, revision) VALUES (?,?,?,?,?,?,?)",
        [c.id, c.name, c.description || null, c.headId, c.color || "#17665d", schoolYear, c.revision || 0],
      );
    } else if (old.name !== c.name || old.description !== c.description || old.headId !== c.headId || (old.revision || 0) !== (c.revision || 0)) {
      await conn.query(
        "UPDATE committees SET name=?, description=?, head_id=?, revision=? WHERE committee_id=?",
        [c.name, c.description || null, c.headId, c.revision || 0, c.id],
      );
    }
  }

  // memberships
  const pairs = (list) => new Set(list.flatMap((c) => c.memberIds.map((m) => `${c.id}|${m}`)));
  const oldPairs = pairs(before.committees);
  const newPairs = pairs(after.committees);
  for (const p of oldPairs) {
    if (!newPairs.has(p)) {
      const [cid, uid] = p.split("|");
      await conn.query("DELETE FROM memberships WHERE committee_id=? AND user_id=?", [cid, uid]);
    }
  }
  for (const p of newPairs) {
    if (!oldPairs.has(p)) {
      const [cid, uid] = p.split("|");
      await conn.query("INSERT INTO memberships (committee_id, user_id) VALUES (?,?)", [cid, uid]);
    }
  }

  // tasks and proofs
  const oldTasks = index(before.tasks);
  const newTasks = index(after.tasks);
  for (const t of before.tasks) {
    if (!newTasks.has(t.id)) await conn.query("DELETE FROM tasks WHERE task_id=?", [t.id]);
  }
  for (const t of after.tasks) {
    const old = oldTasks.get(t.id);
    const row = [t.title, t.committeeId, t.assignedTo, t.assignedBy, date(t.dueDate), t.status, t.review,
      t.reason || null, t.approvedBy || null, t.revision, date(t.updatedAt) || new Date()];
    if (!old) {
      await conn.query(
        `INSERT INTO tasks (title, committee_id, assigned_to, assigned_by, due_date, status, review,
          return_reason, approved_by, revision, updated_at, task_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        [...row, t.id],
      );
    } else {
      const { proof: _a, ...oldRest } = old;
      const { proof: _b, ...newRest } = t;
      if (!same(oldRest, newRest)) {
        await conn.query(
          `UPDATE tasks SET title=?, committee_id=?, assigned_to=?, assigned_by=?, due_date=?, status=?, review=?,
            return_reason=?, approved_by=?, revision=?, updated_at=? WHERE task_id=?`,
          [...row, t.id],
        );
      }
    }
    if (t.proof && t.proof !== old?.proof) {
      if (PG() && storageEnabled() && t.proof.startsWith("data:")) {
        const path = await uploadProof(t.id, t.proof);
        await conn.query(
          `INSERT INTO task_proofs (task_id, image_data, image_path, uploaded_at) VALUES (?,NULL,?,?)
           ON CONFLICT (task_id) DO UPDATE SET image_data = NULL, image_path = EXCLUDED.image_path, uploaded_at = EXCLUDED.uploaded_at`,
          [t.id, path, new Date()],
        );
      } else {
        await conn.query(
          PG()
            ? "INSERT INTO task_proofs (task_id, image_data, image_path, uploaded_at) VALUES (?,?,NULL,?) ON CONFLICT (task_id) DO UPDATE SET image_data = EXCLUDED.image_data, image_path = NULL, uploaded_at = EXCLUDED.uploaded_at"
            : "REPLACE INTO task_proofs (task_id, image_data, uploaded_at) VALUES (?,?,?)",
          [t.id, t.proof, new Date()],
        );
      }
    }
  }

  // events
  const oldEvents = index(before.events);
  const newEvents = index(after.events);
  for (const e of before.events) {
    if (!newEvents.has(e.id)) await conn.query("DELETE FROM events WHERE event_id=?", [e.id]);
  }
  for (const e of after.events) {
    const old = oldEvents.get(e.id);
    const row = [e.title, e.committeeId, date(e.date), date(e.start), date(e.end), e.qrToken, e.createdBy, e.revision || 0];
    if (!old) {
      await conn.query(
        `INSERT INTO events (title, committee_id, event_date, starts_at, ends_at, qr_token, created_by, revision, event_id)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [...row, e.id],
      );
    } else if (!same(old, e)) {
      await conn.query(
        `UPDATE events SET title=?, committee_id=?, event_date=?, starts_at=?, ends_at=?, qr_token=?, created_by=?, revision=?
          WHERE event_id=?`,
        [...row, e.id],
      );
    }
  }

  // attendance (insert only: history is never edited)
  const oldAttendance = index(before.attendance);
  for (const a of after.attendance) {
    if (!oldAttendance.has(a.id)) {
      await conn.query(
        `INSERT INTO attendance (attendance_id, event_id, user_id, time_in, method, entered_by, validation)
         VALUES (?,?,?,?,?,?,?)`,
        [a.id, a.eventId, a.userId, date(a.timeIn), a.method, a.enteredBy, a.validation],
      );
    }
  }

  // committees removed last, after their tasks/events/memberships
  for (const c of before.committees) {
    if (!newCommittees.has(c.id)) await conn.query("DELETE FROM committees WHERE committee_id=?", [c.id]);
  }
  for (const u of before.users) {
    if (!newUsers.has(u.id)) await conn.query("DELETE FROM users WHERE user_id=?", [u.id]);
  }

  // flags
  const oldFlags = index(before.flags);
  for (const f of after.flags) {
    const old = oldFlags.get(f.id);
    if (!old) {
      await conn.query(
        "INSERT INTO flags (flag_id, actor_id, target, message, acknowledged, flagged_at) VALUES (?,?,?,?,?,?)",
        [f.id, f.actorId, f.target || null, f.message, !!f.acknowledged, date(f.time)],
      );
    } else if (old.acknowledged !== f.acknowledged) {
      await conn.query("UPDATE flags SET acknowledged=? WHERE flag_id=?", [!!f.acknowledged, f.id]);
    }
  }

  // audit (append only)
  const oldAudit = new Set(before.audit.map((a) => a.id));
  for (const a of after.audit) {
    if (!oldAudit.has(a.id)) {
      await conn.query(
        "INSERT INTO audit_log (audit_id, actor_id, action, target, logged_at) VALUES (?,?,?,?,?)",
        [a.id, a.actorId, a.action, (a.target || "").slice(0, 200), date(a.time)],
      );
    }
  }

  await conn.query(
    "INSERT INTO processed_operations (operation_id, actor_id) VALUES (?,?)",
    [operationId, actorId],
  );
}
