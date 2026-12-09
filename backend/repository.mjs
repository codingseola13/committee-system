// Maps between MariaDB rows and the Dataset shape the Ionic app already uses.
// Only the current school year is loaded into the app; older years stay in the
// database for history, performance testing and the data warehouse.

import { createHash } from "node:crypto";
import { storageEnabled, uploadProof, STORED } from "./storage.mjs";
import { applyCommand, ConflictError, reconcileDeferredAttendance } from "../src/app/core/domain.ts";

const PG = () => (process.env.DB_ENGINE || "mariadb") === "postgres";
const iso = (d) => (d instanceof Date ? d.toISOString() : d);
const date = (s) => (s ? new Date(s) : null);
const isMissingTable = (e) => e?.code === "ER_NO_SUCH_TABLE" || e?.pgCode === "42P01";
const isMissingColumn = (e) => e?.code === "ER_BAD_FIELD_ERROR" || e?.pgCode === "42703";
const isMissingFunc = (e) => e?.pgCode === "42883";

// On PostgreSQL, catching an error inside a transaction aborts the transaction
// unless guarded by a SAVEPOINT. This keeps graceful pre-migration fallbacks safe.
let spSeq = 0;
async function tryOptional(conn, isExpectedErr, primary, fallback, inTx = false) {
  if (!PG() || !inTx) {
    try {
      return await primary();
    } catch (e) {
      if (!isExpectedErr(e)) throw e;
      return fallback ? fallback() : [];
    }
  }
  const sp = `sp_opt_${++spSeq}`;
  await conn.query(`SAVEPOINT ${sp}`);
  try {
    const res = await primary();
    await conn.query(`RELEASE SAVEPOINT ${sp}`);
    return res;
  } catch (e) {
    await conn.query(`ROLLBACK TO SAVEPOINT ${sp}`).catch(() => {});
    if (!isExpectedErr(e)) throw e;
    await conn.query(`RELEASE SAVEPOINT ${sp}`).catch(() => {});
    return fallback ? fallback() : [];
  }
}

async function loadCommitteeDirectory(conn, schoolYear, inTx = false) {
  if (PG()) {
    const rows = await tryOptional(
      conn,
      isMissingFunc,
      async () => (await conn.query("SELECT committee_id, name, color FROM app.committee_directory(?)", [schoolYear]))[0],
      async () => (await conn.query("SELECT committee_id, name, color FROM committees WHERE school_year = ? ORDER BY name", [schoolYear]))[0],
      inTx,
    );
    return rows.map((c) => ({ id: c.committee_id, name: c.name, color: c.color }));
  }
  const [rows] = await conn.query(
    "SELECT committee_id, name, color FROM committees WHERE school_year = ? ORDER BY name",
    [schoolYear],
  );
  return rows.map((c) => ({ id: c.committee_id, name: c.name, color: c.color }));
}

async function queryMemberships(conn, ids, inTx = false) {
  return tryOptional(
    conn,
    isMissingColumn,
    async () => (await conn.query("SELECT committee_id, user_id, role FROM memberships WHERE committee_id IN (?) ORDER BY joined_at, user_id", [ids]))[0],
    async () => (await conn.query("SELECT committee_id, user_id, 'member' AS role FROM memberships WHERE committee_id IN (?) ORDER BY joined_at, user_id", [ids]))[0],
    inTx,
  );
}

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
  const inTx = !!spec.inTx;
  const members = await queryMemberships(conn, ids, inTx);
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
  let pendingAttendance = [];
  if (spec.pendingAttendance) {
    pendingAttendance = await tryOptional(
      conn,
      isMissingTable,
      async () => (await conn.query(`SELECT * FROM pending_offline_attendance WHERE ${spec.pendingAttendance.where} ORDER BY time_in`, spec.pendingAttendance.args))[0],
      async () => [],
      inTx,
    );
  }
  let collaborations = [];
  if (spec.collaborations) {
    collaborations = await tryOptional(
      conn,
      isMissingTable,
      async () => (await conn.query(`SELECT * FROM collaborations WHERE ${spec.collaborations.where} ORDER BY updated_at DESC${lock(spec.collaborations.lock)}`, spec.collaborations.args))[0],
      async () => [],
      inTx,
    );
  }
  const committeeDirectory = spec.schoolYear
    ? await loadCommitteeDirectory(conn, spec.schoolYear, inTx)
    : committees.map((c) => ({ id: c.committee_id, name: c.name, color: c.color }));
  const userIds = new Set(spec.extraUserIds || []);
  for (const c of committees) userIds.add(c.head_id);
  for (const m of members) userIds.add(m.user_id);
  for (const t of tasks) [t.assigned_to, t.assigned_by, t.approved_by].forEach((x) => x && userIds.add(x));
  for (const a of attendance) [a.user_id, a.entered_by].forEach((x) => userIds.add(x));
  for (const p of pendingAttendance) [p.user_id, p.entered_by].forEach((x) => userIds.add(x));
  for (const col of collaborations) {
    [col.requested_by, col.owner_approved_by, col.partner_approved_by, col.admin_approved_by, col.revoked_by]
      .forEach((x) => x && userIds.add(x));
  }
  const [users] = spec.allUsers
    ? await conn.query("SELECT user_id, student_id, full_name, role, is_active FROM users ORDER BY user_id")
    : await conn.query("SELECT user_id, student_id, full_name, role, is_active FROM users WHERE user_id IN (?) ORDER BY user_id", [[...userIds, "__none__"]]);
  const [audit] = spec.auditActor
    ? await conn.query("SELECT * FROM audit_log WHERE actor_id = ? ORDER BY logged_at DESC LIMIT 100", [spec.auditActor])
    : spec.auditAll ? await conn.query("SELECT * FROM audit_log ORDER BY logged_at DESC LIMIT 300") : [[]];
  const [flags] = spec.flagId
    ? await conn.query("SELECT * FROM flags WHERE flag_id = ?", [spec.flagId])
    : spec.flagsAll
    ? await conn.query("SELECT * FROM flags ORDER BY flagged_at DESC LIMIT 300")
    : spec.flagsActor ? await conn.query("SELECT * FROM flags WHERE actor_id = ? ORDER BY flagged_at DESC", [spec.flagsActor]) : [[]];
  return toDataset({ users, committees, members, tasks, events, attendance, pendingAttendance, collaborations, committeeDirectory, audit, flags });
}

