import type {
  AppState,
  Audit,
  Collaboration,
  Committee,
  Flag,
  PendingOfflineAttendance,
  Role,
  User,
  Dataset,
  Command,
  Operation,
  Event,
  Task,
  Attendance,
} from "./models";

export class ConflictError extends Error {}

export function headsOf(committee: Committee): string[] {
  return [...new Set([committee.headId, ...(committee.headIds || [])].filter(Boolean))];
}

export function committeeRole(
  user: User,
  data: Dataset,
  committeeId: string,
): Role | null {
  const committee = data.committees.find((c) => c.id === committeeId);
  if (!committee) return null;
  if (user.role === "admin") return "admin";
  if (headsOf(committee).includes(user.id)) return "head";
  if (committee.memberIds.includes(user.id)) return "member";
  return null;
}

export function isHeadOf(user: User, data: Dataset, committeeId: string): boolean {
  return user.role !== "admin" && committeeRole(user, data, committeeId) === "head";
}

export function isMemberOf(user: User, data: Dataset, committeeId: string): boolean {
  return user.role !== "admin" && committeeRole(user, data, committeeId) === "member";
}

export function isAnyHead(user: User, data: Dataset): boolean {
  if (user.role === "admin") return false;
  return (
    user.role === "head" ||
    data.committees.some((c) => headsOf(c).includes(user.id))
  );
}

export function isAnyMember(user: User, data: Dataset): boolean {
  if (user.role === "admin") return false;
  return (
    user.role === "member" ||
    data.committees.some((c) => c.memberIds.includes(user.id))
  );
}

export function canCommittee(
  user: User,
  data: Dataset,
  committeeId: string,
): boolean {
  return committeeRole(user, data, committeeId) !== null;
}

export function hasApprovedCollaboration(
  user: User,
  data: Dataset,
  resourceType: "task" | "event",
  resourceId: string,
  roleFilter?: "head" | "member",
): boolean {
  if (user.role === "admin") return false;
  const collabs = data.collaborations || [];
  return collabs.some((col) => {
    if (
      col.status !== "approved" ||
      col.resourceType !== resourceType ||
      col.resourceId !== resourceId
    ) {
      return false;
    }
    const r = committeeRole(user, data, col.partnerCommitteeId);
    if (!r || r === "admin") return false;
    return roleFilter ? r === roleFilter : true;
  });
}

export function canTask(user: User, data: Dataset, task: Task): boolean {
  if (user.role === "admin") return true;
  if (isHeadOf(user, data, task.committeeId)) return true;
  if (isMemberOf(user, data, task.committeeId) && task.assignedTo === user.id) return true;
  return hasApprovedCollaboration(user, data, "task", task.id);
}

export function canEvent(user: User, data: Dataset, event: Event): boolean {
  if (user.role === "admin") return true;
  if (canCommittee(user, data, event.committeeId)) return true;
  return hasApprovedCollaboration(user, data, "event", event.id);
}

export function emptyDataset(): Dataset {
  return {
    users: [],
    committees: [],
    tasks: [],
    events: [],
    attendance: [],
    pendingAttendance: [],
    collaborations: [],
    committeeDirectory: [],
    audit: [],
    flags: [],
    seen: [],
  };
}

export function scopeDataset(data: Dataset, user: User | null): Dataset {
  if (!user) return emptyDataset();
  const d = structuredClone(data);
  d.pendingAttendance ||= [];
  d.collaborations ||= [];
  d.committeeDirectory ||= d.committees.map((c) => ({
    id: c.id,
    name: c.name,
    color: c.color,
  }));
  if (user.role === "admin") return d;

  const headIds = new Set(
    d.committees.filter((c) => headsOf(c).includes(user.id)).map((c) => c.id),
  );
  const memberIds = new Set(
    d.committees
      .filter((c) => !headIds.has(c.id) && c.memberIds.includes(user.id))
      .map((c) => c.id),
  );
  const myCommitteeIds = new Set([...headIds, ...memberIds]);

  const visibleCollabs = d.collaborations.filter(
    (col) =>
      headIds.has(col.ownerCommitteeId) ||
      headIds.has(col.partnerCommitteeId) ||
      (col.status === "approved" && memberIds.has(col.partnerCommitteeId)),
  );
  const approvedPartnerTaskIds = new Set(
    visibleCollabs
      .filter(
        (col) =>
          col.status === "approved" &&
          col.resourceType === "task" &&
          myCommitteeIds.has(col.partnerCommitteeId),
      )
      .map((col) => col.resourceId),
  );
  const approvedPartnerEventIds = new Set(
    visibleCollabs
      .filter(
        (col) =>
          col.status === "approved" &&
          col.resourceType === "event" &&
          myCommitteeIds.has(col.partnerCommitteeId),
      )
      .map((col) => col.resourceId),
  );
  const approvedHeadEventPartners = new Map<string, Set<string>>();
  for (const col of visibleCollabs) {
    if (
      col.status === "approved" &&
      col.resourceType === "event" &&
      headIds.has(col.partnerCommitteeId)
    ) {
      if (!approvedHeadEventPartners.has(col.resourceId)) {
        approvedHeadEventPartners.set(col.resourceId, new Set());
      }
      approvedHeadEventPartners.get(col.resourceId)!.add(col.partnerCommitteeId);
    }
  }

  d.collaborations = visibleCollabs;
  d.committees = d.committees.filter((c) => myCommitteeIds.has(c.id));
  d.tasks = d.tasks.filter(
    (t) =>
      headIds.has(t.committeeId) ||
      (memberIds.has(t.committeeId) && t.assignedTo === user.id) ||
      approvedPartnerTaskIds.has(t.id),
  );
  d.events = d.events.filter(
    (e) =>
      myCommitteeIds.has(e.committeeId) || approvedPartnerEventIds.has(e.id),
  );

  const eventById = new Map(d.events.map((e) => [e.id, e]));
  const committeeById = new Map(d.committees.map((c) => [c.id, c]));
  d.attendance = d.attendance.filter((a) => {
    if (a.userId === user.id) return true;
    const ev = eventById.get(a.eventId);
    if (!ev) return false;
    if (headIds.has(ev.committeeId)) return true;
    const partnerHeadCommittees = approvedHeadEventPartners.get(ev.id);
    if (partnerHeadCommittees) {
      for (const cid of partnerHeadCommittees) {
        if (committeeById.get(cid)?.memberIds.includes(a.userId)) return true;
      }
    }
    return false;
  });

  d.pendingAttendance = d.pendingAttendance.filter(
    (p) => p.userId === user.id || headIds.has(p.committeeId),
  );
  d.audit = d.audit.filter((a) => a.actorId === user.id);
  d.flags = d.flags.filter((f) => f.actorId === user.id);

  const visible = new Set<string>([user.id]);
  for (const c of d.committees) {
    for (const hid of headsOf(c)) visible.add(hid);
    for (const mid of c.memberIds) visible.add(mid);
  }
  for (const t of d.tasks) {
    visible.add(t.assignedTo);
    visible.add(t.assignedBy);
    if (t.approvedBy) visible.add(t.approvedBy);
  }
  for (const a of d.attendance) {
    visible.add(a.userId);
    visible.add(a.enteredBy);
  }
  for (const p of d.pendingAttendance) {
    visible.add(p.userId);
    visible.add(p.enteredBy);
  }
  for (const col of d.collaborations) {
    visible.add(col.requestedBy);
    if (col.ownerApprovedBy) visible.add(col.ownerApprovedBy);
    if (col.partnerApprovedBy) visible.add(col.partnerApprovedBy);
    if (col.adminApprovedBy) visible.add(col.adminApprovedBy);
    if (col.revokedBy) visible.add(col.revokedBy);
  }
  d.users = d.users.filter((u) => visible.has(u.id));
  return d;
}

