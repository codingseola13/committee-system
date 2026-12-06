import test from "node:test";
import assert from "node:assert/strict";
import {
  applyCommand,
  canCommittee,
  canTask,
  attendanceRate,
  ConflictError,
  openEvent,
} from "../src/app/core/domain.ts";
import { seedData, sampleProof } from "../src/app/core/seed.ts";
import { csvCell } from "../src/app/core/export.ts";
import type { Operation, Command } from "../src/app/core/models.ts";

const operation = (
  actorId: string,
  command: Command,
  id = crypto.randomUUID(),
): Operation => ({
  id,
  actorId,
  command,
  time: new Date().toISOString(),
  state: "pending",
});
test("member and head access stays scoped to owned records and committees", () => {
  const d = seedData();
  const member = d.users.find((u) => u.id === "m1")!;
  const head = d.users.find((u) => u.id === "h1")!;
  assert(canTask(member, d, d.tasks[0]));
  assert(!canTask(member, d, d.tasks[4]));
  assert(canCommittee(head, d, "c1"));
  assert(!canCommittee(head, d, "c3"));
});
test("task cycle keeps progress and review separate", () => {
  let d = seedData();
  d = applyCommand(
    d,
    operation("m1", {
      type: "task.submit",
      id: "t1",
      revision: 0,
      proof: sampleProof,
    }),
  );
  assert.equal(d.tasks[0].status, "Done");
  assert.equal(d.tasks[0].review, "Awaiting review");
  d = applyCommand(
    d,
    operation("h1", {
      type: "task.review",
      id: "t1",
      revision: 1,
      decision: "Returned",
      reason: "Include the complete checklist.",
    }),
  );
  assert.equal(d.tasks[0].status, "Ongoing");
  assert.equal(d.tasks[0].review, "Returned");
  d = applyCommand(
    d,
    operation("m1", {
      type: "task.submit",
      id: "t1",
      revision: 2,
      proof: sampleProof,
    }),
  );
  d = applyCommand(
    d,
    operation("h1", {
      type: "task.review",
      id: "t1",
      revision: 3,
      decision: "Approved",
      reason: "",
    }),
  );
  assert.equal(d.tasks[0].review, "Approved");
  assert.throws(() =>
    applyCommand(
      d,
      operation("m1", {
        type: "task.submit",
        id: "t1",
        revision: 4,
        proof: sampleProof,
      }),
    ),
  );
});
test("members cannot approve and administrators cannot assume head mutations", () => {
  const d = seedData();
  assert.throws(() =>
    applyCommand(
      d,
      operation("m1", {
        type: "task.review",
        id: "t5",
        revision: 0,
        decision: "Approved",
        reason: "",
      }),
    ),
  );
  assert.throws(() =>
    applyCommand(
      d,
      operation("a1", {
        type: "task.review",
        id: "t5",
        revision: 0,
        decision: "Approved",
        reason: "",
      }),
    ),
  );
});
test("empty proof and return reason are rejected", () => {
  const d = seedData();
  assert.throws(() =>
    applyCommand(
      d,
      operation("m1", {
        type: "task.submit",
        id: "t1",
        revision: 0,
        proof: "",
      }),
    ),
  );
  assert.throws(() =>
    applyCommand(
      d,
      operation("h1", {
        type: "task.review",
        id: "t5",
        revision: 0,
        decision: "Returned",
        reason: "",
      }),
    ),
  );
});
test("first server-accepted review survives a later conflicting revision", () => {
  const first = operation("h1", {
    type: "task.review",
    id: "t5",
    revision: 0,
    decision: "Approved",
    reason: "",
  });
  const second = operation("h1", {
    type: "task.review",
    id: "t5",
    revision: 0,
    decision: "Returned",
    reason: "Late feedback",
  });
  const d = applyCommand(seedData(), first, true);
  assert.throws(() => applyCommand(d, second, true), ConflictError);
  assert.equal(d.tasks.find((t) => t.id === "t5")!.review, "Approved");
});
test("operation IDs are idempotent", () => {
  const op = operation("m1", { type: "task.start", id: "t2", revision: 0 });
  const d = applyCommand(seedData(), op, true);
  const twice = applyCommand(d, op, true);
  assert.equal(twice.tasks.find((t) => t.id === "t2")!.revision, 1);
  assert.equal(twice.audit.length, 1);
});
test("attendance uses logged-in identity and blocks duplicates", () => {
  const d = seedData();
  const command: Command = {
    type: "attendance.create",
    record: {
      id: "new",
      eventId: "e1",
      userId: "m1",
      timeIn: new Date().toISOString(),
      method: "QR",
      enteredBy: "forged",
      validation: "accepted",
    },
    token: "committee-demo-e1",
  };
  const next = applyCommand(d, operation("m1", command), true);
  assert.equal(next.attendance.at(-1)!.enteredBy, "m1");
  assert.throws(
    () =>
      applyCommand(
        next,
        operation("m1", {
          ...command,
          record: { ...command.record, id: "second" },
        }),
        true,
      ),
    /already recorded/,
  );
});
test("members cannot record manual attendance", () => {
  const d = seedData();
  assert.throws(() =>
    applyCommand(
      d,
      operation("m1", {
        type: "attendance.create",
        record: {
          id: "new",
          eventId: "e1",
          userId: "m4",
          timeIn: new Date().toISOString(),
          method: "manual",
          enteredBy: "m1",
          validation: "accepted",
        },
      }),
    ),
  );
});
test("manual attendance records the head and enforces eligibility", () => {
  const d = seedData();
  const command: Command = {
    type: "attendance.create",
    record: {
      id: "new",
      eventId: "e1",
      userId: "m4",
      timeIn: new Date().toISOString(),
      method: "manual",
      enteredBy: "m1",
      validation: "accepted",
    },
  };
  const next = applyCommand(d, operation("h1", command), true);
  assert.equal(next.attendance.at(-1)!.enteredBy, "h1");
  assert.throws(() => applyCommand(d, operation("h2", command)));
});
test("offline cached validation rejects closed events; server retains a review flag", () => {
  const d = seedData();
  const op = operation("m6", {
    type: "attendance.create",
    record: {
      id: "new",
      eventId: "e4",
      userId: "m7",
      timeIn: new Date().toISOString(),
      method: "manual",
      enteredBy: "h1",
      validation: "accepted",
    },
  });
  op.actorId = "h1";
  assert.throws(() => applyCommand(d, op), /window/);
  const next = applyCommand(d, op, true);
  assert.equal(next.attendance.at(-1)!.validation, "review");
  assert.equal(next.flags.length, 1);
});
test("attendance rate excludes duplicates, unrelated members, and flagged entries", () => {
  const d = seedData();
  const rows = [
    ...d.attendance.filter((a) => a.eventId === "e1"),
    ...d.attendance.filter((a) => a.eventId === "e1"),
    { ...d.attendance[0], userId: "outsider" },
    { ...d.attendance[0], userId: "m4", validation: "review" as const },
  ];
  assert.equal(attendanceRate(d.committees[0].memberIds, rows), 40);
  assert.equal(attendanceRate([], rows), null);
});
test("membership updates both sides without deleting history", () => {
  const d = seedData();
  const next = applyCommand(
    d,
    operation("h1", {
      type: "membership",
      committeeId: "c1",
      userId: "m5",
      add: false,
    }),
  );
  assert(!next.committees[0].memberIds.includes("m5"));
  assert(!next.users.find((u) => u.id === "m5")!.committeeIds.includes("c1"));
  assert.equal(next.tasks.length, d.tasks.length);
  assert.equal(next.attendance.length, d.attendance.length);
});
test("last administrator cannot be disabled", () => {
  const d = seedData();
  assert.throws(
    () =>
      applyCommand(
        d,
        operation("a1", {
          type: "user.save",
          user: { ...d.users.find((u) => u.id === "a1")!, active: false },
        }),
      ),
    /at least one active administrator/,
  );
});
test("CSV cells escape quotes and formula prefixes", () => {
  assert.equal(csvCell('a"b'), '"a""b"');
  assert.equal(csvCell("=SUM(A1:A3)"), '"\'=SUM(A1:A3)"');
  assert.equal(csvCell("ok"), '"ok"');
});
test("event window includes endpoints and rejects values outside the range", () => {
  const e = seedData().events[0];
  assert(openEvent(e, Date.parse(e.start)));
  assert(openEvent(e, Date.parse(e.end)));
  assert(!openEvent(e, Date.parse(e.end) + 1));
});