// Per-committee roles for a user in the current school year (DEC-04 Option A).
async function committeeRolesFor(conn, user, schoolYear, inTx = false) {
  if (user.role === "admin") {
    const [r] = await conn.query("SELECT committee_id FROM committees WHERE school_year = ?", [schoolYear]);
    const all = r.map((x) => x.committee_id);
    return { headIds: [], memberIds: [], allIds: all };
  }
  const [primaryHeads] = await conn.query(
    "SELECT committee_id FROM committees WHERE school_year = ? AND head_id = ?",
    [schoolYear, user.user_id],
  );
  const memberRows = await tryOptional(
    conn,
    isMissingColumn,
    async () => (await conn.query(
      `SELECT c.committee_id, m.role FROM committees c JOIN memberships m ON m.committee_id = c.committee_id
        WHERE c.school_year = ? AND m.user_id = ?`,
      [schoolYear, user.user_id],
    ))[0],
    async () => (await conn.query(
      `SELECT c.committee_id, 'member' AS role FROM committees c JOIN memberships m ON m.committee_id = c.committee_id
        WHERE c.school_year = ? AND m.user_id = ?`,
      [schoolYear, user.user_id],
    ))[0],
    inTx,
  );
  const headSet = new Set(primaryHeads.map((x) => x.committee_id));
  for (const r of memberRows) if (r.role === "head") headSet.add(r.committee_id);
  const memberSet = new Set();
  for (const r of memberRows) if (r.role !== "head" && !headSet.has(r.committee_id)) memberSet.add(r.committee_id);
  const headIds = [...headSet];
  const memberIds = [...memberSet];
  return { headIds, memberIds, allIds: [...new Set([...headIds, ...memberIds])] };
}

export async function streamScopeForUser(conn, userId, schoolYear) {
  const [[user]] = await conn.query("SELECT user_id, role, is_active FROM users WHERE user_id = ?", [userId]);
  if (!user) return null;
  const { allIds } = await committeeRolesFor(conn, user, schoolYear);
  let collabTaskIds = [];
  let collabEventIds = [];
  if (user.role !== "admin" && allIds.length) {
    try {
      const [approved] = await conn.query(
        `SELECT resource_type, resource_id FROM collaborations
          WHERE status = 'approved' AND partner_committee_id IN (?)`,
        [allIds],
      );
      collabTaskIds = [...new Set(approved.filter((r) => r.resource_type === "task").map((r) => r.resource_id))];
      collabEventIds = [...new Set(approved.filter((r) => r.resource_type === "event").map((r) => r.resource_id))];
    } catch (e) {
      if (!isMissingTable(e)) throw e;
    }
  }
  return {
    userId: user.user_id,
    role: user.role,
    active: !!user.is_active,
    committeeIds: allIds,
    collabTaskIds,
    collabEventIds,
  };
}

export const ADMIN_TASK_LIMIT = 2000;