export const OFFLINE_SESSION_TTL_MS = 30 * 86400000;

function hasValidOfflineSession(
  state: AppState,
  caches: Record<string, Dataset>,
  now: number,
): string {
  const session = state.offlineSession;
  if (!session?.userId || !validDate(session.expiresAt)) return "";
  if (Date.parse(session.expiresAt) <= now) return "";
  const cache = caches[session.userId];
  const owner = cache?.users.find((u) => u.id === session.userId);
  if (!owner?.active || owner.role === "admin") return "";
  const loginAt = state.logins?.[session.userId];
  if (!loginAt || !validDate(loginAt)) return "";
  if (now - Date.parse(loginAt) > OFFLINE_SESSION_TTL_MS) return "";
  return session.userId;
}

// Restores an active tab session if present; otherwise falls back to a valid,
// non-expired local offline session for a previously enrolled non-admin account.
export function resolveRestoredSessionId(
  saved: AppState,
  tabSessionId: string,
  now = Date.now(),
): string {
  if (tabSessionId) return tabSessionId;
  return hasValidOfflineSession(saved, saved.caches || {}, now);
}

// Re-scopes persisted v1 caches so legacy snapshots cannot leak cross-committee
// users or leave a previous account's dataset in state.server after logout/reload.
export function sanitizePersistedState(
  saved: AppState,
  activeSessionId: string,
  now = Date.now(),
): AppState {
  const next = structuredClone(saved);
  const rawServer = saved.server || emptyDataset();
  const caches: Record<string, Dataset> = {};

  for (const [userId, cache] of Object.entries(saved.caches || {})) {
    if (!cache) continue;
    const owner =
      cache.users.find((u) => u.id === userId) ||
      rawServer.users.find((u) => u.id === userId) ||
      null;
    if (!owner?.active) continue;
    if (owner.role === "admin" && userId !== activeSessionId) continue;
    caches[userId] = scopeDataset(cache, owner);
  }
  next.caches = caches;

  if (!hasValidOfflineSession(next, caches, now)) {
    delete next.offlineSession;
  }

  if (!activeSessionId) {
    next.server = emptyDataset();
    return next;
  }

  const activeCache = caches[activeSessionId];
  const activeUser =
    activeCache?.users.find((u) => u.id === activeSessionId) ||
    rawServer.users.find((u) => u.id === activeSessionId) ||
    null;

  if (!activeUser?.active) {
    delete next.caches[activeSessionId];
    if (next.offlineSession?.userId === activeSessionId) delete next.offlineSession;
    next.server = emptyDataset();
    return next;
  }

  next.server = activeCache
    ? structuredClone(activeCache)
    : scopeDataset(rawServer, activeUser);
  return next;
}

export function applyLogoutState(state: AppState, userId: string): AppState {
  const next = structuredClone(state);
  if (userId) delete next.caches[userId];
  delete next.offlineSession;
  next.server = emptyDataset();
  return next;
}

// Applies a scoped server snapshot for an active session while preserving all
// queued operations and replaying this user's non-review local operations on top.
export function applyLiveRefreshState(
  state: AppState,
  userId: string,
  user: User,
  data: Dataset,
  nowIso = new Date().toISOString(),
): AppState {
  const next = structuredClone(state);
  const scoped = scopeDataset(data, user);
  next.server = scoped;
  let cache = scoped;
  for (const op of next.queue.filter(
    (o) => o.actorId === userId && o.state !== "review",
  )) {
    try {
      cache = applyCommand(cache, op);
    } catch {
      /* retain unsuccessful operation for inspection */
    }
  }
  next.caches[userId] = cache;
  next.lastSync[userId] = nowIso;
  return next;
}

// Clears cached records and offline sign-in access for a server-confirmed
// disabled account while preserving pending queue operations for recovery.
export function applyAccountDeactivation(
  state: AppState,
  userId: string,
): AppState {
  const next = structuredClone(state);
  if (userId) {
    delete next.caches[userId];
    delete next.logins[userId];
    delete next.lastSync[userId];
    if (next.verifiers) delete next.verifiers[userId];
    if (next.offlineSession?.userId === userId) delete next.offlineSession;
  }
  next.server = emptyDataset();
  return next;
}
function requireAccess(
  value: unknown,
  message = "You do not have access to this action.",
): asserts value {
  if (!value) throw new Error(message);
}
const validDate = (value: string): boolean =>
  typeof value === "string" && value.trim() !== "" && Number.isFinite(Date.parse(value));
const validWindow = (start: string, end: string): boolean =>
  validDate(start) && validDate(end) && Date.parse(start) < Date.parse(end);
