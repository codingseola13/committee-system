import type {
  User,
  Dataset,
  Command,
  Operation,
  Event,
  Task,
  Attendance,
} from "./models";

export class ConflictError extends Error {}
export function canCommittee(
  user: User,
  data: Dataset,
  committeeId: string,
): boolean {
  const committee = data.committees.find((c) => c.id === committeeId);
  return (
    !!committee &&
    (user.role === "admin" ||
      (user.role === "head"
        ? committee.headId === user.id
        : committee.memberIds.includes(user.id)))
  );
}
export function canTask(user: User, data: Dataset, task: Task): boolean {
  return user.role === "member"
    ? task.assignedTo === user.id
    : canCommittee(user, data, task.committeeId);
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
    requireAccess(actor.role === "head" && canCommittee(actor, data, id));
  if (command.type === "task.create") {
    head(command.task.committeeId);
    const c = data.committees.find((c) => c.id === command.task.committeeId)!;
    requireAccess(
      c.memberIds.includes(command.task.assignedTo) && data.users.some((u) => u.id === command.task.assignedTo && u.role === "member" && u.active),
      "Choose an active member of this committee.",
    );
    requireAccess(
      command.task.title.trim() &&
        validDate(command.task.dueDate) &&
        command.task.title.trim().length <= 160,
      "Enter a title and valid due date.",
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
          data.users.some((u) => u.id === command.assignedTo && u.active && u.role === "member"),
        "Assign an active member of this committee.",
      );
      requireAccess(
        task.status === "Pending" || task.assignedTo === command.assignedTo,
        "Reassignment is only allowed before the member starts work.",
      );
      task.title = command.title.trim();
      task.dueDate = command.dueDate;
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
        actor.role === "member" &&
          task.assignedTo === actor.id &&
          task.status === "Pending",
      );
      task.status = "Ongoing";
    } else if (command.type === "task.submit") {
      requireAccess(
        actor.role === "member" &&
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
    requireAccess(event, "Event not downloaded. Connect and sync first.");
    const committee = data.committees.find((c) => c.id === event.committeeId)!;
    requireAccess(
      committee.memberIds.includes(record.userId),
      "This member does not belong to the event committee.",
    );
    if (record.method === "manual") {
      head(event.committeeId);
    } else {
      requireAccess(
        actor.role === "member" &&
          record.userId === actor.id &&
          command.token === event.qrToken,
        "This QR is not valid for your account.",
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
  } else if (command.type === "event.create") {
    head(command.event.committeeId);
    requireAccess(
      nonEmpty(command.event.title, 160) &&
        validWindow(command.event.start, command.event.end) &&
        Date.parse(command.event.start) > Date.now() &&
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
    head(command.committeeId);
    const committee = data.committees.find(
      (c) => c.id === command.committeeId,
    )!;
    const member = data.users.find((u) => u.id === command.userId);
    requireAccess(
      member?.role === "member" && member.active,
      "Choose an active member account.",
    );
    if (!command.add)
      requireAccess(
        !data.tasks.some((t) => t.committeeId === committee.id && t.assignedTo === member.id && t.review !== "Approved"),
        "This member has unfinished or unapproved tasks. Resolve these assignments before removing membership.",
      );
    committee.memberIds = command.add
      ? [...new Set([...committee.memberIds, member.id])]
      : committee.memberIds.filter((id) => id !== member.id);
    member.committeeIds = command.add
      ? [...new Set([...member.committeeIds, committee.id])]
      : member.committeeIds.filter((id) => id !== committee.id);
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
    const committee = { ...command.committee, name: command.committee.name.trim(), description: command.committee.description?.trim() ?? "", memberIds: [], revision: 0 };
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
    if (old?.role === "head" && !command.user.active)
      requireAccess(!data.committees.some((c) => c.headId === old.id), "Reassign this head's committees before deactivating the account.");
    if (old && old.role !== command.user.role)
      requireAccess(
        !data.committees.some(
          (c) => c.headId === old.id || c.memberIds.includes(old.id),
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
      !data.committees.some((c) => c.headId === user.id || c.memberIds.includes(user.id)) &&
        !data.tasks.some((t) => t.assignedTo === user.id || t.assignedBy === user.id || t.approvedBy === user.id) &&
        !data.events.some((e) => e.createdBy === user.id) &&
        !data.attendance.some((a) => a.userId === user.id || a.enteredBy === user.id) &&
        !data.audit.some((a) => a.actorId === user.id) &&
        !data.flags.some((f) => f.actorId === user.id),
      "Account has related history. Deactivate it instead of deleting it.",
    );
    data.users = data.users.filter((u) => u.id !== user.id);
  } else if (command.type === "flag.acknowledge") {
    requireAccess(actor.role !== "member");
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
  if ("record" in c) return c.record.eventId;
  if ("event" in c) return c.event.title;
  if ("committee" in c) return c.committee.name;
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