// What one person sees in the app. Supports per-committee head/member roles (DEC-04A)
// and strictly scoped approved inter-committee collaborations (DEC-05).
export async function loadForUser(conn, userId, schoolYear) {
  const [[user]] = await conn.query("SELECT user_id, role, is_active FROM users WHERE user_id = ?", [userId]);
  if (!user) return { user: null, data: null };
  const { headIds, memberIds, allIds: committeeIds } = await committeeRolesFor(conn, user, schoolYear);
  const inAll = committeeIds.length ? committeeIds : ["__none__"];
  const inHead = headIds.length ? headIds : ["__none__"];
  const inMember = memberIds.length ? memberIds : ["__none__"];

  let collabTaskIds = [];
  let collabEventIds = [];
  let collabHeadEventIds = [];
  if (user.role !== "admin" && committeeIds.length) {
    try {
      const [approved] = await conn.query(
        `SELECT resource_type, resource_id, partner_committee_id FROM collaborations
          WHERE status = 'approved' AND partner_committee_id IN (?)`,
        [inAll],
      );
      const headSet = new Set(headIds);
      collabTaskIds = [...new Set(approved.filter((r) => r.resource_type === "task").map((r) => r.resource_id))];
      collabEventIds = [...new Set(approved.filter((r) => r.resource_type === "event").map((r) => r.resource_id))];
      collabHeadEventIds = [...new Set(approved.filter((r) => r.resource_type === "event" && headSet.has(r.partner_committee_id)).map((r) => r.resource_id))];
    } catch (e) {
      if (!isMissingTable(e)) throw e;
    }
  }
  const inCollabTasks = collabTaskIds.length ? collabTaskIds : ["__none__"];
  const inCollabEvents = collabEventIds.length ? collabEventIds : ["__none__"];
  const inCollabHeadEvents = collabHeadEventIds.length ? collabHeadEventIds : ["__none__"];

  const spec = {
    schoolYear,
    committeeIds,
    extraUserIds: [userId],
    auditActor: user.role === "admin" ? null : userId,
    auditAll: user.role === "admin",
    flagsActor: userId,
    flagsAll: user.role === "admin",
    allUsers: user.role === "admin",
  };
  if (user.role === "admin") {
    spec.events = { where: "committee_id IN (?)", args: [inAll] };
    spec.tasks = {
      where: `t.task_id IN (SELECT task_id FROM (SELECT task_id FROM tasks WHERE committee_id IN (?)
              ORDER BY (status <> 'Done' OR review = 'Awaiting review') DESC, due_date DESC LIMIT ${ADMIN_TASK_LIMIT}) x)`,
      args: [inAll],
    };
    spec.attendance = {
      where: `a.event_id IN (SELECT event_id FROM events WHERE committee_id IN (?) AND ends_at >= ${PG() ? "now() - interval '45 days'" : "UTC_TIMESTAMP() - INTERVAL 45 DAY"})`,
      args: [inAll],
    };
    spec.pendingAttendance = { where: "committee_id IN (?)", args: [inAll] };
    spec.collaborations = { where: "owner_committee_id IN (?) OR partner_committee_id IN (?)", args: [inAll, inAll] };
  } else {
    spec.events = {
      where: "committee_id IN (?) OR event_id IN (?)",
      args: [inAll, inCollabEvents],
    };
    spec.tasks = {
      where: "(t.committee_id IN (?) OR (t.committee_id IN (?) AND t.assigned_to = ?) OR t.task_id IN (?))",
      args: [inHead, inMember, userId, inCollabTasks],
    };
    spec.attendance = {
      where: "(a.user_id = ? OR a.event_id IN (SELECT event_id FROM events WHERE committee_id IN (?)) OR a.event_id IN (?))",
      args: [userId, inHead, inCollabHeadEvents],
    };
    spec.pendingAttendance = {
      where: "(user_id = ? OR committee_id IN (?))",
      args: [userId, inHead],
    };
    spec.collaborations = {
      where: "(owner_committee_id IN (?) OR partner_committee_id IN (?) OR (status = 'approved' AND partner_committee_id IN (?)))",
      args: [inHead, inHead, inMember],
    };
  }
  const data = await queryDataset(conn, spec);
  const [[totals]] = user.role === "admin"
    ? await conn.query(
        `SELECT COUNT(*) total, SUM(CASE WHEN status='Pending' THEN 1 ELSE 0 END) pending,
                SUM(CASE WHEN status='Ongoing' THEN 1 ELSE 0 END) ongoing, SUM(CASE WHEN status='Done' THEN 1 ELSE 0 END) done,
                SUM(CASE WHEN review='Awaiting review' THEN 1 ELSE 0 END) awaiting, SUM(CASE WHEN review='Approved' THEN 1 ELSE 0 END) approved
           FROM tasks WHERE committee_id IN (?)`,
        [inAll],
      )
    : await conn.query(
        `SELECT COUNT(*) total, SUM(CASE WHEN status='Pending' THEN 1 ELSE 0 END) pending,
                SUM(CASE WHEN status='Ongoing' THEN 1 ELSE 0 END) ongoing, SUM(CASE WHEN status='Done' THEN 1 ELSE 0 END) done,
                SUM(CASE WHEN review='Awaiting review' THEN 1 ELSE 0 END) awaiting, SUM(CASE WHEN review='Approved' THEN 1 ELSE 0 END) approved
           FROM tasks WHERE (committee_id IN (?) OR (committee_id IN (?) AND assigned_to = ?) OR task_id IN (?))`,
        [inHead, inMember, userId, inCollabTasks],
      );
  data.meta = {
    taskTotals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, Number(v || 0)])),
    tasksTruncated: user.role === "admin" && Number(totals.total) > data.tasks.length,
  };
  return { user: data.users.find((u) => u.id === userId), data };
}