test("head can edit an unsubmitted assignment with a new revision", () => {
  const original = seedData();
  const updated = applyCommand(original, operation("h1", {
    type: "task.update", id: "t2", revision: 0,
    title: "Revised launch artwork", assignedTo: "m7", dueDate: new Date(Date.now() + 86400000).toISOString(),
  }));
  assert.equal(updated.tasks.find((t) => t.id === "t2")!.title, "Revised launch artwork");
  assert.equal(updated.tasks.find((t) => t.id === "t2")!.assignedTo, "m7");
  assert.equal(updated.tasks.find((t) => t.id === "t2")!.revision, 1);
  assert.equal(original.tasks.find((t) => t.id === "t2")!.title, "Design event announcement");
  assert.throws(() => applyCommand(updated, operation("h1", {
    type: "task.update", id: "t2", revision: 0,
    title: "Stale", assignedTo: "m7", dueDate: new Date().toISOString(),
  })), ConflictError);
});
test("task mutations enforce assignment, role, and proof/history limits", () => {
  const d = seedData();
  assert.throws(() => applyCommand(d, operation("h2", {
    type: "task.update", id: "t2", revision: 0,
    title: "Unauthorized", assignedTo: "m6", dueDate: new Date().toISOString(),
  })));
  assert.throws(() => applyCommand(d, operation("m1", { type: "task.delete", id: "t2", revision: 0 })));
  assert.throws(() => applyCommand(d, operation("h1", {
    type: "task.update", id: "t1", revision: 0,
    title: "Reassign after starting", assignedTo: "m2", dueDate: new Date().toISOString(),
  })), /Reassignment/);
  assert.throws(() => applyCommand(d, operation("h1", { type: "task.delete", id: "t5", revision: 0 })), /history/);
  assert.throws(() => applyCommand(d, operation("h1", { type: "task.delete", id: "t1", revision: 0 })), /Only not-yet-started/);
  assert.throws(() => applyCommand(d, operation("h1", {
    type: "task.update", id: "t2", revision: 0,
    title: "Empty assignee", assignedTo: "m10", dueDate: new Date().toISOString(),
  })), /active member/);
});
test("head deletes only not-yet-started tasks and creates audit entry", () => {
  const d = applyCommand(seedData(), operation("h1", { type: "task.delete", id: "t2", revision: 0 }));
  assert.equal(d.tasks.some((t) => t.id === "t2"), false);
  assert.equal(d.audit[0].action, "task.delete");
});
test("event editing retains a stable QR and rejects stale revisions", () => {
  let d = seedData();
  const e = d.events.find((item) => item.id === "e2")!;
  const future = new Date(Date.now() + 3 * 86400000).toISOString();
  const later = new Date(Date.now() + 3 * 86400000 + 3600000).toISOString();
  d = applyCommand(d, operation("h1", {
    type: "event.update", id: "e2", revision: 0,
    title: "Updated showcase", start: future, end: later,
  }));
  const edited = d.events.find((item) => item.id === "e2")!;
  assert.equal(edited.qrToken, e.qrToken);
  assert.equal(edited.revision, 1);
  assert.equal(edited.date, future);
  assert.throws(() => applyCommand(d, operation("h1", {
    type: "event.update", id: "e2", revision: 0,
    title: "Old revision", start: future, end: later,
  })), ConflictError);
  assert.throws(() => applyCommand(d, operation("h2", {
    type: "event.delete", id: "e2", revision: 1,
  })));
});
test("event deletion retains attended or started history", () => {
  const d = seedData();
  assert.throws(() => applyCommand(d, operation("h1", { type: "event.delete", id: "e1", revision: 0 })), /attendance records/);
  assert.throws(() => applyCommand(d, operation("h1", { type: "event.delete", id: "e4", revision: 0 })));
  const next = applyCommand(d, operation("h1", { type: "event.delete", id: "e2", revision: 0 }));
  assert(!next.events.some((e) => e.id === "e2"));
});
test("event creation rejects invalid, duplicate, and past dates", () => {
  const d = seedData();
  const event = { ...d.events[1], id: "new-event", qrToken: "new-token" };
  assert.throws(() => applyCommand(d, operation("h1", { type: "event.create", event: { ...event, start: "not a date" } })));
  assert.throws(() => applyCommand(d, operation("h1", { type: "event.create", event: { ...event, end: event.start } })));
  assert.throws(() => applyCommand(d, operation("h1", { type: "event.create", event: { ...event, start: "2020-01-01T00:00:00.000Z", end: "2020-01-01T01:00:00.000Z" } })));
  assert.throws(() => applyCommand(d, operation("h1", { type: "event.create", event: { ...event, qrToken: "committee-demo-e2" } })), /already in use/);
});
test("administrator updates committee names but cannot erase active history", () => {
  let d = seedData();
  d = applyCommand(d, operation("a1", {
    type: "committee.update", id: "c1", revision: 0,
    name: "Operations & Coordination", description: "Safer committee operations",
  }));
  assert.equal(d.committees.find((c) => c.id === "c1")!.revision, 1);
  assert.equal(d.tasks[0].committeeId, "c1");
  assert.throws(() => applyCommand(d, operation("a1", {
    type: "committee.update", id: "c1", revision: 0, name: "Stale", description: "",
  })), ConflictError);
  assert.throws(() => applyCommand(d, operation("a1", { type: "committee.delete", id: "c1", revision: 1 })), /Remove members first/);
  assert.throws(() => applyCommand(d, operation("h1", {
    type: "committee.update", id: "c1", revision: 1, name: "Bad role", description: "",
  })));
});
test("fresh empty committee is deletable and cleans up head reference", () => {
  let d = seedData();
  const newC = { id: "c-new", name: "New Committee", description: "", headId: "h1", memberIds: ["m1"], color: "#167060" };
  d = applyCommand(d, operation("a1", { type: "committee.create", committee: newC }));
  assert.deepEqual(d.committees.find((c) => c.id === "c-new")!.memberIds, []);
  assert(d.users.find((u) => u.id === "h1")!.committeeIds.includes("c-new"));
  d = applyCommand(d, operation("a1", { type: "committee.delete", id: "c-new", revision: 0 }));
  assert(!d.committees.some((c) => c.id === "c-new"));
  assert(!d.users.find((u) => u.id === "h1")!.committeeIds.includes("c-new"));
});
test("account deletion only works when no references exist", () => {
  let d = seedData();
  d = applyCommand(d, operation("a1", {
    type: "user.save", user: { id: "unused", name: "Unused Person", studentId: "X-NEW", active: true, role: "member", committeeIds: ["c1"] },
  }));
  assert.deepEqual(d.users.find((u) => u.id === "unused")!.committeeIds, []);
  d = applyCommand(d, operation("a1", { type: "user.delete", id: "unused" }));
  assert(!d.users.some((u) => u.id === "unused"));
  assert.throws(() => applyCommand(d, operation("a1", { type: "user.delete", id: "m1" })), /related history/);
  assert.throws(() => applyCommand(d, operation("a1", { type: "user.delete", id: "a1" })), /signed-in/);
  assert.throws(() => applyCommand(d, operation("h1", { type: "user.delete", id: "m1" })));
});
test("cannot deactivate an assigned committee head", () => {
  const d = seedData();
  assert.throws(() => applyCommand(d, operation("a1", {
    type: "user.save", user: { ...d.users.find((u) => u.id === "h1")!, active: false },
  })), /Reassign/);
});