const nonEmpty = (value: string, max: number): boolean =>
  typeof value === "string" && value.trim().length > 0 && value.trim().length <= max;

// Reference timestamp for offline-capable create/update date rules:
// uses op.time clamped to [Date.now() - OFFLINE_SESSION_TTL_MS, Date.now()] so
// valid delayed offline sync succeeds while past-at-creation and far-past spoofing fail.
function offlineRefTime(opTime: string): number {
  const now = Date.now();
  const minRef = now - OFFLINE_SESSION_TTL_MS;
  return validDate(opTime) ? Math.max(minRef, Math.min(Date.parse(opTime), now)) : now;
}

export function openEvent(event: Event, now = Date.now()): boolean {
  return now >= Date.parse(event.start) && now <= Date.parse(event.end);
}
export function attendanceRate(
  expected: string[],
  records: Attendance[],
): number | null {
  const members = new Set(expected);
  if (!members.size) return null;
  const valid = new Set(
    records
      .filter((r) => r.validation === "accepted" && members.has(r.userId))
      .map((r) => r.userId),
  );
  return Math.round((valid.size / members.size) * 100);
}

export type EventAttendancePhase = "upcoming" | "open" | "closed";

export interface AbsentMemberInfo {
  id: string;
  studentId: string;
  name: string;
}

export interface EventAttendanceSummary {
  event: Event;
  committeeName: string;
  phase: EventAttendancePhase;
  statusLabel: "Upcoming" | "Open now" | "Closed";
  finalized: boolean;
  expectedIds: string[];
  confirmedRecords: Attendance[];
  presentCount: number;
  qrCount: number;
  manualCount: number;
  rateValue: number | null;
  rateLabel: string;
  absentMembers: AbsentMemberInfo[];
  absentCount: number | null;
  absentDisplay: string | number;
  absentMembersDisplay: string;
}

export function eventAttendancePhase(
  event: Event,
  nowMs = Date.now(),
): EventAttendancePhase {
  if (openEvent(event, nowMs)) return "open";
  if (nowMs < Date.parse(event.start)) return "upcoming";
  return "closed";
}

export function acceptedEventAttendance(
  eventId: string,
  attendance: Attendance[],
  pendingAttendanceIds: ReadonlySet<string> = new Set(),
): Attendance[] {
  return attendance.filter(
    (a) =>
      a.eventId === eventId &&
      a.validation === "accepted" &&
      !pendingAttendanceIds.has(a.id),
  );
}