// Only the rows one command touches, locked for the transaction.
export async function loadForCommand(conn, op, schoolYear) {
  const c = op.command;
  const committeeIds = new Set();
  let taskIds = [], eventIds = [], extraUsers = [op.actorId], allUsers = false, committeeTasks = false;
  let collabSpec = null;
  const taskById = async (id) => {
    const [[t]] = await conn.query("SELECT committee_id FROM tasks WHERE task_id = ?", [id]);
    if (t) committeeIds.add(t.committee_id);
  };
  const eventById = async (id) => {
    const [[e]] = await conn.query("SELECT committee_id FROM events WHERE event_id = ?", [id]);
    if (e) committeeIds.add(e.committee_id);
  };
  if (c.type === "task.create") { committeeIds.add(c.task.committeeId); taskIds = [c.task.id]; extraUsers.push(c.task.assignedTo); }
  else if (c.type.startsWith("task.")) {
    await taskById(c.id);
    taskIds = [c.id];
    if (c.type === "task.update") extraUsers.push(c.assignedTo);
    collabSpec = { where: "resource_type = 'task' AND resource_id = ? AND status = 'approved'", args: [c.id] };
  }
  else if (c.type === "attendance.create") {
    await eventById(c.record.eventId);
    eventIds = [c.record.eventId];
    extraUsers.push(c.record.userId);
    collabSpec = { where: "resource_type = 'event' AND resource_id = ? AND status = 'approved'", args: [c.record.eventId] };
  }
  else if (c.type === "event.create") { committeeIds.add(c.event.committeeId); eventIds = [c.event.id]; }
  else if (c.type.startsWith("event.")) {
    await eventById(c.id);
    eventIds = [c.id];
    collabSpec = { where: "resource_type = 'event' AND resource_id = ? AND status = 'approved'", args: [c.id] };
  }
  else if (c.type === "membership") { committeeIds.add(c.committeeId); extraUsers.push(c.userId); committeeTasks = true; }
  else if (c.type === "committee.create") { committeeIds.add(c.committee.id); extraUsers.push(c.committee.headId); allUsers = true; }
  else if (c.type.startsWith("committee.")) { committeeIds.add(c.id); committeeTasks = true; }
  else if (c.type.startsWith("user.")) {
    allUsers = true;
    const targetUid = c.type === "user.save" ? c.user?.id : c.id;
    if (targetUid) {
      const [cRows] = await conn.query(
        "SELECT committee_id FROM committees WHERE head_id = ? UNION SELECT committee_id FROM memberships WHERE user_id = ?",
        [targetUid, targetUid],
      );
      for (const r of cRows) committeeIds.add(r.committee_id);
    }
  }
  else if (c.type === "collaboration.request") {
    const col = c.collaboration;
    if (col?.ownerCommitteeId) committeeIds.add(col.ownerCommitteeId);
    if (col?.partnerCommitteeId) committeeIds.add(col.partnerCommitteeId);
    if (col?.resourceType === "task" && col.resourceId) taskIds = [col.resourceId];
    if (col?.resourceType === "event" && col.resourceId) eventIds = [col.resourceId];
    collabSpec = {
      where: "(collaboration_id = ? OR (resource_type = ? AND resource_id = ? AND partner_committee_id = ?))",
      args: [col?.id || "__none__", col?.resourceType || "", col?.resourceId || "__none__", col?.partnerCommitteeId || "__none__"],
      lock: true,
    };
  } else if (c.type === "collaboration.respond") {
    try {
      const [[col]] = await conn.query("SELECT * FROM collaborations WHERE collaboration_id = ?", [c.id]);
      if (col) {
        committeeIds.add(col.owner_committee_id);
        committeeIds.add(col.partner_committee_id);
        if (col.resource_type === "task") taskIds = [col.resource_id];
        if (col.resource_type === "event") eventIds = [col.resource_id];
      }
    } catch (e) {
      if (!isMissingTable(e)) throw e;
    }
    collabSpec = { where: "collaboration_id = ?", args: [c.id], lock: true };
  }
  const ids = [...committeeIds];
  const inList = ids.length ? ids : ["__none__"];
  // The actor's own committees are needed for role checks (canCommittee / isHeadOf).
  const [[actor]] = await conn.query("SELECT user_id, role FROM users WHERE user_id = ?", [op.actorId]);
  if (actor) {
    const roles = await committeeRolesFor(conn, actor, schoolYear, true);
    for (const id of roles.allIds) if (actor.role !== "admin" && !committeeIds.has(id)) committeeIds.add(id);
  }
  const lockEvents = c.type === "event.update" || c.type === "event.delete";
  const lockTasks = c.type !== "collaboration.request" && c.type !== "collaboration.respond";
  const spec = {
    inTx: true,
    schoolYear: c.type === "collaboration.request" || c.type === "collaboration.respond" ? schoolYear : null,
    committeeIds: [...committeeIds],
    lockCommittees: committeeTasks,
    extraUserIds: extraUsers,
    allUsers,
    flagId: c.type === "flag.acknowledge" ? c.id : null,
    flagsActor: op.actorId,
    collaborations: collabSpec,
    tasks: c.type === "committee.delete"
      ? { where: "t.committee_id IN (?)", args: [inList], limit: 1 } // any task blocks deletion
      : committeeTasks
      ? { where: "t.committee_id IN (?) AND (t.status <> 'Done' OR t.review <> 'Approved')", args: [inList], lock: true } // unfinished or unapproved work
      : { where: "t.task_id IN (?)", args: [[...taskIds, "__none__"]], lock: lockTasks },
    events: committeeTasks
      ? { where: "committee_id IN (?)", args: [inList] }
      : { where: "event_id IN (?) OR event_id = ?", args: [[...eventIds, "__none__"], "__none__"], lock: lockEvents && eventIds.length > 0 },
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
  const members = await queryMemberships(conn, inList);
  let collaborations = [];
  try {
    [collaborations] = await conn.query(
      "SELECT * FROM collaborations WHERE owner_committee_id IN (?) OR partner_committee_id IN (?) ORDER BY updated_at DESC",
      [inList, inList],
    );
  } catch (e) {
    if (!isMissingTable(e)) throw e;
  }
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

  return toDataset({ users, committees, members, tasks, events, attendance, collaborations, audit, flags });
}

function toDataset({ users, committees, members, tasks, events, attendance, pendingAttendance = [], collaborations = [], committeeDirectory, audit, flags }) {
  const membersByCommittee = new Map(committees.map((c) => [c.committee_id, []]));
  const headsByCommittee = new Map(committees.map((c) => [c.committee_id, [c.head_id]]));
  const byUser = new Map();
  for (const m of members) {
    const isHead = m.role === "head";
    if (isHead) {
      const list = headsByCommittee.get(m.committee_id);
      if (list && !list.includes(m.user_id)) list.push(m.user_id);
    } else {
      const list = membersByCommittee.get(m.committee_id);
      if (list && !list.includes(m.user_id)) list.push(m.user_id);
    }
    if (!byUser.has(m.user_id)) byUser.set(m.user_id, []);
    if (!byUser.get(m.user_id).includes(m.committee_id)) byUser.get(m.user_id).push(m.committee_id);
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
      headIds: headsByCommittee.get(c.committee_id) || [c.head_id],
      memberIds: (membersByCommittee.get(c.committee_id) || []).filter(
        (uid) => !(headsByCommittee.get(c.committee_id) || []).includes(uid),
      ),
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
    pendingAttendance: pendingAttendance.map((p) => ({
      id: p.attendance_id,
      eventId: p.event_id,
      committeeId: p.committee_id,
      userId: p.user_id,
      timeIn: iso(p.time_in),
      enteredBy: p.entered_by,
      eventTitle: p.event_title || "Pending offline event",
    })),
    collaborations: collaborations.map((col) => ({
      id: col.collaboration_id,
      resourceType: col.resource_type,
      resourceId: col.resource_id,
      ownerCommitteeId: col.owner_committee_id,
      partnerCommitteeId: col.partner_committee_id,
      status: col.status,
      requestedBy: col.requested_by,
      ...(col.owner_approved_by ? { ownerApprovedBy: col.owner_approved_by } : {}),
      ...(col.partner_approved_by ? { partnerApprovedBy: col.partner_approved_by } : {}),
      ...(col.admin_approved_by ? { adminApprovedBy: col.admin_approved_by } : {}),
      ...(col.revoked_by ? { revokedBy: col.revoked_by } : {}),
      ...(col.note ? { note: col.note } : {}),
      revision: Number(col.revision || 0),
      createdAt: iso(col.created_at),
      updatedAt: iso(col.updated_at),
    })),
    committeeDirectory: committeeDirectory || committees.map((c) => ({
      id: c.committee_id,
      name: c.name,
      color: c.color,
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

  // memberships (per-committee member & head roles, DEC-04 Option A)
  const roleMap = (list) => {
    const map = new Map();
    for (const c of list) {
      for (const m of c.memberIds || []) map.set(`${c.id}|${m}`, "member");
      for (const h of [...new Set([c.headId, ...(c.headIds || [])].filter(Boolean))]) {
        map.set(`${c.id}|${h}`, "head");
      }
    }
    return map;
  };
  const oldRoles = roleMap(before.committees);
  const newRoles = roleMap(after.committees);
  for (const key of oldRoles.keys()) {
    if (!newRoles.has(key)) {
      const [cid, uid] = key.split("|");
      await conn.query("DELETE FROM memberships WHERE committee_id=? AND user_id=?", [cid, uid]);
    }
  }
  for (const [key, role] of newRoles.entries()) {
    const prev = oldRoles.get(key);
    const [cid, uid] = key.split("|");
    if (!prev) {
      await conn.query(
        PG()
          ? "INSERT INTO memberships (committee_id, user_id, role) VALUES (?,?,?) ON CONFLICT (committee_id, user_id) DO UPDATE SET role = EXCLUDED.role"
          : "INSERT INTO memberships (committee_id, user_id, role) VALUES (?,?,?) ON DUPLICATE KEY UPDATE role = VALUES(role)",
        [cid, uid, role],
      );
    } else if (prev !== role) {
      await conn.query(
        "UPDATE memberships SET role=? WHERE committee_id=? AND user_id=?",
        [role, cid, uid],
      );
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

  // collaborations (DEC-05 / FB-06)
  const oldCollabs = index(before.collaborations || []);
  for (const col of after.collaborations || []) {
    const old = oldCollabs.get(col.id);
    if (!old) {
      await conn.query(
        `INSERT INTO collaborations
           (collaboration_id, resource_type, resource_id, owner_committee_id, partner_committee_id,
            status, requested_by, owner_approved_by, partner_approved_by, admin_approved_by, revoked_by,
            note, revision, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          col.id, col.resourceType, col.resourceId, col.ownerCommitteeId, col.partnerCommitteeId,
          col.status, col.requestedBy, col.ownerApprovedBy || null, col.partnerApprovedBy || null,
          col.adminApprovedBy || null, col.revokedBy || null, col.note || null, col.revision || 0,
          date(col.createdAt) || new Date(), date(col.updatedAt) || new Date(),
        ],
      );
    } else if (!same(old, col)) {
      await conn.query(
        `UPDATE collaborations
            SET status=?, requested_by=?, owner_approved_by=?, partner_approved_by=?,
                admin_approved_by=?, revoked_by=?, note=?, revision=?, updated_at=?
          WHERE collaboration_id=?`,
        [
          col.status, col.requestedBy, col.ownerApprovedBy || null, col.partnerApprovedBy || null,
          col.adminApprovedBy || null, col.revokedBy || null, col.note || null, col.revision || 0,
          date(col.updatedAt) || new Date(), col.id,
        ],
      );
    }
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

// Phase 4 (DEC-02 Option B): Stores a provisional offline QR scan submitted by a
// member who reconnected before the head uploaded the offline-created event.
// Treated as untrusted until reconciled against the authorized head's synced event.
export async function deferOfflineAttendance(conn, op) {
  const { record, token, offlineEvent } = op.command;
  const [[actor]] = await conn.query(
    "SELECT user_id, role, is_active FROM users WHERE user_id = ?",
    [op.actorId],
  );
  if (!actor?.is_active) throw new Error("This account is inactive. Contact the administrator.");
  if (actor.role === "admin" || record.userId !== actor.user_id || record.method !== "QR") {
    throw new Error("This QR is not valid for your account.");
  }
  const cleanToken = String(token || "").trim();
  if (!cleanToken || cleanToken.length > 100) {
    throw new Error("Invalid QR token.");
  }
  const cleanRecordId = String(record.id || "").trim();
  const cleanEventId = String(record.eventId || "").trim();
  if (!cleanRecordId || cleanRecordId.length > 64 || !cleanEventId || cleanEventId.length > 64) {
    throw new Error("Invalid attendance or event identifier.");
  }
  if (!Number.isFinite(Date.parse(record.timeIn))) {
    throw new Error("Invalid attendance time.");
  }
  const committeeId = String(offlineEvent?.committeeId || "").trim();
  const [membership] = await conn.query(
    "SELECT 1 FROM memberships WHERE committee_id = ? AND user_id = ? AND role = 'member'",
    [committeeId, actor.user_id],
  );
  if (!membership.length) {
    throw new Error("This event QR belongs to another committee.");
  }
  const [existingAtt] = await conn.query(
    "SELECT 1 FROM attendance WHERE event_id = ? AND user_id = ?",
    [record.eventId, actor.user_id],
  );
  if (existingAtt.length) {
    throw new Error("Attendance already recorded for this event.");
  }
  const [existingPending] = await conn.query(
    "SELECT 1 FROM pending_offline_attendance WHERE event_id = ? AND user_id = ?",
    [record.eventId, actor.user_id],
  );
  if (existingPending.length) {
    throw new Error("Attendance already recorded for this event.");
  }
  const title = String(offlineEvent?.title || "Pending offline event").trim().slice(0, 150);
  await conn.query(
    `INSERT INTO pending_offline_attendance
       (attendance_id, operation_id, event_id, committee_id, user_id, qr_token, time_in, entered_by, event_title)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [record.id, op.id, record.eventId, committeeId, actor.user_id, cleanToken, date(record.timeIn), actor.user_id, title],
  );
  await conn.query(
    "INSERT INTO processed_operations (operation_id, actor_id) VALUES (?,?)",
    [op.id, op.actorId],
  );
}

// Reconciles any server-held provisional offline attendance rows for a newly
// synced event inside the same transaction as event.create.
export async function reconcilePendingForEvent(conn, createdEvent, nowIso) {
  let pendingRows = [];
  try {
    [pendingRows] = await conn.query(
      "SELECT * FROM pending_offline_attendance WHERE event_id = ? ORDER BY queued_at FOR UPDATE",
      [createdEvent.id],
    );
  } catch (e) {
    if (isMissingTable(e)) return { resolved: 0 };
    throw e;
  }
  if (!pendingRows.length) return { resolved: 0 };

  const [members] = await conn.query(
    "SELECT user_id FROM memberships WHERE committee_id = ? AND role = 'member'",
    [createdEvent.committeeId],
  );
  const candidateIds = [...new Set([...pendingRows.map((p) => p.user_id), ...members.map((m) => m.user_id)])];
  const [users] = await conn.query(
    "SELECT user_id, student_id, full_name, role, is_active FROM users WHERE user_id IN (?)",
    [candidateIds.length ? candidateIds : ["__none__"]],
  );
  const [existingAtt] = await conn.query(
    "SELECT * FROM attendance WHERE event_id = ?",
    [createdEvent.id],
  );

  const deferred = pendingRows.map((p) => ({
    id: p.attendance_id,
    operationId: p.operation_id,
    eventId: p.event_id,
    committeeId: p.committee_id,
    userId: p.user_id,
    qrToken: p.qr_token,
    timeIn: iso(p.time_in),
    enteredBy: p.entered_by,
    eventTitle: p.event_title || createdEvent.title,
  }));

  const reconciled = reconcileDeferredAttendance(
    {
      committees: [{ id: createdEvent.committeeId, name: "", description: "", headId: createdEvent.createdBy, memberIds: members.map((m) => m.user_id), color: "#17665d" }],
      users: users.map((u) => ({ id: u.user_id, studentId: u.student_id, name: u.full_name, role: u.role, active: !!u.is_active, committeeIds: [] })),
      attendance: existingAtt.map((a) => ({ id: a.attendance_id, eventId: a.event_id, userId: a.user_id, timeIn: iso(a.time_in), method: a.method, enteredBy: a.entered_by, validation: a.validation })),
    },
    createdEvent,
    deferred,
    nowIso,
  );

  for (const a of reconciled.attendanceToInsert) {
    await conn.query(
      `INSERT INTO attendance (attendance_id, event_id, user_id, time_in, method, entered_by, validation)
       VALUES (?,?,?,?,?,?,?)`,
      [a.id, a.eventId, a.userId, date(a.timeIn), a.method, a.enteredBy, a.validation],
    );
  }
  for (const f of reconciled.flagsToInsert) {
    await conn.query(
      `INSERT ${PG() ? "" : "IGNORE "}INTO flags (flag_id, actor_id, target, message, acknowledged, flagged_at)
       VALUES (?,?,?,?,false,?)${PG() ? " ON CONFLICT DO NOTHING" : ""}`,
      [f.id, f.actorId, f.target, f.message, date(f.time)],
    );
  }
  for (const a of reconciled.auditToInsert) {
    await conn.query(
      `INSERT ${PG() ? "" : "IGNORE "}INTO audit_log (audit_id, actor_id, action, target, logged_at)
       VALUES (?,?,?,?,?)${PG() ? " ON CONFLICT DO NOTHING" : ""}`,
      [a.id, a.actorId, a.action, a.target, date(a.time)],
    );
  }
  if (reconciled.resolvedIds.length) {
    await conn.query(
      "DELETE FROM pending_offline_attendance WHERE attendance_id IN (?)",
      [reconciled.resolvedIds],
    );
  }
  return { resolved: reconciled.resolvedIds.length };
}

// AUD-15 / QA-OFF-04: Shared lock key for serializing offline event creation
// and provisional attendance syncs targeting the same eventId.
export function eventSyncKeyFor(command) {
  if (!command) return "";
  if (command.type === "event.create") return String(command.event?.id || "").trim();
  if (command.type === "attendance.create") return String(command.record?.eventId || "").trim();
  return "";
}

export function mariaEventLockName(eventId) {
  const hash = createHash("sha256").update(String(eventId)).digest("hex").slice(0, 32);
  return `ct_ev_${hash}`;
}

export async function acquireEventSyncLock(conn, eventId, isPg = PG()) {
  if (!eventId) return null;
  if (isPg) {
    await conn.query(
      "SELECT pg_advisory_xact_lock(hashtext(?), hashtext(?))",
      [`committask:event-sync:${eventId}`, `committask:event-id:${eventId}`],
    );
    return { engine: "postgres", key: eventId };
  }
  const lockName = mariaEventLockName(eventId);
  const [[row]] = await conn.query("SELECT GET_LOCK(?, 10) AS ok", [lockName]);
  if (Number(row?.ok) !== 1) {
    const err = new Error("Busy, retrying.");
    err.code = "ER_LOCK_WAIT_TIMEOUT";
    throw err;
  }
  return { engine: "mariadb", lockName };
}

export async function releaseEventSyncLock(conn, lock) {
  if (!lock || lock.engine !== "mariadb") return;
  await conn.query("DO RELEASE_LOCK(?)", [lock.lockName]).catch(() => {});
}

// Executes one queued operation atomically on an acquired DB connection.
// Serializes event.create and attendance.create on the same eventId so
// overlapping head and member syncs never leave provisional scans stranded.
export async function applySyncOperation(conn, op, {
  isPg = PG(),
  schoolYear,
  defaultPasswordHash,
  friendly = (e) => (e instanceof Error ? e.message : "The server could not apply this change."),
  beforeLoadHook,
} = {}) {
  const eventKey = eventSyncKeyFor(op.command);
  let lock = null;
  let inTx = false;
  let syncedEventForFlag = null;
  try {
    // On MariaDB (REPEATABLE READ), acquire the named lock BEFORE BEGIN so the
    // transaction snapshot is guaranteed to start strictly after any competing commit.
    if (eventKey && !isPg) {
      lock = await acquireEventSyncLock(conn, eventKey, false);
    }
    await conn.beginTransaction();
    inTx = true;
    // Row Level Security in PostgreSQL: this transaction acts as the operation's author.
    if (isPg) await conn.query("SELECT set_config('app.user_id', ?, true)", [op.actorId]);
    // On PostgreSQL (READ COMMITTED), acquire a transaction-scoped advisory lock
    // inside BEGIN so it auto-releases on COMMIT/ROLLBACK and every subsequent
    // SELECT observes all prior committed transactions.
    if (eventKey && isPg) {
      lock = await acquireEventSyncLock(conn, eventKey, true);
    }
    const [done] = await conn.query(
      "SELECT 1 FROM processed_operations WHERE operation_id = ?",
      [op.id],
    );
    if (done.length) {
      await conn.rollback();
      inTx = false;
      return { id: op.id, state: "applied", duplicate: true };
    }
    if (beforeLoadHook) await beforeLoadHook();
    const before = await loadForCommand(conn, op, schoolYear);
    if (
      op.command.type === "attendance.create" &&
      op.command.record?.method === "QR" &&
      op.command.offlineEvent &&
      before.events.length === 0
    ) {
      await deferOfflineAttendance(conn, op);
      await conn.commit();
      inTx = false;
      return {
        id: op.id,
        state: "applied",
        deferred: true,
        _notify: {
          committeeIds: op.command.offlineEvent.committeeId ? [op.command.offlineEvent.committeeId] : [],
          userIds: [op.actorId],
        },
      };
    }
    if (
      op.command.type === "attendance.create" &&
      op.command.offlineEvent &&
      before.events.length > 0
    ) {
      syncedEventForFlag = before.events[0];
    }
    const after = applyCommand(before, op, true);
    await saveChanges(conn, before, after, {
      schoolYear,
      defaultPasswordHash,
      operationId: op.id,
      actorId: op.actorId,
    });
    if (op.command.type === "event.create") {
      await reconcilePendingForEvent(conn, op.command.event, op.time || new Date().toISOString());
    }
    await conn.commit();
    inTx = false;
    const affectedCommittees = new Set();
    const affectedUsers = new Set([op.actorId]);
    const affectedTasks = new Set();
    const affectedEvents = new Set();
    const refreshScopeCommittees = new Set();
    for (const t of [...before.tasks, ...after.tasks]) {
      if (t.id) affectedTasks.add(t.id);
      if (t.committeeId) affectedCommittees.add(t.committeeId);
      if (t.assignedTo) affectedUsers.add(t.assignedTo);
    }
    for (const e of [...before.events, ...after.events]) {
      if (e.id) affectedEvents.add(e.id);
      if (e.committeeId) affectedCommittees.add(e.committeeId);
    }
    for (const c of [...before.committees, ...after.committees]) {
      if (c.id) affectedCommittees.add(c.id);
    }
    for (const f of [...(before.flags || []), ...(after.flags || [])]) {
      if (f.actorId) affectedUsers.add(f.actorId);
    }
    const isCollabMutation =
      op.command.type === "collaboration.request" ||
      op.command.type === "collaboration.respond";
    for (const col of [...(before.collaborations || []), ...(after.collaborations || [])]) {
      if (col.ownerCommitteeId) affectedCommittees.add(col.ownerCommitteeId);
      if (isCollabMutation || col.status === "approved") {
        if (col.partnerCommitteeId) affectedCommittees.add(col.partnerCommitteeId);
      }
      if (
        isCollabMutation ||
        op.command.type === "task.delete" ||
        op.command.type === "event.delete"
      ) {
        if (col.partnerCommitteeId) refreshScopeCommittees.add(col.partnerCommitteeId);
      }
    }
    return {
      id: op.id,
      state: "applied",
      _notify: {
        committeeIds: [...affectedCommittees],
        userIds: [...affectedUsers],
        taskIds: [...affectedTasks],
        eventIds: [...affectedEvents],
        refreshScopeCommittees: [...refreshScopeCommittees],
      },
    };
  } catch (e) {
    if (inTx) await conn.rollback().catch(() => {});
    if (e?.code === "ER_LOCK_DEADLOCK" || e?.code === "ER_LOCK_WAIT_TIMEOUT") {
      return { id: op.id, state: "failed", error: "Busy, retrying.", retry: true };
    }
    if (e?.code === "ER_DUP_ENTRY" && String(e.sqlMessage).includes("processed_operations")) {
      return { id: op.id, state: "applied", duplicate: true };
    }
    const message = friendly(e);
    if (e instanceof ConflictError) {
      await conn.query(
        `INSERT ${isPg ? "" : "IGNORE "}INTO flags (flag_id, actor_id, target, message, acknowledged, flagged_at)
         VALUES (?,?,?,?,false,?)${isPg ? " ON CONFLICT DO NOTHING" : ""}`,
        [op.id, op.actorId, "Task review conflict", message, new Date()],
      ).catch(() => {});
      return { id: op.id, state: "review", error: message };
    }
    // If an invalid provisional offline scan arrived after the event was already synced
    // (e.g., tampered QR token or wrong committee), flag it consistently for the head.
    if (syncedEventForFlag && !/already recorded/i.test(message)) {
      await conn.query(
        `INSERT ${isPg ? "" : "IGNORE "}INTO flags (flag_id, actor_id, target, message, acknowledged, flagged_at)
         VALUES (?,?,?,?,false,?)${isPg ? " ON CONFLICT DO NOTHING" : ""}`,
        [
          `flag-${op.id}`.slice(0, 64),
          syncedEventForFlag.createdBy,
          syncedEventForFlag.title.slice(0, 200),
          "Rejected provisional offline attendance scan: QR token, committee, or account eligibility did not match the synced event.",
          new Date(),
        ],
      ).catch(() => {});
    }
    return { id: op.id, state: "failed", error: message };
  } finally {
    await releaseEventSyncLock(conn, lock);
  }
}