test("unfinished committee assignments block removing members", () => {
  const d = seedData();
  assert.throws(() => applyCommand(d, operation("h1", {
    type: "membership", committeeId: "c1", userId: "m1", add: false,
  })), /unfinished or unapproved/);
  assert(d.committees[0].memberIds.includes("m1"));
});
test("institutional ID uniqueness ignores case and surrounding spaces", () => {
  const d = seedData();
  assert.throws(() => applyCommand(d, operation("a1", {
    type: "user.save", user: {
      id: "new-person", name: "Duplicate", studentId: " fac-001 ", active: true,
      role: "member", committeeIds: [],
    },
  })), /already in use/);
});


test("event creation requires a usable QR token", () => {
  const data = seedData();
  const event = {
    ...data.events[1],
    id: "new-without-token",
    qrToken: "",
  };
  assert.throws(() => applyCommand(data, operation("h1", {
    type: "event.create",
    event,
  })));
});

test("attendance method is checked at the domain boundary", () => {
  const data = seedData();
  const invalid = {
    ...data.attendance[0],
    id: "new-attendance",
    userId: "m1",
    method: "unknown",
  };
  assert.throws(() => applyCommand(data, operation("m1", {
    type: "attendance.create",
    record: invalid as unknown as typeof data.attendance[number],
    token: "committee-demo-e1",
  })), /valid attendance method/);
});

test("role changes retain the meaning of historical task assignments", () => {
  const data = seedData();
  const member = data.users.find((user) => user.id === "m1")!;
  const withoutMembership = structuredClone(data);
  for (const committee of withoutMembership.committees) {
    committee.memberIds = committee.memberIds.filter((id) => id !== member.id);
  }
  withoutMembership.users.find((user) => user.id === member.id)!.committeeIds = [];
  assert.throws(() => applyCommand(withoutMembership, operation("a1", {
    type: "user.save",
    user: { ...member, role: "head", committeeIds: [] },
  })), /related history/);
});