export function summarizeEventAttendance(
  event: Event,
  committees: Committee[],
  users: User[],
  attendance: Attendance[],
  pendingAttendanceIds: ReadonlySet<string> = new Set(),
  nowMs = Date.now(),
): EventAttendanceSummary {
  const committee = committees.find((c) => c.id === event.committeeId);
  const committeeName = committee?.name || event.committeeId;
  const expectedIds = [...new Set(committee?.memberIds || [])];
  const expectedSet = new Set(expectedIds);
  const confirmedRecords = acceptedEventAttendance(
    event.id,
    attendance,
    pendingAttendanceIds,
  );
  const phase = eventAttendancePhase(event, nowMs);
  const finalized = phase === "closed";
  const statusLabel =
    phase === "open" ? "Open now" : phase === "upcoming" ? "Upcoming" : "Closed";

  const attendedExpected = new Set(
    confirmedRecords
      .filter((r) => expectedSet.has(r.userId))
      .map((r) => r.userId),
  );
  const absentMembers: AbsentMemberInfo[] = finalized
    ? expectedIds
        .filter((uid) => !attendedExpected.has(uid))
        .map((uid) => {
          const u = users.find((x) => x.id === uid);
          return {
            id: uid,
            studentId: u?.studentId || uid,
            name: u?.name || uid,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name))
    : [];

  const rateValue = attendanceRate(expectedIds, confirmedRecords);
  const absentCount = finalized ? absentMembers.length : null;
  const absentDisplay = finalized
    ? absentMembers.length
    : phase === "upcoming"
      ? "Upcoming"
      : "Open";
  const absentMembersDisplay = finalized
    ? absentMembers.map((m) => `${m.name} (${m.studentId})`).join("; ") || "None"
    : phase === "upcoming"
      ? "Pending (upcoming event)"
      : "Pending (event open)";

  return {
    event,
    committeeName,
    phase,
    statusLabel,
    finalized,
    expectedIds,
    confirmedRecords,
    presentCount: confirmedRecords.length,
    qrCount: confirmedRecords.filter((a) => a.method === "QR").length,
    manualCount: confirmedRecords.filter((a) => a.method === "manual").length,
    rateValue,
    rateLabel: rateValue === null ? "N/A" : `${rateValue}%`,
    absentMembers,
    absentCount,
    absentDisplay,
    absentMembersDisplay,
  };
}

export function buildAttendanceReportData(params: {
  events: Event[];
  committees: Committee[];
  users: User[];
  attendance: Attendance[];
  pendingAttendanceIds?: ReadonlySet<string>;
  nowMs?: number;
  formatDate: (iso: string) => string;
}): {
  summaries: EventAttendanceSummary[];
  closedEventCount: number;
  totalFinalizedAbsences: number;
  pdfOverviewRows: Record<string, string | number>[];
  csvAttendanceRows: Record<string, string | number>[];
  absentByEventRows: Record<string, string | number>[];
  memberStandingRows: Record<string, string | number>[];
} {
  const pendingIds = params.pendingAttendanceIds ?? new Set<string>();
  const nowMs = params.nowMs ?? Date.now();
  const summaries = params.events.map((e) =>
    summarizeEventAttendance(
      e,
      params.committees,
      params.users,
      params.attendance,
      pendingIds,
      nowMs,
    ),
  );

  const closedSummaries = summaries.filter((s) => s.finalized);

  const pdfOverviewRows: Record<string, string | number>[] = summaries.map((s) => ({
    Event: s.event.title,
    Committee: s.committeeName,
    Date: params.formatDate(s.event.start),
    Status: s.statusLabel,
    Expected: s.expectedIds.length,
    Present: s.presentCount,
    Absent: s.absentDisplay,
    "QR / Manual": `${s.qrCount} / ${s.manualCount}`,
    Rate: s.rateLabel,
  }));

  const csvAttendanceRows: Record<string, string | number>[] = summaries.map((s) => ({
    Event: s.event.title,
    Committee: s.committeeName,
    Date: params.formatDate(s.event.start),
    Status: s.statusLabel,
    Expected: s.expectedIds.length,
    Present: s.presentCount,
    Absent: s.absentDisplay,
    "Absent Members": s.absentMembersDisplay,
    QR: s.qrCount,
    Manual: s.manualCount,
    Rate: s.rateLabel,
  }));

  const absentByEventRows: Record<string, string | number>[] = [];
  for (const s of closedSummaries) {
    const dt = params.formatDate(s.event.start);
    for (const m of s.absentMembers) {
      absentByEventRows.push({
        Event: s.event.title,
        Date: dt,
        Member: m.name,
        ID: m.studentId,
        Committee: s.committeeName,
        Status: "Absent",
      });
    }
  }

  // Only closed events contribute to member attendance standing denominators and absences.
  const standingMap = new Map<
    string,
    {
      name: string;
      studentId: string;
      committee: string;
      expected: number;
      present: number;
    }
  >();
  for (const s of closedSummaries) {
    const presentSet = new Set(s.confirmedRecords.map((a) => a.userId));
    for (const uid of s.expectedIds) {
      const key = `${uid}:${s.event.committeeId}`;
      const u = params.users.find((x) => x.id === uid);
      const cur = standingMap.get(key) || {
        name: u?.name || uid,
        studentId: u?.studentId || uid,
        committee: s.committeeName,
        expected: 0,
        present: 0,
      };
      cur.expected += 1;
      if (presentSet.has(uid)) cur.present += 1;
      standingMap.set(key, cur);
    }
  }

  const memberStandingRows: Record<string, string | number>[] = [...standingMap.values()]
    .map((m) => {
      const absent = m.expected - m.present;
      const rate = m.expected
        ? `${Math.round((m.present / m.expected) * 100)}%`
        : "N/A";
      return {
        Member: m.name,
        ID: m.studentId,
        Committee: m.committee,
        Expected: m.expected,
        Present: m.present,
        Absent: absent,
        Rate: rate,
      };
    })
    .sort(
      (a, b) =>
        Number(b["Absent"]) - Number(a["Absent"]) ||
        String(a["Member"]).localeCompare(String(b["Member"])),
    );

  return {
    summaries,
    closedEventCount: closedSummaries.length,
    totalFinalizedAbsences: absentByEventRows.length,
    pdfOverviewRows,
    csvAttendanceRows,
    absentByEventRows,
    memberStandingRows,
  };
}
export function applyCommand(
  source: Dataset,
  op: Operation,
  server = false,
): Dataset {
  const data = structuredClone(source);
  if (data.seen.includes(op.id)) return data;
  const actor = data.users.find((u) => u.id === op.actorId);
  requireAccess(
    actor?.active,
    "This account is inactive. Contact the administrator.",
  );
  const command = op.command;
  const head = (id: string) =>
    requireAccess(isHeadOf(actor, data, id));
  if (command.type === "task.create") {
    head(command.task.committeeId);
    const c = data.committees.find((c) => c.id === command.task.committeeId)!;
    requireAccess(
      c.memberIds.includes(command.task.assignedTo) &&
        data.users.some((u) => u.id === command.task.assignedTo && u.role !== "admin" && u.active),
      "Choose an active member of this committee.",
    );
    requireAccess(
      command.task.title.trim() &&
        validDate(command.task.dueDate) &&
        command.task.title.trim().length <= 160,
      "Enter a title and valid due date.",
    );
    requireAccess(
      Date.parse(command.task.dueDate) > offlineRefTime(op.time),
      "Due date must be in the future.",
    );
    requireAccess(
      !data.tasks.some((t) => t.id === command.task.id),
      "This task already exists.",
    );
    data.tasks.push({
      ...command.task,
      title: command.task.title.trim(),
      assignedBy: actor.id,
      status: "Pending",
      review: "Not submitted",
      revision: 0,
    });
  } else if (command.type === "task.update" || command.type === "task.delete") {
    const task = data.tasks.find((t) => t.id === command.id);
    requireAccess(task, "Task no longer exists.");
    head(task.committeeId);
    if (task.revision !== command.revision)
      throw new ConflictError("This task has changed. Reload before editing it.");
    requireAccess(
      task.review === "Not submitted" && !task.proof,
      "Submitted, returned, or approved tasks cannot be edited or deleted; their history is retained.",
    );
    if (command.type === "task.update") {
      requireAccess(nonEmpty(command.title, 160) && validDate(command.dueDate), "Enter a title of up to 160 characters and a valid due date.");
      const committee = data.committees.find((c) => c.id === task.committeeId)!;
      requireAccess(
        committee.memberIds.includes(command.assignedTo) &&
          data.users.some((u) => u.id === command.assignedTo && u.active && u.role !== "admin"),
        "Assign an active member of this committee.",
      );
      requireAccess(
        task.status === "Pending" || task.assignedTo === command.assignedTo,
        "Reassignment is only allowed before the member starts work.",
      );
      const nextDueMs = Date.parse(command.dueDate);
      const existingDueMs = Date.parse(task.dueDate);
      const dueUnchanged =
        Number.isFinite(existingDueMs) && nextDueMs === existingDueMs;
      requireAccess(
        dueUnchanged || nextDueMs > offlineRefTime(op.time),
        "Due date must be in the future.",
      );
      task.title = command.title.trim();
      task.dueDate = dueUnchanged ? task.dueDate : command.dueDate;
      task.assignedTo = command.assignedTo;
      task.revision++;
      task.updatedAt = op.time;
    } else {
      requireAccess(task.status === "Pending", "Only not-yet-started tasks can be deleted.");
      data.tasks = data.tasks.filter((t) => t.id !== task.id);
    }
  } else if (
    command.type === "task.start" ||
    command.type === "task.submit" ||
    command.type === "task.review"
  ) {
    const task = data.tasks.find((t) => t.id === command.id);
    requireAccess(
      task && canTask(actor, data, task),
      "Task unavailable for this account.",
    );
    if (command.revision !== task.revision)
      throw new ConflictError(
        "This task changed before your action reached the server. The earlier accepted decision is preserved.",
      );
    if (command.type === "task.start") {
      requireAccess(
        isMemberOf(actor, data, task.committeeId) &&
          task.assignedTo === actor.id &&
          task.status === "Pending",
      );
      task.status = "Ongoing";
    } else if (command.type === "task.submit") {
      requireAccess(
        isMemberOf(actor, data, task.committeeId) &&
          task.assignedTo === actor.id &&
          task.status === "Ongoing",
      );
      requireAccess(
        command.proof.startsWith("data:image/") &&
          command.proof.length < 1400000,
        "Add a photo smaller than 1 MB after compression.",
      );
      task.proof = command.proof;
      task.status = "Done";
      task.review = "Awaiting review";
      task.reason = undefined;
    } else {
      head(task.committeeId);
      requireAccess(
        task.review === "Awaiting review" && task.proof,
        "A submitted photo is required for review.",
      );
      requireAccess(
        command.decision !== "Returned" || command.reason.trim().length >= 3,
        "Provide a brief return reason.",
      );
      task.review = command.decision;
      task.reason =
        command.decision === "Returned" ? command.reason.trim() : undefined;
      task.status = command.decision === "Approved" ? "Done" : "Ongoing";
      task.approvedBy = command.decision === "Approved" ? actor.id : undefined;
    }
    task.revision++;
    task.updatedAt = op.time;
  } else if (command.type === "attendance.create") {
    const record = command.record;
    requireAccess(
      record.method === "QR" || record.method === "manual",
      "Choose a valid attendance method.",
    );
    const event = data.events.find((e) => e.id === record.eventId);
    if (!server && !event && record.method === "QR" && command.offlineEvent) {
      // Provisional client-side offline scan for an event created offline on another device.
      // Never enters confirmed attendance until validated by the server against the synced event.
      requireAccess(
        actor.role !== "admin" &&
          record.userId === actor.id &&
          nonEmpty(command.token || "", 100),
        "This QR is not valid for your account.",
      );
      const committee = data.committees.find(
        (c) => c.id === command.offlineEvent!.committeeId,
      );
      requireAccess(
        committee && isMemberOf(actor, data, committee.id),
        "This event QR belongs to another committee.",
      );
      requireAccess(
        Number.isFinite(Date.parse(record.timeIn)),
        "Invalid attendance time.",
      );
      requireAccess(
        validWindow(command.offlineEvent.start, command.offlineEvent.end),
        "Event QR contains an invalid attendance window.",
      );
      requireAccess(
        openEvent(
          {
            id: record.eventId,
            title: command.offlineEvent.title,
            committeeId: command.offlineEvent.committeeId,
            date: command.offlineEvent.start,
            start: command.offlineEvent.start,
            end: command.offlineEvent.end,
            qrToken: command.token || "",
            createdBy: "",
          },
          Date.parse(record.timeIn),
        ),
        "Attendance is only available during the event time window.",
      );
      data.pendingAttendance ||= [];
      requireAccess(
        !data.attendance.some(
          (a) => a.eventId === record.eventId && a.userId === record.userId,
        ) &&
          !data.pendingAttendance.some(
            (p) => p.eventId === record.eventId && p.userId === record.userId,
          ),
        "Attendance already recorded for this event.",
      );
      data.pendingAttendance.push({
        id: record.id,
        operationId: op.id,
        eventId: record.eventId,
        committeeId: command.offlineEvent.committeeId,
        userId: actor.id,
        qrToken: command.token,
        timeIn: record.timeIn,
        enteredBy: actor.id,
        eventTitle: command.offlineEvent.title.trim().slice(0, 150),
      });
    } else {
      requireAccess(event, "Event not downloaded. Connect and sync first.");
      const committee = data.committees.find((c) => c.id === event.committeeId);
      if (record.method === "manual") {
        head(event.committeeId);
        requireAccess(
          committee && committee.memberIds.includes(record.userId),
          "This member does not belong to the event committee.",
        );
      } else {
        const isOwnMember = !!committee && isMemberOf(actor, data, committee.id);
        const isCollabMember = hasApprovedCollaboration(
          actor,
          data,
          "event",
          event.id,
          "member",
        );
        requireAccess(
          actor.role !== "admin" &&
            record.userId === actor.id &&
            command.token === event.qrToken,
          "This QR is not valid for your account.",
        );
        requireAccess(
          isOwnMember || isCollabMember,
          "This member does not belong to the event committee.",
        );
      }
      requireAccess(
        !data.attendance.some(
          (a) => a.eventId === record.eventId && a.userId === record.userId,
        ),
        "Attendance already recorded for this event.",
      );
      requireAccess(
        Number.isFinite(Date.parse(record.timeIn)),
        "Invalid attendance time.",
      );
      const valid = openEvent(event, Date.parse(record.timeIn));
      if (!server)
        requireAccess(
          valid,
          "Attendance is only available during the event time window.",
        );
      data.attendance.push({
        ...record,
        enteredBy: actor.id,
        validation: valid ? "accepted" : "review",
      });
      if (!valid)
        data.flags.push({
          id: op.id,
          actorId: actor.id,
          target: event.title,
          message:
            "Time-in outside the event window; requires review. Not included in confirmed attendance.",
          acknowledged: false,
          time: op.time,
        });
    }
  } else if (command.type === "event.create") {
    head(command.event.committeeId);
    const refTime = offlineRefTime(op.time);
    requireAccess(
      nonEmpty(command.event.title, 160) &&
        validWindow(command.event.start, command.event.end) &&
        Date.parse(command.event.start) > refTime &&
        nonEmpty(command.event.qrToken, 200),
      "Enter a title and an end time later than the start.",
    );
    requireAccess(
      !data.events.some((e) => e.id === command.event.id || e.qrToken === command.event.qrToken),
      "Event ID or QR token is already in use.",
    );
    data.events.push({ ...command.event, title: command.event.title.trim(), date: command.event.start, revision: 0 });
  } else if (command.type === "event.update" || command.type === "event.delete") {
    const event = data.events.find((e) => e.id === command.id);
    requireAccess(event, "Event no longer exists.");
    head(event.committeeId);
    if ((event.revision ?? 0) !== command.revision)
      throw new ConflictError("This event has changed. Reload before editing it.");
    requireAccess(
      !data.attendance.some((a) => a.eventId === event.id),
      "This event has attendance records and must be retained as history.",
    );
    requireAccess(
      Date.now() < Date.parse(event.start),
      "Only upcoming events can be edited or deleted.",
    );
    if (command.type === "event.update") {
      requireAccess(nonEmpty(command.title, 160) && validWindow(command.start, command.end), "Enter a valid title and an end time later than the start.");
      requireAccess(Date.parse(command.start) > Date.now(), "Updated events must start in the future.");
      event.title = command.title.trim();
      event.start = command.start;
      event.end = command.end;
      event.date = command.start;
      event.revision = (event.revision ?? 0) + 1;
    } else {
      data.events = data.events.filter((e) => e.id !== event.id);
    }
  } else if (command.type === "membership") {
    const role = command.role || "member";
    requireAccess(role === "member" || role === "head", "Choose a valid committee role.");
    const committee = data.committees.find((c) => c.id === command.committeeId);
    requireAccess(committee, "Committee no longer exists.");
    if (role === "head") {
      requireAccess(
        actor.role === "admin",
        "Only administrators can assign or remove committee heads.",
      );
    } else {
      requireAccess(
        actor.role === "admin" || isHeadOf(actor, data, command.committeeId),
      );
    }
    const target = data.users.find((u) => u.id === command.userId);
    requireAccess(
      target && target.role !== "admin" && target.active,
      "Choose an active non-administrator account.",
    );
    committee.headIds = headsOf(committee);
    if (role === "head") {
      if (command.add) {
        if (committee.memberIds.includes(target.id)) {
          requireAccess(
            !data.tasks.some(
              (t) =>
                t.committeeId === committee.id &&
                t.assignedTo === target.id &&
                t.review !== "Approved",
            ),
            "This member has unfinished or unapproved tasks. Resolve these assignments before changing their role.",
          );
          committee.memberIds = committee.memberIds.filter((id) => id !== target.id);
        }
        committee.headIds = [...new Set([...committee.headIds, target.id])];
        target.committeeIds = [...new Set([...target.committeeIds, committee.id])];
      } else {
        requireAccess(
          target.id !== committee.headId,
          "The primary committee head cannot be removed here.",
        );
        committee.headIds = committee.headIds.filter((id) => id !== target.id);
        if (!committee.memberIds.includes(target.id)) {
          target.committeeIds = target.committeeIds.filter((id) => id !== committee.id);
        }
      }
    } else {
      if (command.add) {
        requireAccess(
          !committee.headIds.includes(target.id),
          "This account is already a head of this committee.",
        );
      } else {
        requireAccess(
          !data.tasks.some(
            (t) =>
              t.committeeId === committee.id &&
              t.assignedTo === target.id &&
              t.review !== "Approved",
          ),
          "This member has unfinished or unapproved tasks. Resolve these assignments before removing membership.",
        );
      }
      committee.memberIds = command.add
        ? [...new Set([...committee.memberIds, target.id])]
        : committee.memberIds.filter((id) => id !== target.id);
      target.committeeIds = command.add
        ? [...new Set([...target.committeeIds, committee.id])]
        : committee.headIds.includes(target.id)
          ? target.committeeIds
          : target.committeeIds.filter((id) => id !== committee.id);
    }
  } else if (command.type === "collaboration.request") {
    const req = command.collaboration;
    requireAccess(
      req &&
        (req.resourceType === "task" || req.resourceType === "event") &&
        nonEmpty(req.id, 64) &&
        nonEmpty(req.resourceId, 64) &&
        nonEmpty(req.ownerCommitteeId, 64) &&
        nonEmpty(req.partnerCommitteeId, 64),
      "Provide a valid resource and partner committee.",
    );
    requireAccess(
      req.ownerCommitteeId !== req.partnerCommitteeId,
      "Choose a different committee to collaborate with.",
    );
    requireAccess(
      !req.note || req.note.trim().length <= 255,
      "Collaboration note must be 255 characters or fewer.",
    );
    const isAdmin = actor.role === "admin";
    requireAccess(
      isAdmin || isHeadOf(actor, data, req.ownerCommitteeId),
      "Only an authorized committee head or administrator can request collaboration.",
    );
    const partnerKnown =
      data.committees.some((c) => c.id === req.partnerCommitteeId) ||
      (data.committeeDirectory || []).some((c) => c.id === req.partnerCommitteeId);
    requireAccess(partnerKnown, "Partner committee was not found.");
    const resourceOwned =
      req.resourceType === "task"
        ? data.tasks.some(
            (t) => t.id === req.resourceId && t.committeeId === req.ownerCommitteeId,
          )
        : data.events.some(
            (e) => e.id === req.resourceId && e.committeeId === req.ownerCommitteeId,
          );
    requireAccess(
      resourceOwned,
      "The selected task or event does not belong to the owning committee.",
    );
    data.collaborations ||= [];
    const existing = data.collaborations.find(
      (c) =>
        c.resourceType === req.resourceType &&
        c.resourceId === req.resourceId &&
        c.partnerCommitteeId === req.partnerCommitteeId,
    );
    if (existing) {
      requireAccess(
        existing.status === "rejected" || existing.status === "revoked",
        "An active or pending collaboration with this committee already exists.",
      );
      existing.status = isAdmin && server ? "approved" : "pending";
      existing.requestedBy = actor.id;
      existing.ownerApprovedBy = isAdmin ? undefined : actor.id;
      existing.partnerApprovedBy = undefined;
      existing.adminApprovedBy = isAdmin && server ? actor.id : undefined;
      existing.revokedBy = undefined;
      existing.note = req.note?.trim() || undefined;
      existing.revision += 1;
      existing.updatedAt = op.time;
    } else {
      requireAccess(
        !data.collaborations.some((c) => c.id === req.id),
        "Collaboration ID already exists.",
      );
      const created: Collaboration = {
        id: req.id,
        resourceType: req.resourceType,
        resourceId: req.resourceId,
        ownerCommitteeId: req.ownerCommitteeId,
        partnerCommitteeId: req.partnerCommitteeId,
        // Never grant approval offline: non-admin requests always start pending,
        // and admin requests only mark approved on the server (admin is online-only).
        status: isAdmin && server ? "approved" : "pending",
        requestedBy: actor.id,
        ownerApprovedBy: isAdmin ? undefined : actor.id,
        partnerApprovedBy: undefined,
        adminApprovedBy: isAdmin && server ? actor.id : undefined,
        note: req.note?.trim() || undefined,
        revision: 0,
        createdAt: op.time,
        updatedAt: op.time,
      };
      data.collaborations.push(created);
    }
  } else if (command.type === "collaboration.respond") {
    requireAccess(
      command.decision === "approved" ||
        command.decision === "rejected" ||
        command.decision === "revoked",
      "Choose a valid collaboration decision.",
    );
    data.collaborations ||= [];
    const collab = data.collaborations.find((c) => c.id === command.id);
    requireAccess(collab, "Collaboration request no longer exists.");
    if (collab.revision !== command.revision) {
      throw new ConflictError(
        "This collaboration changed before your action reached the server. Reload and try again.",
      );
    }
    const isAdmin = actor.role === "admin";
    const isOwnerHead = isHeadOf(actor, data, collab.ownerCommitteeId);
    const isPartnerHead = isHeadOf(actor, data, collab.partnerCommitteeId);
    requireAccess(
      isAdmin || isOwnerHead || isPartnerHead,
      "Only an authorized committee head or administrator can update this collaboration.",
    );
    if (command.decision === "approved") {
      requireAccess(
        collab.status === "pending",
        "Only pending collaboration requests can be approved.",
      );
      if (isAdmin) {
        collab.adminApprovedBy = actor.id;
        collab.status = "approved";
      } else {
        if (isOwnerHead && !collab.ownerApprovedBy) {
          collab.ownerApprovedBy = actor.id;
        }
        if (isPartnerHead && !collab.partnerApprovedBy) {
          collab.partnerApprovedBy = actor.id;
        }
        requireAccess(
          !!(collab.ownerApprovedBy && collab.partnerApprovedBy),
          "Waiting for approval from the other committee head or an administrator.",
        );
        collab.status = "approved";
      }
      collab.revokedBy = undefined;
    } else if (command.decision === "rejected") {
      requireAccess(
        collab.status === "pending",
        "Only pending collaboration requests can be rejected.",
      );
      collab.status = "rejected";
    } else {
      requireAccess(
        collab.status === "approved",
        "Only approved collaborations can be revoked.",
      );
      collab.status = "revoked";
      collab.revokedBy = actor.id;
    }
    collab.revision += 1;
    collab.updatedAt = op.time;
  } else if (command.type === "committee.create") {
    requireAccess(actor.role === "admin");
    requireAccess(
      nonEmpty(command.committee.name, 100) &&
        data.users.some(
          (u) =>
            u.id === command.committee.headId && u.role === "head" && u.active,
        ),
      "Enter a name and choose an active head.",
    );
    requireAccess(!data.committees.some((c) => c.id === command.committee.id), "Committee ID already exists.");
    requireAccess(
      !data.committees.some((c) => c.name.trim().toLowerCase() === command.committee.name.trim().toLowerCase()),
      "A committee with this name already exists.",
    );
    const committee = { ...command.committee, name: command.committee.name.trim(), description: command.committee.description?.trim() ?? "", headIds: [command.committee.headId], memberIds: [], revision: 0 };
    data.committees.push(committee);
    const newHead = data.users.find((u) => u.id === committee.headId)!;
    newHead.committeeIds = [...new Set([...newHead.committeeIds, committee.id])];
  } else if (command.type === "committee.update" || command.type === "committee.delete") {
    requireAccess(actor.role === "admin");
    const committee = data.committees.find((c) => c.id === command.id);
    requireAccess(committee, "Committee no longer exists.");
    if ((committee.revision ?? 0) !== command.revision)
      throw new ConflictError("This committee has changed. Reload before editing it.");
    if (command.type === "committee.update") {
      requireAccess(nonEmpty(command.name, 100) && command.description.length <= 500, "Enter a name of up to 100 characters and description of up to 500 characters.");
      requireAccess(
        !data.committees.some((c) => c.id !== committee.id && c.name.trim().toLowerCase() === command.name.trim().toLowerCase()),
        "A committee with this name already exists.",
      );
      committee.name = command.name.trim();
      committee.description = command.description.trim();
      committee.revision = (committee.revision ?? 0) + 1;
    } else {
      requireAccess(
        !committee.memberIds.length &&
          !data.tasks.some((t) => t.committeeId === committee.id) &&
          !data.events.some((e) => e.committeeId === committee.id),
        "Remove members first. Committees with tasks or events cannot be deleted because history must be preserved.",
      );
      data.committees = data.committees.filter((c) => c.id !== committee.id);
      for (const u of data.users) u.committeeIds = u.committeeIds.filter((id) => id !== committee.id);
    }
  } else if (command.type === "user.save") {
    requireAccess(actor.role === "admin");
    requireAccess(
      nonEmpty(command.user.name, 100) && nonEmpty(command.user.studentId, 40),
      "Name and institutional ID are required.",
    );
    requireAccess(
      !data.users.some(
        (u) =>
          u.studentId.trim().toLowerCase() === command.user.studentId.trim().toLowerCase() && u.id !== command.user.id,
      ),
      "This institutional ID is already in use.",
    );
    requireAccess(["member", "head", "admin"].includes(command.user.role), "Invalid access role.");
    const old = data.users.find((u) => u.id === command.user.id);
    if (old && !command.user.active)
      requireAccess(!data.committees.some((c) => headsOf(c).includes(old.id)), "Reassign this head's committees before deactivating the account.");
    if (old && old.role !== command.user.role)
      requireAccess(
        !data.committees.some(
          (c) => headsOf(c).includes(old.id) || c.memberIds.includes(old.id),
        ) &&
          !data.tasks.some((t) => t.assignedTo === old.id || t.assignedBy === old.id || t.approvedBy === old.id) &&
          !data.events.some((e) => e.createdBy === old.id) &&
          !data.attendance.some((a) => a.userId === old.id || a.enteredBy === old.id),
        "This account still has committee responsibilities or related history. Keep its current role.",
      );
    if (
      old?.role === "admin" &&
      (command.user.role !== "admin" || !command.user.active)
    )
      requireAccess(
        data.users.some(
          (u) => u.id !== old.id && u.role === "admin" && u.active,
        ),
        "Keep at least one active administrator.",
      );
    if (old && old.id === actor.id && !command.user.active)
      requireAccess(false, "You cannot deactivate your own signed-in account.");
    if (old) Object.assign(old, { ...command.user, name: command.user.name.trim(), studentId: command.user.studentId.trim(), committeeIds: old.committeeIds });
    else {
      requireAccess(!data.users.some((u) => u.id === command.user.id), "User ID already exists.");
      data.users.push({ ...command.user, name: command.user.name.trim(), studentId: command.user.studentId.trim(), committeeIds: [] });
    }
  } else if (command.type === "user.delete") {
    requireAccess(actor.role === "admin");
    const user = data.users.find((u) => u.id === command.id);
    requireAccess(user, "Account no longer exists.");
    requireAccess(user.id !== actor.id, "You cannot delete your signed-in account.");
    requireAccess(
      !data.committees.some((c) => headsOf(c).includes(user.id) || c.memberIds.includes(user.id)) &&
        !data.tasks.some((t) => t.assignedTo === user.id || t.assignedBy === user.id || t.approvedBy === user.id) &&
        !data.events.some((e) => e.createdBy === user.id) &&
        !data.attendance.some((a) => a.userId === user.id || a.enteredBy === user.id) &&
        !data.audit.some((a) => a.actorId === user.id) &&
        !data.flags.some((f) => f.actorId === user.id),
      "Account has related history. Deactivate it instead of deleting it.",
    );
    data.users = data.users.filter((u) => u.id !== user.id);
  } else if (command.type === "flag.acknowledge") {
    requireAccess(actor.role === "admin" || isAnyHead(actor, data));
    const flag = data.flags.find((f) => f.id === command.id);
    requireAccess(
      flag && (actor.role === "admin" || flag.actorId === actor.id),
    );
    flag.acknowledged = true;
  }
  data.seen.push(op.id);
  data.audit.unshift({
    id: op.id,
    actorId: actor.id,
    action: command.type,
    target: targetOf(command, source),
    time: op.time,
  });
  return data;
}
export function targetOf(c: Command, source?: Dataset): string {
  if ("task" in c) return c.task.title;
  if ("title" in c) return c.title;
  if ("name" in c) return c.name;
  if ("record" in c)
    return (
      c.offlineEvent?.title ||
      source?.events.find((e) => e.id === c.record.eventId)?.title ||
      c.record.eventId
    );
  if ("event" in c) return c.event.title;
  if ("committee" in c) return c.committee.name;
  if ("collaboration" in c) return `${c.collaboration.resourceType}:${c.collaboration.resourceId}`;
  if ("user" in c) return c.user.name;
  if ("committeeId" in c) return c.committeeId;
  if (source && "id" in c) {
    if (c.type.startsWith("task.")) return source.tasks.find((t) => t.id === c.id)?.title || c.id;
    if (c.type.startsWith("event.")) return source.events.find((e) => e.id === c.id)?.title || c.id;
    if (c.type.startsWith("committee.")) return source.committees.find((item) => item.id === c.id)?.name || c.id;
    if (c.type.startsWith("user.")) return source.users.find((u) => u.id === c.id)?.name || c.id;
  }
  return c.id;
}

export interface ReconcileResult {
  attendanceToInsert: Attendance[];
  flagsToInsert: Flag[];
  auditToInsert: Audit[];
  resolvedIds: string[];
}

// Reconciles server-held provisional offline QR scans against an authorized,
// newly synced event. Provisional QR data is treated as untrusted until
// committee membership, qrToken, uniqueness, and event window are verified here.
export function reconcileDeferredAttendance(
  data: Pick<Dataset, "committees" | "users" | "attendance">,
  event: Event,
  deferredRows: PendingOfflineAttendance[],
  nowIso = new Date().toISOString(),
): ReconcileResult {
  const committee = data.committees.find((c) => c.id === event.committeeId);
  const seenUsers = new Set(
    data.attendance
      .filter((a) => a.eventId === event.id)
      .map((a) => a.userId),
  );
  const attendanceToInsert: Attendance[] = [];
  const flagsToInsert: Flag[] = [];
  const auditToInsert: Audit[] = [];
  const resolvedIds: string[] = [];

  for (const row of deferredRows) {
    if (row.eventId !== event.id) continue;
    resolvedIds.push(row.id);
    if (seenUsers.has(row.userId)) continue;

    const user = data.users.find((u) => u.id === row.userId);
    const eligible =
      !!committee &&
      row.committeeId === event.committeeId &&
      row.qrToken === event.qrToken &&
      committee.memberIds.includes(row.userId) &&
      user?.role !== "admin" &&
      !!user?.active &&
      Number.isFinite(Date.parse(row.timeIn));

    const opKey = row.operationId || row.id;
    if (!eligible) {
      flagsToInsert.push({
        id: `flag-${opKey}`.slice(0, 64),
        actorId: event.createdBy,
        target: event.title.slice(0, 200),
        message:
          "Rejected provisional offline attendance scan: QR token, committee, or account eligibility did not match the synced event.",
        acknowledged: false,
        time: nowIso,
      });
      continue;
    }

    seenUsers.add(row.userId);
    const valid = openEvent(event, Date.parse(row.timeIn));
    attendanceToInsert.push({
      id: row.id,
      eventId: event.id,
      userId: row.userId,
      timeIn: row.timeIn,
      method: "QR",
      enteredBy: row.userId,
      validation: valid ? "accepted" : "review",
    });
    auditToInsert.push({
      id: `rec-${opKey}`.slice(0, 64),
      actorId: row.userId,
      action: "attendance.reconciled",
      target: event.title.slice(0, 200),
      time: nowIso,
    });
    if (!valid) {
      flagsToInsert.push({
        id: `flag-${opKey}`.slice(0, 64),
        actorId: event.createdBy,
        target: event.title.slice(0, 200),
        message:
          "Offline time-in outside the synced event window; requires review. Not included in confirmed attendance.",
        acknowledged: false,
        time: nowIso,
      });
    }
  }

  return { attendanceToInsert, flagsToInsert, auditToInsert, resolvedIds };
}
