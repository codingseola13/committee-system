import test from "node:test";
import assert from "node:assert/strict";
import {
  OFFLINE_SESSION_TTL_MS,
  applyAccountDeactivation,
  applyCommand,
  applyLiveRefreshState,
  applyLogoutState,
  canCommittee,
  canEvent,
  canTask,
  committeeRole,
  attendanceRate,
  buildAttendanceReportData,
  ConflictError,
  emptyDataset,
  eventAttendancePhase,
  hasApprovedCollaboration,
  headsOf,
  isHeadOf,
  isMemberOf,
  openEvent,
  reconcileDeferredAttendance,
  resolveRestoredSessionId,
  sanitizePersistedState,
  scopeDataset,
} from "../src/app/core/domain.ts";
import { encodeEventQr, parseQrCode, QR_PAYLOAD_PREFIX } from "../src/app/core/qr-payload.ts";
import { createPgPoolAdapter, validatePgSchema } from "../backend/db.mjs";
import { createLoginRateLimiter } from "../backend/rate-limit.mjs";
import { createRealtimeHub, invalidationScopeFor } from "../backend/realtime.mjs";
import { LiveSyncController, SseParser } from "../src/app/core/realtime.ts";
import { PersistQueue, SessionReadGuard } from "../src/app/core/session-reads.ts";
import {
  acquireEventSyncLock,
  applySyncOperation,
  eventSyncKeyFor,
  loadForCommand,
  mariaEventLockName,
  releaseEventSyncLock,
} from "../backend/repository.mjs";
import { classifyScanError, ScannerStageError } from "../src/app/core/scan-errors.ts";
import { MAX_PROOF_BYTES, validateProofDataUrl } from "../src/app/core/proof.ts";
import { LatestRequestRunner } from "../src/app/core/latest-request.ts";
import { seedData, sampleProof } from "../src/app/core/seed.ts";
import { csvCell } from "../src/app/core/export.ts";
import type { AppState, Operation, Command } from "../src/app/core/models.ts";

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

test("scopeDataset enforces strict committee and user isolation and returns empty for null user", () => {
  const data = seedData();
  const none = scopeDataset(data, null);
  assert.deepEqual(none, emptyDataset());

  const head2 = data.users.find((u) => u.id === "h2")!;
  const scopedH2 = scopeDataset(data, head2);
  assert.deepEqual(scopedH2.committees.map((c) => c.id), ["c3"]);
  assert(scopedH2.tasks.every((t) => t.committeeId === "c3"));
  assert(scopedH2.events.every((e) => e.committeeId === "c3"));
  assert(!scopedH2.users.some((u) => u.id === "h1" || u.id === "m1" || u.id === "a1"));
  assert(scopedH2.users.some((u) => u.id === "h2"));
  assert(scopedH2.users.some((u) => u.id === "m10"));

  const member10 = data.users.find((u) => u.id === "m10")!;
  const scopedM10 = scopeDataset(data, member10);
  assert.deepEqual(scopedM10.committees.map((c) => c.id), ["c3"]);
  assert(scopedM10.tasks.every((t) => t.assignedTo === "m10"));
  assert(scopedM10.attendance.every((a) => a.userId === "m10"));
  assert(!scopedM10.users.some((u) => u.id === "m1" || u.id === "h1"));
});

test("classifyScanError separates offline decoder failures from camera permissions", () => {
  const chunkErr = new TypeError("Failed to fetch dynamically imported module: /chunk-jsQR.js");
  assert.match(classifyScanError(chunkErr, false), /not cached offline/i);
  assert.doesNotMatch(classifyScanError(chunkErr, false), /permission/i);
  assert.match(classifyScanError(chunkErr, true), /check your connection/i);

  const permErr = Object.assign(new Error("denied"), { name: "NotAllowedError" });
  assert.match(classifyScanError(permErr, true), /permission was denied/i);

  const missingCam = Object.assign(new Error("no device"), { name: "NotFoundError" });
  assert.match(classifyScanError(missingCam, true), /no usable camera/i);

  const busyCam = Object.assign(new Error("in use"), { name: "NotReadableError" });
  assert.match(classifyScanError(busyCam, true), /busy or blocked/i);

  const stageErr = new ScannerStageError("unsupported", "HTTPS required");
  assert.equal(classifyScanError(stageErr, true), "HTTPS required");
});

test("sanitizePersistedState upgrades legacy v1 caches, enforces logout/reload isolation, and keeps eligible offline caches", () => {
  const full = seedData();
  const legacy: AppState = {
    version: 1,
    server: structuredClone(full),
    caches: {
      h2: structuredClone(full),
      m10: structuredClone(full),
      a1: structuredClone(full),
    },
    queue: [],
    lastSync: { h2: "2026-12-08T00:00:00.000Z", m10: "2026-12-08T00:00:00.000Z" },
    logins: { h2: "2026-12-08T00:00:00.000Z", m10: "2026-12-08T00:00:00.000Z" },
    verifiers: { h2: "hash-h2", m10: "hash-m10" },
  };

  // Upgraded cache while h2 is active: strictly scoped to c3, admin cache dropped when not active.
  const upgradedActive = sanitizePersistedState(legacy, "h2");
  assert.deepEqual(upgradedActive.caches["h2"].committees.map((c) => c.id), ["c3"]);
  assert(!upgradedActive.caches["h2"].users.some((u) => u.id === "h1" || u.id === "a1"));
  assert.deepEqual(upgradedActive.server.committees.map((c) => c.id), ["c3"]);
  assert.equal(upgradedActive.caches["a1"], undefined);

  // Eligible offline member cache (m10) stays intact and strictly scoped for offline outage access.
  assert.deepEqual(upgradedActive.caches["m10"].committees.map((c) => c.id), ["c3"]);
  assert(upgradedActive.caches["m10"].tasks.every((t) => t.assignedTo === "m10"));
  assert(!upgradedActive.caches["m10"].users.some((u) => u.id === "m1" || u.id === "h1"));

  // Logout + reload clears logged-out user cache and state.server, while preserving other eligible offline caches.
  const loggedOut = applyLogoutState(upgradedActive, "h2");
  const reloaded = sanitizePersistedState(loggedOut, "");
  assert.equal(reloaded.caches["h2"], undefined);
  assert.deepEqual(reloaded.server, emptyDataset());
  assert.ok(reloaded.caches["m10"]);
});

test("applyAccountDeactivation clears cached records and offline verifiers while preserving pending queue operations", () => {
  const full = seedData();
  const h2 = full.users.find((u) => u.id === "h2")!;
  const m10 = full.users.find((u) => u.id === "m10")!;
  const pendingOp = operation("h2", {
    type: "task.create",
    task: {
      id: "t-pending",
      title: "Pending offline task",
      committeeId: "c3",
      assignedTo: "m10",
      assignedBy: "h2",
      dueDate: "2026-12-20T09:00:00.000Z",
      status: "Pending",
      review: "Not submitted",
      updatedAt: "2026-12-08T00:00:00.000Z",
      revision: 0,
    },
  });
  const state: AppState = {
    version: 1,
    server: scopeDataset(full, h2),
    caches: {
      h2: scopeDataset(full, h2),
      m10: scopeDataset(full, m10),
    },
    queue: [pendingOp],
    lastSync: { h2: "2026-12-08T00:00:00.000Z", m10: "2026-12-08T00:00:00.000Z" },
    logins: { h2: "2026-12-08T00:00:00.000Z", m10: "2026-12-08T00:00:00.000Z" },
    verifiers: { h2: "hash-h2", m10: "hash-m10" },
  };

  const disabled = applyAccountDeactivation(state, "h2");
  assert.equal(disabled.caches["h2"], undefined);
  assert.equal(disabled.logins["h2"], undefined);
  assert.equal(disabled.lastSync["h2"], undefined);
  assert.equal(disabled.verifiers?.["h2"], undefined);
  assert.deepEqual(disabled.server, emptyDataset());
  // Pending operations are preserved for recovery, and other eligible accounts retain offline caches.
  assert.equal(disabled.queue.length, 1);
  assert.equal(disabled.queue[0].id, pendingOp.id);
  assert.ok(disabled.caches["m10"]);
  assert.equal(disabled.verifiers?.["m10"], "hash-m10");
});

test("LatestRequestRunner updates reactive state for first render, failures, and slow responses arriving during debounce", async () => {
  const loadingHistory: boolean[] = [];
  let loading = false;
  let error = "";
  let data: string | null = null;

  const runner = new LatestRequestRunner<string>({
    setLoading: (v) => {
      loading = v;
      loadingHistory.push(v);
    },
    setError: (e) => {
      error = e;
    },
    setData: (d) => {
      data = d;
    },
  });

  // 1. First render success
  await runner.run(async () => "initial-page");
  assert.equal(data, "initial-page");
  assert.equal(error, "");
  assert.equal(loading, false);
  assert.deepEqual(loadingHistory, [true, false]);

  // 2. Failure state
  await runner.run(async () => {
    throw new Error("Offline failure");
  });
  assert.equal(error, "Offline failure");
  assert.equal(loading, false);

  // 3. Slow response arriving during debounce interval is discarded
  let resolveSlow!: (v: string) => void;
  const slowPromise = new Promise<string>((resolve) => {
    resolveSlow = resolve;
  });
  const firstRun = runner.run(() => slowPromise);
  assert.equal(loading, true);

  let latestDone!: () => void;
  const latestFinished = new Promise<void>((resolve) => {
    latestDone = resolve;
  });
  runner.schedule(async () => {
    try {
      return "fresh-search-result";
    } finally {
      queueMicrotask(latestDone);
    }
  }, 25);

  // Resolve slow request while debounce timer is still pending
  resolveSlow("stale-slow-result");
  await firstRun;
  assert.equal(data, "initial-page");
  assert.equal(loading, true);

  // Wait for debounced request to fire and complete
  await new Promise((r) => setTimeout(r, 60));
  await latestFinished;
  assert.equal(data, "fresh-search-result");
  assert.equal(error, "");
  assert.equal(loading, false);

  // 4. Filter change cancels pending debounced search
  let debouncedCalled = false;
  runner.schedule(async () => {
    debouncedCalled = true;
    return "should-not-run";
  }, 40);
  await runner.run(async () => "filtered-immediately");
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(debouncedCalled, false);
  assert.equal(data, "filtered-immediately");
  assert.equal(loading, false);
  runner.destroy();
});

test("resolveRestoredSessionId restores valid head/member offline sessions, blocks admin and expired sessions, and clears on logout/deactivation", () => {
  const full = seedData();
  const now = Date.parse("2026-12-08T10:00:00.000Z");
  const validExp = new Date(now + OFFLINE_SESSION_TTL_MS).toISOString();
  const expiredExp = new Date(now - 1000).toISOString();
  const h1 = full.users.find((u) => u.id === "h1")!;
  const m1 = full.users.find((u) => u.id === "m1")!;
  const a1 = full.users.find((u) => u.id === "a1")!;

  const baseState = (userId: string, expiresAt: string): AppState => ({
    version: 1,
    server: emptyDataset(),
    caches: {
      h1: scopeDataset(full, h1),
      m1: scopeDataset(full, m1),
      a1: scopeDataset(full, a1),
    },
    queue: [],
    lastSync: { [userId]: new Date(now).toISOString() },
    logins: { [userId]: new Date(now).toISOString() },
    verifiers: { [userId]: "hash" },
    offlineSession: { userId, expiresAt },
  });

  // Enrolled head & member restore cleanly after browser close (empty tabSessionId).
  assert.equal(resolveRestoredSessionId(baseState("h1", validExp), "", now), "h1");
  assert.equal(resolveRestoredSessionId(baseState("m1", validExp), "", now), "m1");

  // Admin NEVER restores offline even if an offlineSession object were injected.
  const adminState = baseState("a1", validExp);
  assert.equal(resolveRestoredSessionId(adminState, "", now), "");
  assert.equal(sanitizePersistedState(adminState, "", now).offlineSession, undefined);

  // Expired offlineSession is rejected and pruned by sanitizePersistedState.
  const expiredState = baseState("m1", expiredExp);
  assert.equal(resolveRestoredSessionId(expiredState, "", now), "");
  assert.equal(sanitizePersistedState(expiredState, "", now).offlineSession, undefined);

  // Logout clears offlineSession so browser reopen does not auto-restore.
  const loggedOut = applyLogoutState(baseState("h1", validExp), "h1");
  assert.equal(loggedOut.offlineSession, undefined);
  assert.equal(resolveRestoredSessionId(loggedOut, "", now), "");

  // Confirmed deactivation clears offlineSession, caches, and verifiers while preserving queue.
  const withPending: AppState = {
    ...baseState("m1", validExp),
    queue: [operation("m1", { type: "task.start", id: "t2", revision: 0 })],
  };
  const deactivated = applyAccountDeactivation(withPending, "m1");
  assert.equal(deactivated.offlineSession, undefined);
  assert.equal(deactivated.caches["m1"], undefined);
  assert.equal(deactivated.verifiers?.["m1"], undefined);
  assert.equal(deactivated.queue.length, 1);
  assert.equal(resolveRestoredSessionId(deactivated, "", now), "");
});

test("encodeEventQr and parseQrCode round-trip structured payloads, keep legacy tokens, and reject malformed input", () => {
  const data = seedData();
  const ev = data.events[0];
  const encoded = encodeEventQr(ev);
  assert.ok(encoded.startsWith(QR_PAYLOAD_PREFIX));

  const parsed = parseQrCode(encoded);
  assert.equal(parsed.kind, "payload");
  if (parsed.kind === "payload") {
    assert.equal(parsed.payload.v, 1);
    assert.equal(parsed.payload.eventId, ev.id);
    assert.equal(parsed.payload.committeeId, ev.committeeId);
    assert.equal(parsed.payload.qrToken, ev.qrToken);
    assert.equal(parsed.payload.title, ev.title);
    assert.equal(parsed.payload.start, ev.start);
    assert.equal(parsed.payload.end, ev.end);
  }

  // Legacy plain qrToken string remains backward-compatible.
  const legacy = parseQrCode("committee-demo-e1");
  assert.deepEqual(legacy, { kind: "token", token: "committee-demo-e1" });

  // Empty, corrupted, and invalid-window payloads are rejected.
  assert.equal(parseQrCode("   ").kind, "invalid");
  assert.equal(parseQrCode(QR_PAYLOAD_PREFIX + "!!!not-base64!!!").kind, "invalid");
  const badWindow = encodeEventQr({
    ...ev,
    start: "2026-12-09T10:00:00.000Z",
    end: "2026-12-09T09:00:00.000Z",
  });
  assert.equal(parseQrCode(badWindow).kind, "invalid");
});

test("offline event.create allows delayed sync relative to op.time while still blocking past dates at creation", () => {
  const data = seedData();
  const createdAt = Date.now() - 10 * 60_000; // Created 10 minutes ago offline
  const startIso = new Date(createdAt + 2 * 60_000).toISOString(); // Started 8 minutes ago (future when created)
  const endIso = new Date(createdAt + 120 * 60_000).toISOString();
  const offlineOp: Operation = {
    id: "op-offline-event-1",
    actorId: "h1",
    time: new Date(createdAt).toISOString(),
    state: "pending",
    command: {
      type: "event.create",
      event: {
        id: "ev-offline-1",
        title: "Offline Orientation",
        committeeId: "c1",
        date: startIso,
        start: startIso,
        end: endIso,
        qrToken: "qr-offline-1",
        createdBy: "h1",
      },
    },
  };

  const applied = applyCommand(data, offlineOp, true);
  assert.ok(applied.events.some((e) => e.id === "ev-offline-1"));

  // Past relative to op.time is rejected.
  const backdatedOp: Operation = {
    ...offlineOp,
    id: "op-offline-event-past",
    command: {
      type: "event.create",
      event: {
        ...offlineOp.command.event,
        id: "ev-offline-past",
        qrToken: "qr-offline-past",
        start: new Date(createdAt - 60_000).toISOString(),
        date: new Date(createdAt - 60_000).toISOString(),
      },
    },
  };
  assert.throws(() => applyCommand(data, backdatedOp, true), /end time later than the start/i);

  // Far-past op.time spoofing beyond OFFLINE_SESSION_TTL_MS is clamped and rejected.
  const spoofedOp: Operation = {
    ...offlineOp,
    id: "op-offline-event-spoof",
    time: "2020-01-01T00:00:00.000Z",
    command: {
      type: "event.create",
      event: {
        ...offlineOp.command.event,
        id: "ev-offline-spoof",
        qrToken: "qr-offline-spoof",
        start: "2020-01-02T00:00:00.000Z",
        date: "2020-01-02T00:00:00.000Z",
        end: "2020-01-02T02:00:00.000Z",
      },
    },
  };
  assert.throws(() => applyCommand(data, spoofedOp, true), /end time later than the start/i);
});

test("client provisional offline attendance stores strictly in pendingAttendance and enforces committee, window, and uniqueness", () => {
  const full = seedData();
  const m1 = full.users.find((u) => u.id === "m1")!;
  const m1Data = scopeDataset(full, m1);
  const now = Date.now();
  const start = new Date(now - 5 * 60_000).toISOString();
  const end = new Date(now + 60 * 60_000).toISOString();

  const makeScan = (overrides?: Partial<{
    id: string;
    eventId: string;
    committeeId: string;
    timeIn: string;
    token: string;
  }>): Operation =>
    operation("m1", {
      type: "attendance.create",
      record: {
        id: overrides?.id || "att-prov-1",
        eventId: overrides?.eventId || "ev-offline-new",
        userId: "m1",
        timeIn: overrides?.timeIn || new Date(now).toISOString(),
        method: "QR",
        enteredBy: "m1",
        validation: "accepted",
      },
      token: overrides?.token || "qr-offline-new",
      offlineEvent: {
        committeeId: overrides?.committeeId || "c1",
        title: "Offline Assembly",
        start,
        end,
      },
    });

  // Valid provisional offline scan writes ONLY to pendingAttendance, never confirmed attendance.
  const after = applyCommand(m1Data, makeScan(), false);
  assert.equal(after.attendance.length, m1Data.attendance.length);
  assert.equal(after.pendingAttendance?.length, 1);
  assert.equal(after.pendingAttendance?.[0].eventTitle, "Offline Assembly");

  // Duplicate provisional scan for same (eventId, userId) is rejected.
  assert.throws(() => applyCommand(after, makeScan({ id: "att-prov-dup" }), false), /already recorded/i);

  // Cross-committee QR is rejected.
  assert.throws(() => applyCommand(m1Data, makeScan({ committeeId: "c3" }), false), /another committee/i);

  // Outside QR window is rejected.
  assert.throws(
    () => applyCommand(m1Data, makeScan({ timeIn: new Date(now + 120 * 60_000).toISOString() }), false),
    /event time window/i,
  );
});

test("reconcileDeferredAttendance validates untrusted scans against synced event and scopes pendingAttendance", () => {
  const data = seedData();
  const now = Date.now();
  const syncedEvent = {
    id: "ev-reconcile-1",
    title: "Synced Offline Forum",
    committeeId: "c1",
    date: new Date(now - 30 * 60_000).toISOString(),
    start: new Date(now - 30 * 60_000).toISOString(),
    end: new Date(now + 30 * 60_000).toISOString(),
    qrToken: "qr-real-token",
    createdBy: "h1",
    revision: 0,
  };

  // c1 members in seedData: m1, m2, m3; m10 belongs to c3.
  const deferredRows = [
    // 1. Valid in-window member scan -> confirmed
    {
      id: "pa-valid",
      operationId: "op-pa-valid",
      eventId: syncedEvent.id,
      committeeId: "c1",
      userId: "m1",
      qrToken: "qr-real-token",
      timeIn: new Date(now).toISOString(),
      enteredBy: "m1",
      eventTitle: syncedEvent.title,
    },
    // 2. Duplicate scan for m1 -> skipped cleanly, still resolved/removed from pending table
    {
      id: "pa-dup",
      operationId: "op-pa-dup",
      eventId: syncedEvent.id,
      committeeId: "c1",
      userId: "m1",
      qrToken: "qr-real-token",
      timeIn: new Date(now + 1000).toISOString(),
      enteredBy: "m1",
      eventTitle: syncedEvent.title,
    },
    // 3. Valid member & token, but outside window -> inserted as 'review' + flagged
    {
      id: "pa-late",
      operationId: "op-pa-late",
      eventId: syncedEvent.id,
      committeeId: "c1",
      userId: "m2",
      qrToken: "qr-real-token",
      timeIn: new Date(now + 90 * 60_000).toISOString(),
      enteredBy: "m2",
      eventTitle: syncedEvent.title,
    },
    // 4. Tampered qrToken -> rejected + flagged, never inserted into attendance
    {
      id: "pa-tampered",
      operationId: "op-pa-tampered",
      eventId: syncedEvent.id,
      committeeId: "c1",
      userId: "m3",
      qrToken: "qr-forged-token",
      timeIn: new Date(now).toISOString(),
      enteredBy: "m3",
      eventTitle: syncedEvent.title,
    },
    // 5. Non-member (m10 from c3) -> rejected + flagged, never inserted into attendance
    {
      id: "pa-wrong-committee",
      operationId: "op-pa-wrong-committee",
      eventId: syncedEvent.id,
      committeeId: "c1",
      userId: "m10",
      qrToken: "qr-real-token",
      timeIn: new Date(now).toISOString(),
      enteredBy: "m10",
      eventTitle: syncedEvent.title,
    },
  ];

  const result = reconcileDeferredAttendance(data, syncedEvent, deferredRows, new Date(now).toISOString());
  assert.equal(result.resolvedIds.length, 5);
  assert.equal(result.attendanceToInsert.length, 2);
  assert.equal(result.attendanceToInsert[0].id, "pa-valid");
  assert.equal(result.attendanceToInsert[0].validation, "accepted");
  assert.equal(result.attendanceToInsert[1].id, "pa-late");
  assert.equal(result.attendanceToInsert[1].validation, "review");
  assert.equal(result.auditToInsert.length, 2);
  // 3 flags: pa-late (out of window), pa-tampered (bad qrToken), pa-wrong-committee (non-member)
  assert.equal(result.flagsToInsert.length, 3);
  assert.ok(result.flagsToInsert.every((f) => f.actorId === "h1"));

  // scopeDataset isolates pendingAttendance per member and per head committee
  const withPending = {
    ...data,
    pendingAttendance: [
      deferredRows[0],
      { ...deferredRows[0], id: "pa-c3", eventId: "ev-c3", committeeId: "c3", userId: "m10", enteredBy: "m10" },
    ],
  };
  const m1Scoped = scopeDataset(withPending, data.users.find((u) => u.id === "m1")!);
  assert.deepEqual(m1Scoped.pendingAttendance?.map((p) => p.id), ["pa-valid"]);
  const h2Scoped = scopeDataset(withPending, data.users.find((u) => u.id === "h2")!);
  assert.deepEqual(h2Scoped.pendingAttendance?.map((p) => p.id), ["pa-c3"]);
});

test("FB-02: task.create and task.update reject past due dates while preserving valid delayed offline sync", () => {
  const data = seedData();
  const now = Date.now();
  const pastDue = new Date(now - 60_000).toISOString();
  const futureDue = new Date(now + 3600_000).toISOString();

  // Past due date on task.create is rejected.
  assert.throws(
    () =>
      applyCommand(
        data,
        operation("h1", {
          type: "task.create",
          task: {
            id: "t-past-1",
            title: "Past task",
            committeeId: "c1",
            assignedTo: "m1",
            assignedBy: "h1",
            dueDate: pastDue,
            status: "Pending",
            review: "Not submitted",
            updatedAt: new Date(now).toISOString(),
            revision: 0,
          },
        }),
        true,
      ),
    /Due date must be in the future/,
  );

  // Past due date on task.update is rejected.
  assert.throws(
    () =>
      applyCommand(
        data,
        operation("h1", {
          type: "task.update",
          id: "t2",
          revision: 0,
          title: "Updated title",
          assignedTo: "m1",
          dueDate: pastDue,
        }),
        true,
      ),
    /Due date must be in the future/,
  );

  // Future due date on task.create succeeds.
  const created = applyCommand(
    data,
    operation("h1", {
      type: "task.create",
      task: {
        id: "t-future-1",
        title: "Future task",
        committeeId: "c1",
        assignedTo: "m1",
        assignedBy: "h1",
        dueDate: futureDue,
        status: "Pending",
        review: "Not submitted",
        updatedAt: new Date(now).toISOString(),
        revision: 0,
      },
    }),
    true,
  );
  assert.ok(created.tasks.some((t) => t.id === "t-future-1"));

  // Valid delayed offline sync: task created 10m ago with dueDate 5m ago (future when created) succeeds!
  const createdAt = now - 10 * 60_000;
  const offlineDue = new Date(createdAt + 5 * 60_000).toISOString();
  const delayedOp: Operation = {
    id: "op-delayed-task",
    actorId: "h1",
    time: new Date(createdAt).toISOString(),
    state: "pending",
    command: {
      type: "task.create",
      task: {
        id: "t-offline-delayed",
        title: "Offline queued task",
        committeeId: "c1",
        assignedTo: "m1",
        assignedBy: "h1",
        dueDate: offlineDue,
        status: "Pending",
        review: "Not submitted",
        updatedAt: new Date(createdAt).toISOString(),
        revision: 0,
      },
    },
  };
  const synced = applyCommand(data, delayedOp, true);
  assert.ok(synced.tasks.some((t) => t.id === "t-offline-delayed"));

  // Far-past spoofed op.time beyond OFFLINE_SESSION_TTL_MS is clamped and rejected.
  const spoofedOp: Operation = {
    ...delayedOp,
    id: "op-spoofed-task",
    time: "2020-01-01T00:00:00.000Z",
    command: {
      ...delayedOp.command,
      task: {
        ...delayedOp.command.task,
        id: "t-spoofed",
        dueDate: "2020-01-02T00:00:00.000Z",
      },
    },
  };
  assert.throws(() => applyCommand(data, spoofedOp, true), /Due date must be in the future/);
});

test("AUD-16: head can edit an overdue unsubmitted task while keeping its original due instant, while newly selected past deadlines, unauthorized edits, and stale revisions fail", () => {
  const data = seedData();
  const now = Date.now();
  // Create an overdue unsubmitted Pending task (t2) with deterministic non-zero seconds/ms and an overdue Ongoing task (t1).
  const overdueBaseMin = Math.floor((now - 2 * 86_400_000) / 60_000) * 60_000;
  const overdueExact = new Date(overdueBaseMin + 37_500).toISOString();
  const overdueOffsetSameInstant = overdueExact.replace("Z", "+00:00");
  const overdueTruncatedSeconds = new Date(overdueBaseMin).toISOString();
  const differentPastEarlier = new Date(now - 3 * 86_400_000).toISOString();
  const differentPastLater = new Date(now - 60_000).toISOString();
  const newFutureDue = new Date(now + 86_400_000).toISOString();

  data.tasks.find((t) => t.id === "t2")!.dueDate = overdueExact;
  data.tasks.find((t) => t.id === "t1")!.dueDate = overdueExact;

  // 1. Title-only edit on an overdue Pending task keeping exact original dueDate succeeds and preserves dueDate.
  const editedTitle = applyCommand(
    data,
    operation("h1", {
      type: "task.update",
      id: "t2",
      revision: 0,
      title: "Corrected overdue announcement title",
      assignedTo: "m1",
      dueDate: overdueExact,
    }),
    true,
  );
  const t2After = editedTitle.tasks.find((t) => t.id === "t2")!;
  assert.equal(t2After.title, "Corrected overdue announcement title");
  assert.equal(t2After.dueDate, overdueExact);
  assert.equal(t2After.revision, 1);

  // 2. Equivalent ISO instant format (+00:00 vs Z) is treated as unchanged and preserves original dueDate string;
  //    reassignment on a Pending overdue task also succeeds.
  const editedReassign = applyCommand(
    editedTitle,
    operation("h1", {
      type: "task.update",
      id: "t2",
      revision: 1,
      title: "Reassigned overdue announcement",
      assignedTo: "m7",
      dueDate: overdueOffsetSameInstant,
    }),
    true,
  );
  const t2Reassigned = editedReassign.tasks.find((t) => t.id === "t2")!;
  assert.equal(t2Reassigned.assignedTo, "m7");
  assert.equal(t2Reassigned.dueDate, overdueExact);
  assert.equal(t2Reassigned.revision, 2);

  // 3. Title-only edit on an overdue Ongoing unsubmitted task keeping original due instant succeeds,
  //    while reassignment on Ongoing remains blocked.
  const editedOngoing = applyCommand(
    data,
    operation("h1", {
      type: "task.update",
      id: "t1",
      revision: 0,
      title: "Clarified ongoing overdue checklist",
      assignedTo: "m1",
      dueDate: overdueExact,
    }),
    true,
  );
  assert.equal(editedOngoing.tasks.find((t) => t.id === "t1")!.title, "Clarified ongoing overdue checklist");
  assert.equal(editedOngoing.tasks.find((t) => t.id === "t1")!.dueDate, overdueExact);
  assert.throws(
    () =>
      applyCommand(
        data,
        operation("h1", {
          type: "task.update",
          id: "t1",
          revision: 0,
          title: "Illegal reassign",
          assignedTo: "m2",
          dueDate: overdueExact,
        }),
        true,
      ),
    /Reassignment/,
  );

  // 4. Changing an overdue task to ANY different past instant (earlier, later, or truncated seconds) is rejected.
  for (const badPast of [differentPastEarlier, differentPastLater, overdueTruncatedSeconds]) {
    assert.throws(
      () =>
        applyCommand(
          data,
          operation("h1", {
            type: "task.update",
            id: "t2",
            revision: 0,
            title: "Bad past deadline change",
            assignedTo: "m1",
            dueDate: badPast,
          }),
          true,
        ),
      /Due date must be in the future/,
    );
  }

  // 5. Updating an overdue task to a new future deadline succeeds.
  const extended = applyCommand(
    data,
    operation("h1", {
      type: "task.update",
      id: "t2",
      revision: 0,
      title: "Extended deadline",
      assignedTo: "m1",
      dueDate: newFutureDue,
    }),
    true,
  );
  assert.equal(extended.tasks.find((t) => t.id === "t2")!.dueDate, newFutureDue);

  // 6. Authorization, proof/history lock, and optimistic revision checks still apply on overdue edits.
  assert.throws(
    () =>
      applyCommand(
        data,
        operation("h2", {
          type: "task.update",
          id: "t2",
          revision: 0,
          title: "Wrong committee head",
          assignedTo: "m1",
          dueDate: overdueExact,
        }),
        true,
      ),
    /do not have access/i,
  );
  assert.throws(
    () =>
      applyCommand(
        data,
        operation("m1", {
          type: "task.update",
          id: "t2",
          revision: 0,
          title: "Member edit",
          assignedTo: "m1",
          dueDate: overdueExact,
        }),
        true,
      ),
    /do not have access/i,
  );
  assert.throws(
    () =>
      applyCommand(
        data,
        operation("a1", {
          type: "task.update",
          id: "t2",
          revision: 0,
          title: "Admin edit",
          assignedTo: "m1",
          dueDate: overdueExact,
        }),
        true,
      ),
    /do not have access/i,
  );
  assert.throws(
    () =>
      applyCommand(
        editedTitle,
        operation("h1", {
          type: "task.update",
          id: "t2",
          revision: 0,
          title: "Stale revision overdue edit",
          assignedTo: "m1",
          dueDate: overdueExact,
        }),
        true,
      ),
    ConflictError,
  );
  // t3 is overdue and Returned (review !== "Not submitted") -> must remain locked.
  const t3 = data.tasks.find((t) => t.id === "t3")!;
  assert.throws(
    () =>
      applyCommand(
        data,
        operation("h1", {
          type: "task.update",
          id: "t3",
          revision: t3.revision,
          title: "Edit returned overdue task",
          assignedTo: t3.assignedTo,
          dueDate: t3.dueDate,
        }),
        true,
      ),
    /history is retained/,
  );

  // 7. Delayed offline sync for task.update (dueDate future relative to op.time, within TTL) still succeeds,
  //    while far-past spoofed op.time on a changed past dueDate fails.
  const editedAt = now - 10 * 60_000;
  const delayedFutureDue = new Date(editedAt + 5 * 60_000).toISOString();
  const delayedUpdate: Operation = {
    id: "op-delayed-task-update",
    actorId: "h1",
    time: new Date(editedAt).toISOString(),
    state: "pending",
    command: {
      type: "task.update",
      id: "t2",
      revision: 0,
      title: "Delayed offline reschedule",
      assignedTo: "m1",
      dueDate: delayedFutureDue,
    },
  };
  const afterDelayed = applyCommand(data, delayedUpdate, true);
  assert.equal(afterDelayed.tasks.find((t) => t.id === "t2")!.dueDate, delayedFutureDue);

  const spoofedUpdate: Operation = {
    ...delayedUpdate,
    id: "op-spoofed-task-update",
    time: "2020-01-01T00:00:00.000Z",
    command: {
      ...delayedUpdate.command,
      dueDate: "2020-01-02T00:00:00.000Z",
    },
  };
  assert.throws(() => applyCommand(data, spoofedUpdate, true), /Due date must be in the future/);
});

test("AUD-08: createPgPoolAdapter awaits search_path/UTC before first query, avoids duplicate init, and releases broken clients", async () => {
  assert.equal(validatePgSchema("dw"), "dw");
  assert.equal(validatePgSchema("dw,public"), "dw, public");
  assert.equal(validatePgSchema(""), "public");
  assert.throws(() => validatePgSchema("dw,,public"), /Invalid PostgreSQL schema/);
  assert.throws(() => validatePgSchema("public; DROP TABLE users"), /Invalid PostgreSQL schema/);

  const log: string[] = [];
  let releasedWithErr: unknown = undefined;
  let errorListenerRegistered = false;
  const warmClient = {
    async query(sql: string | { text: string }) {
      const text = typeof sql === "string" ? sql : sql.text;
      log.push(text);
      await new Promise((r) => setTimeout(r, 5));
      return { command: "SELECT", rows: [{ ok: 1 }], fields: [] };
    },
    release(err?: unknown) {
      releasedWithErr = err;
    },
  };
  const mockPool = {
    on(event: string) {
      if (event === "error") errorListenerRegistered = true;
    },
    async connect() {
      return warmClient;
    },
    async end() {},
  };

  const adapter = createPgPoolAdapter(mockPool as any, "dw");
  assert.equal(errorListenerRegistered, true, "Idle pool error listener must be registered");

  // First query awaits SET search_path and SET TIME ZONE 'UTC' strictly before caller SQL.
  await adapter.query("SELECT 1");
  assert.deepEqual(log, ["SET search_path = dw", "SET TIME ZONE 'UTC'", "SELECT 1"]);

  // Second query on same warm client skips redundant session init.
  await adapter.query("SELECT 2");
  assert.deepEqual(log, ["SET search_path = dw", "SET TIME ZONE 'UTC'", "SELECT 1", "SELECT 2"]);
  assert.equal(releasedWithErr, undefined);

  // Failing session init releases client with error so pool discards broken connection.
  let brokenReleaseArg: unknown = null;
  const brokenPool = {
    on() {},
    async connect() {
      return {
        async query() {
          throw new Error("connection reset");
        },
        release(err?: unknown) {
          brokenReleaseArg = err;
        },
      };
    },
    async end() {},
  };
  const brokenAdapter = createPgPoolAdapter(brokenPool as any, "public");
  await assert.rejects(() => brokenAdapter.query("SELECT 1"), /connection reset/);
  assert.ok(brokenReleaseArg instanceof Error);
});

test("AUD-09: createLoginRateLimiter blocks repeated failures, resets on success, and expires after window", () => {
  const limiter = createLoginRateLimiter({
    windowMs: 60_000,
    maxAccountFailures: 3,
    maxIpFailures: 5,
  });
  const t0 = 1_000_000;

  // 3 failures on same (ip, account) trigger 429; another account on same IP still allowed until IP cap.
  assert.equal(limiter.check("10.0.0.1", "FAC-001", t0).allowed, true);
  limiter.recordFailure("10.0.0.1", "FAC-001", t0);
  limiter.recordFailure("10.0.0.1", "FAC-001", t0 + 100);
  limiter.recordFailure("10.0.0.1", "FAC-001", t0 + 200);
  const blockedAcct = limiter.check("10.0.0.1", "fac-001", t0 + 300);
  assert.equal(blockedAcct.allowed, false);
  assert.ok(blockedAcct.retryAfterSec >= 59);
  assert.equal(limiter.check("10.0.0.1", "2026-001", t0 + 300).allowed, true);

  // 2 more failures on another account hit IP cap (5 total) and block the IP.
  limiter.recordFailure("10.0.0.1", "2026-001", t0 + 400);
  limiter.recordFailure("10.0.0.1", "2026-002", t0 + 500);
  assert.equal(limiter.check("10.0.0.1", "2026-003", t0 + 600).allowed, false);

  // Different IP is unaffected.
  assert.equal(limiter.check("10.0.0.2", "FAC-001", t0 + 600).allowed, true);

  // Success resets account counter on that IP.
  limiter.recordFailure("10.0.0.2", "FAC-001", t0 + 700);
  limiter.recordFailure("10.0.0.2", "FAC-001", t0 + 800);
  limiter.recordSuccess("10.0.0.2", "FAC-001");
  limiter.recordFailure("10.0.0.2", "FAC-001", t0 + 900);
  limiter.recordFailure("10.0.0.2", "FAC-001", t0 + 1000);
  assert.equal(limiter.check("10.0.0.2", "FAC-001", t0 + 1100).allowed, true);

  // Window expiry clears lockouts cleanly.
  assert.equal(limiter.check("10.0.0.1", "FAC-001", t0 + 61_000).allowed, true);
  assert.equal(limiter.check("10.0.0.1", "2026-003", t0 + 61_000).allowed, true);
});

test("AUD-15: event sync lock serializes PostgreSQL inside tx and MariaDB before BEGIN with guaranteed RELEASE_LOCK", async () => {
  const evId = "event-overlap-12345";
  assert.equal(eventSyncKeyFor({ type: "event.create", event: { id: evId } }), evId);
  assert.equal(eventSyncKeyFor({ type: "attendance.create", record: { eventId: evId } }), evId);
  assert.equal(eventSyncKeyFor({ type: "task.start", id: "t1", revision: 0 }), "");

  const mName = mariaEventLockName(evId);
  assert.ok(mName.startsWith("ct_ev_") && mName.length <= 64);

  // PostgreSQL: BEGIN -> set_config -> pg_advisory_xact_lock -> processed_operations check
  const pgLog: string[] = [];
  const pgConn = {
    async beginTransaction() { pgLog.push("BEGIN"); },
    async commit() { pgLog.push("COMMIT"); },
    async rollback() { pgLog.push("ROLLBACK"); },
    async query(sql: string) {
      if (sql.includes("set_config")) { pgLog.push("SET_USER"); return [[], []]; }
      if (sql.includes("pg_advisory_xact_lock")) { pgLog.push("PG_LOCK"); return [[], []]; }
      if (sql.includes("processed_operations")) { pgLog.push("CHECK_DONE"); return [[{ "1": 1 }], []]; }
      return [[], []];
    },
  };
  const pgRes = await applySyncOperation(
    pgConn as any,
    { id: "op-dup-pg", actorId: "m1", time: new Date().toISOString(), state: "pending", command: { type: "attendance.create", record: { id: "a1", eventId: evId, userId: "m1", timeIn: new Date().toISOString(), method: "QR", enteredBy: "m1", validation: "accepted" } } },
    { isPg: true, schoolYear: "2026-2027", defaultPasswordHash: "h" },
  );
  assert.equal(pgRes.state, "applied");
  assert.equal(pgRes.duplicate, true);
  assert.deepEqual(pgLog, ["BEGIN", "SET_USER", "PG_LOCK", "CHECK_DONE", "ROLLBACK"]);

  // MariaDB: GET_LOCK BEFORE BEGIN, and RELEASE_LOCK in finally AFTER ROLLBACK/COMMIT
  const myLog: string[] = [];
  const myConn = {
    async beginTransaction() { myLog.push("BEGIN"); },
    async commit() { myLog.push("COMMIT"); },
    async rollback() { myLog.push("ROLLBACK"); },
    async query(sql: string) {
      if (sql.includes("GET_LOCK")) { myLog.push("GET_LOCK"); return [[{ ok: 1 }], []]; }
      if (sql.includes("RELEASE_LOCK")) { myLog.push("RELEASE_LOCK"); return [[], []]; }
      if (sql.includes("processed_operations")) { myLog.push("CHECK_DONE"); return [[{ "1": 1 }], []]; }
      return [[], []];
    },
  };
  const myRes = await applySyncOperation(
    myConn as any,
    { id: "op-dup-my", actorId: "m1", time: new Date().toISOString(), state: "pending", command: { type: "attendance.create", record: { id: "a1", eventId: evId, userId: "m1", timeIn: new Date().toISOString(), method: "QR", enteredBy: "m1", validation: "accepted" } } },
    { isPg: false, schoolYear: "2026-2027", defaultPasswordHash: "h" },
  );
  assert.equal(myRes.state, "applied");
  assert.equal(myRes.duplicate, true);
  assert.deepEqual(myLog, ["GET_LOCK", "BEGIN", "CHECK_DONE", "ROLLBACK", "RELEASE_LOCK"]);

  // MariaDB lock wait timeout yields retryable ER_LOCK_WAIT_TIMEOUT
  const timeoutConn = {
    async query(sql: string) {
      if (sql.includes("GET_LOCK")) return [[{ ok: 0 }], []];
      return [[], []];
    },
  };
  await assert.rejects(
    () => acquireEventSyncLock(timeoutConn as any, evId, false),
    (e: any) => e?.code === "ER_LOCK_WAIT_TIMEOUT",
  );
  await releaseEventSyncLock(timeoutConn as any, null);
});

test("AUD-10: validateProofDataUrl enforces JPEG/PNG/WebP MIME and 1 MB decoded size limit", () => {
  const smallPayload = Buffer.alloc(1024, 0xab).toString("base64");
  for (const mime of ["image/jpeg", "image/png", "image/webp"]) {
    const res = validateProofDataUrl(`data:${mime};base64,${smallPayload}`);
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.mime, mime);
      assert.equal(res.bytes, 1024);
    }
  }

  // Exact 1 MB boundary is accepted.
  const exactMax = `data:image/jpeg;base64,${Buffer.alloc(MAX_PROOF_BYTES, 1).toString("base64")}`;
  const exactRes = validateProofDataUrl(exactMax);
  assert.equal(exactRes.ok, true);
  if (exactRes.ok) assert.equal(exactRes.bytes, MAX_PROOF_BYTES);

  // 1 byte over 1 MB is rejected.
  const overMax = `data:image/jpeg;base64,${Buffer.alloc(MAX_PROOF_BYTES + 1, 1).toString("base64")}`;
  const overRes = validateProofDataUrl(overMax);
  assert.equal(overRes.ok, false);
  if (!overRes.ok) assert.match(overRes.error, /1 MB/);

  // Non-whitelisted MIME types (SVG, GIF, PDF, plain text) and empty payloads are rejected.
  assert.equal(validateProofDataUrl("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=").ok, false);
  assert.equal(validateProofDataUrl("data:image/gif;base64,R0lGODlhAQABAAAAACw=").ok, false);
  assert.equal(validateProofDataUrl("data:application/pdf;base64,JVBERi0=").ok, false);
  assert.equal(validateProofDataUrl("data:image/jpeg;base64,").ok, false);
  assert.equal(validateProofDataUrl("").ok, false);
});

test("DEC-03 / FB-01: realtime hub isolates committee pings, emits opaque frames without payloads, caps connections, and revokes disabled users", () => {
  const hub = createRealtimeHub({ maxTotalClients: 10, maxPerUser: 2, heartbeatMs: 0 });
  const makeRes = () => {
    const chunks: string[] = [];
    const headers: Record<string, string> = {};
    return {
      chunks,
      headers,
      writableEnded: false,
      destroyed: false,
      setHeader(k: string, v: string) { headers[k.toLowerCase()] = v; },
      write(s: string) { chunks.push(s); return true; },
      end() { this.writableEnded = true; },
    };
  };

  const c1Member = makeRes();
  const c2Head = makeRes();
  const adminRes = makeRes();
  const unsub1 = hub.subscribe({ res: c1Member, userId: "m1", role: "member", committeeIds: ["c1"] });
  const unsub2 = hub.subscribe({ res: c2Head, userId: "h2", role: "head", committeeIds: ["c3"] });
  const unsubA = hub.subscribe({ res: adminRes, userId: "a1", role: "admin", committeeIds: [] });

  assert.equal(c1Member.headers["content-type"], "text/event-stream; charset=utf-8");
  assert.match(c1Member.chunks[0], /^event: ready\n/);

  // Publish an invalidation scoped to c1: m1 and admin receive an opaque ping; unrelated c3 head receives nothing.
  const delivered = hub.publish({ committeeIds: ["c1"], userIds: ["h1"] });
  assert.equal(delivered, 2);
  assert.equal(c1Member.chunks.length, 2);
  assert.equal(adminRes.chunks.length, 2);
  assert.equal(c2Head.chunks.length, 1); // only ready frame
  assert.match(c1Member.chunks[1], /^event: invalidate\ndata: \{"seq":1,"at":/);
  assert.doesNotMatch(c1Member.chunks[1], /c1|h1|title|task/i);

  // Per-user cap (maxPerUser = 2) closes oldest connection when 3rd subscribes.
  const m1b = makeRes();
  const m1c = makeRes();
  hub.subscribe({ res: m1b, userId: "m1", role: "member", committeeIds: ["c1"] });
  hub.subscribe({ res: m1c, userId: "m1", role: "member", committeeIds: ["c1"] });
  assert.equal(c1Member.writableEnded, true);
  assert.equal(m1b.writableEnded, false);
  assert.equal(m1c.writableEnded, false);

  // Revoking m1 emits revoked event and ends remaining streams for m1.
  hub.revokeUser("m1", "disabled");
  assert.equal(m1b.writableEnded, true);
  assert.equal(m1c.writableEnded, true);
  assert.match(m1b.chunks.at(-1) || "", /^event: revoked\n/);

  // invalidationScopeFor maps deactivation and membership changes cleanly.
  const deactScope = invalidationScopeFor({
    id: "op-deact",
    actorId: "a1",
    time: new Date().toISOString(),
    state: "pending",
    command: { type: "user.save", user: { id: "m2", studentId: "2026-002", name: "Test", role: "member", active: false, committeeIds: [] } },
  });
  assert.equal(deactScope.revokedUserId, "m2");
  assert.equal(deactScope.broadcastAll, true);

  unsub1();
  unsub2();
  unsubA();
  hub.closeAll();
});

test("DEC-03 / FB-01: LiveSyncController sends Authorization header only (no URL token), debounces invalidations, falls back to polling on failure, and stops on 403", async () => {
  const parser = new SseParser();
  const frames = parser.feed(": ping\n\nevent: ready\ndata: {\"connected\":true}\n\nevent: invalidate\ndata: {\"seq\":1}\n\n");
  assert.equal(frames.length, 2);
  assert.equal(frames[1].event, "invalidate");

  const calls: { url: string; auth: string }[] = [];
  let invalidations = 0;
  let polls = 0;
  const authErrors: number[] = [];

  // 1. Successful stream emits invalidate and never places token in URL.
  const encoder = new TextEncoder();
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const headers = init?.headers as Record<string, string>;
    calls.push({ url, auth: headers?.["Authorization"] || "" });
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode("event: ready\ndata: {\"connected\":true}\n\n"));
        controller.enqueue(encoder.encode("event: invalidate\ndata: {\"seq\":1}\n\n"));
        controller.enqueue(encoder.encode("event: invalidate\ndata: {\"seq\":2}\n\n"));
      },
    });
    return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  };

  const ctrl = new LiveSyncController({
    streamUrl: () => "http://127.0.0.1:8101/api/stream",
    getToken: () => "secret-bearer-token",
    canConnect: () => true,
    onInvalidate: () => { invalidations += 1; },
    onPoll: () => { polls += 1; },
    onAuthError: (s) => { authErrors.push(s); },
    fetchImpl: fakeFetch,
    debounceMs: 25,
    pollIntervalMs: 50,
    reconnectMinMs: 500,
  });
  ctrl.start();
  await new Promise((r) => setTimeout(r, 90));
  ctrl.stop();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "http://127.0.0.1:8101/api/stream");
  assert.equal(calls[0].url.includes("secret-bearer-token"), false);
  assert.equal(calls[0].auth, "Bearer secret-bearer-token");
  assert.equal(invalidations, 1); // two bursts coalesced into one debounced refresh

  // 2. Stream failure activates bounded fallback polling; 403 triggers onAuthError and stops cleanly.
  const failFetch: typeof fetch = async () => new Response("unavailable", { status: 503 });
  const ctrlPoll = new LiveSyncController({
    streamUrl: () => "http://127.0.0.1:8101/api/stream",
    getToken: () => "tok-2",
    canConnect: () => true,
    onInvalidate: () => {},
    onPoll: () => { polls += 1; },
    onAuthError: (s) => { authErrors.push(s); },
    fetchImpl: failFetch,
    pollIntervalMs: 30,
    reconnectMinMs: 500,
  });
  ctrlPoll.start();
  await new Promise((r) => setTimeout(r, 95));
  ctrlPoll.stop();
  assert.ok(polls >= 1);

  const forbidFetch: typeof fetch = async () => new Response("disabled", { status: 403 });
  const ctrl403 = new LiveSyncController({
    streamUrl: () => "http://127.0.0.1:8101/api/stream",
    getToken: () => "tok-3",
    canConnect: () => true,
    onInvalidate: () => {},
    onPoll: () => {},
    onAuthError: (s) => { authErrors.push(s); },
    fetchImpl: forbidFetch,
    pollIntervalMs: 50,
  });
  ctrl403.start();
  await new Promise((r) => setTimeout(r, 40));
  ctrl403.stop();
  assert.deepEqual(authErrors, [403]);
});

test("DEC-04 Option A / FB-05: per-committee head/member roles enforce strict committee-specific capabilities and isolation", () => {
  const base = seedData();
  // Admin adds h1 (head of c1/c2) as a member of c3 (led by h2), and adds m1 (member of c1) as co-head of c3.
  let data = applyCommand(
    base,
    operation("a1", { type: "membership", committeeId: "c3", userId: "h1", add: true, role: "member" }),
    true,
  );
  // Non-admin head cannot grant role='head'
  assert.throws(
    () =>
      applyCommand(
        data,
        operation("h2", { type: "membership", committeeId: "c3", userId: "m1", add: true, role: "head" }),
        true,
      ),
    /Only administrators/,
  );
  data = applyCommand(
    data,
    operation("a1", { type: "membership", committeeId: "c3", userId: "m1", add: true, role: "head" }),
    true,
  );

  const h1 = data.users.find((u) => u.id === "h1")!;
  const m1 = data.users.find((u) => u.id === "m1")!;
  assert.equal(committeeRole(h1, data, "c1"), "head");
  assert.equal(committeeRole(h1, data, "c3"), "member");
  assert.equal(isHeadOf(h1, data, "c1"), true);
  assert.equal(isHeadOf(h1, data, "c3"), false);
  assert.equal(isMemberOf(h1, data, "c3"), true);
  assert.equal(committeeRole(m1, data, "c1"), "member");
  assert.equal(committeeRole(m1, data, "c3"), "head");
  assert.ok(headsOf(data.committees.find((c) => c.id === "c3")!).includes("m1"));

  // h2 assigns a c3 task to h1 (who is a member in c3).
  const futureDue = new Date(Date.now() + 86_400_000).toISOString();
  data = applyCommand(
    data,
    operation("h2", {
      type: "task.create",
      task: {
        id: "t-c3-for-h1",
        title: "Hybrid member task in c3",
        committeeId: "c3",
        assignedTo: "h1",
        assignedBy: "h2",
        dueDate: futureDue,
        status: "Pending",
        review: "Not submitted",
        updatedAt: new Date().toISOString(),
        revision: 0,
      },
    }),
    true,
  );

  // Scoped dataset for h1: sees all c1/c2 tasks + ONLY own task in c3 (never c3 teammate tasks).
  const h1Scoped = scopeDataset(data, h1);
  assert.ok(h1Scoped.tasks.some((t) => t.id === "t-c3-for-h1"));
  assert.ok(!h1Scoped.tasks.some((t) => t.committeeId === "c3" && t.assignedTo !== "h1"));

  // h1 CAN start and submit their own c3 task as a member of c3...
  data = applyCommand(data, operation("h1", { type: "task.start", id: "t-c3-for-h1", revision: 0 }), true);
  data = applyCommand(
    data,
    operation("h1", { type: "task.submit", id: "t-c3-for-h1", revision: 1, proof: sampleProof }),
    true,
  );

  // ...but h1 CANNOT review/approve their c3 task or assign new c3 tasks!
  assert.throws(
    () =>
      applyCommand(
        data,
        operation("h1", { type: "task.review", id: "t-c3-for-h1", revision: 2, decision: "Approved", reason: "" }),
        true,
      ),
    /access/,
  );
  assert.throws(
    () =>
      applyCommand(
        data,
        operation("h1", {
          type: "task.create",
          task: {
            id: "t-c3-illegal",
            title: "Illegal c3 task by c1 head",
            committeeId: "c3",
            assignedTo: "h1",
            assignedBy: "h1",
            dueDate: futureDue,
            status: "Pending",
            review: "Not submitted",
            updatedAt: new Date().toISOString(),
            revision: 0,
          },
        }),
        true,
      ),
    /access/,
  );

  // Co-head m1 CAN review c3 tasks (as head of c3), but still CANNOT review c1 tasks (member of c1).
  data = applyCommand(
    data,
    operation("m1", { type: "task.review", id: "t-c3-for-h1", revision: 2, decision: "Approved", reason: "" }),
    true,
  );
  assert.equal(data.tasks.find((t) => t.id === "t-c3-for-h1")?.review, "Approved");
  assert.throws(
    () => applyCommand(data, operation("m1", { type: "task.review", id: "t1", revision: 0, decision: "Approved", reason: "" }), true),
    /access/,
  );

  // Admin can remove co-head m1 from c3, but cannot remove primary head h2.
  assert.throws(
    () => applyCommand(data, operation("a1", { type: "membership", committeeId: "c3", userId: "h2", add: false, role: "head" }), true),
    /primary committee head/,
  );
  data = applyCommand(data, operation("a1", { type: "membership", committeeId: "c3", userId: "m1", add: false, role: "head" }), true);
  assert.equal(isHeadOf(m1, data, "c3"), false);
});

test("DEC-05 / FB-06: scoped inter-committee collaborations enforce server-only approval, zero unrelated leakage, concurrency, and revocation", () => {
  const base = seedData();
  const h2 = base.users.find((u) => u.id === "h2")!; // head of c3
  const m10 = base.users.find((u) => u.id === "m10")!; // member of c3

  // 1. Head of c1 requests collaboration on task t1 with partner c3 (offline/client or server -> starts pending).
  let data = applyCommand(
    base,
    operation("h1", {
      type: "collaboration.request",
      collaboration: {
        id: "col-t1-c3",
        resourceType: "task",
        resourceId: "t1",
        ownerCommitteeId: "c1",
        partnerCommitteeId: "c3",
        note: "Need photo support from Documentation",
      },
    }),
    false,
  );
  assert.equal(data.collaborations?.[0]?.status, "pending");

  // Pending collaboration grants ZERO access to partner committee c3!
  const h2Pending = scopeDataset(data, h2);
  const m10Pending = scopeDataset(data, m10);
  assert.equal(h2Pending.tasks.some((t) => t.id === "t1"), false);
  assert.equal(m10Pending.tasks.some((t) => t.id === "t1"), false);

  // Unrelated member or owner trying to self-approve without partner head fails.
  assert.throws(
    () => applyCommand(data, operation("m10", { type: "collaboration.respond", id: "col-t1-c3", revision: 0, decision: "approved" }), true),
    /authorized committee head/,
  );
  assert.throws(
    () => applyCommand(data, operation("h1", { type: "collaboration.respond", id: "col-t1-c3", revision: 0, decision: "approved" }), true),
    /Waiting for approval/,
  );

  // 2. Partner head h2 approves -> mutual approval completes -> status becomes 'approved'.
  data = applyCommand(
    data,
    operation("h2", { type: "collaboration.respond", id: "col-t1-c3", revision: 0, decision: "approved" }),
    true,
  );
  assert.equal(data.collaborations?.[0]?.status, "approved");
  assert.equal(data.collaborations?.[0]?.revision, 1);

  // Concurrency check: stale revision throws ConflictError.
  assert.throws(
    () => applyCommand(data, operation("a1", { type: "collaboration.respond", id: "col-t1-c3", revision: 0, decision: "revoked" }), true),
    ConflictError,
  );

  // Approved collaboration exposes ONLY t1 to c3 (zero other c1 tasks, zero c1 events).
  const h2Approved = scopeDataset(data, h2);
  const m10Approved = scopeDataset(data, m10);
  assert.equal(h2Approved.tasks.some((t) => t.id === "t1"), true);
  assert.equal(m10Approved.tasks.some((t) => t.id === "t1"), true);
  assert.equal(h2Approved.tasks.some((t) => t.committeeId === "c1" && t.id !== "t1"), false);
  assert.equal(m10Approved.tasks.some((t) => t.committeeId === "c1" && t.id !== "t1"), false);
  assert.equal(h2Approved.events.some((e) => e.committeeId === "c1"), false);
  assert.equal(hasApprovedCollaboration(h2, data, "task", "t1"), true);

  // Zero write expansion: partner head h2 cannot edit/delete/review c1's shared task t1.
  assert.throws(
    () => applyCommand(data, operation("h2", { type: "task.delete", id: "t1", revision: 0 }), true),
    /access/,
  );
  assert.throws(
    () => applyCommand(data, operation("m10", { type: "task.submit", id: "t1", revision: 0, proof: sampleProof }), true),
    /access/,
  );

  // 3. Admin directly authorizes event e1 collaboration with partner c3 -> partner member m10 can scan e1 QR.
  data = applyCommand(
    data,
    operation("a1", {
      type: "collaboration.request",
      collaboration: {
        id: "col-e1-c3",
        resourceType: "event",
        resourceId: "e1",
        ownerCommitteeId: "c1",
        partnerCommitteeId: "c3",
      },
    }),
    true,
  );
  assert.equal(data.collaborations?.find((c) => c.id === "col-e1-c3")?.status, "approved");
  assert.equal(canEvent(m10, data, data.events.find((e) => e.id === "e1")!), true);
  const e1 = data.events.find((e) => e.id === "e1")!;
  data = applyCommand(
    data,
    operation("m10", {
      type: "attendance.create",
      record: {
        id: "att-collab-m10",
        eventId: e1.id,
        userId: "m10",
        timeIn: new Date(Date.parse(e1.start) + 60_000).toISOString(),
        method: "QR",
        enteredBy: "m10",
        validation: "accepted",
      },
      token: e1.qrToken,
    }),
    true,
  );
  assert.ok(data.attendance.some((a) => a.id === "att-collab-m10"));
  // Partner head h2 still cannot edit/delete c1's event e1.
  assert.throws(
    () => applyCommand(data, operation("h2", { type: "event.delete", id: "e1", revision: 0 }), true),
    /access/,
  );

  // 4. Revocation immediately strips access from scoped datasets and blocks new scans.
  data = applyCommand(
    data,
    operation("h1", { type: "collaboration.respond", id: "col-t1-c3", revision: 1, decision: "revoked" }),
    true,
  );
  data = applyCommand(
    data,
    operation("a1", { type: "collaboration.respond", id: "col-e1-c3", revision: 0, decision: "revoked" }),
    true,
  );
  const h2Revoked = scopeDataset(data, h2);
  const m10Revoked = scopeDataset(data, m10);
  assert.equal(h2Revoked.tasks.some((t) => t.id === "t1"), false);
  assert.equal(m10Revoked.tasks.some((t) => t.id === "t1"), false);
  assert.equal(m10Revoked.events.some((e) => e.id === "e1"), false);
});

test("AUD-17 / QA-SEC-03: SessionReadGuard, PersistQueue, and applyLiveRefreshState block stale reads across logout, account switch, and writes", async () => {
  const guard = new SessionReadGuard();
  const base = seedData();
  const admin = base.users.find((u) => u.id === "a1")!;
  const member = base.users.find((u) => u.id === "m1")!;

  // 1. Held /api/data read aborted & invalidated on normal sign-out.
  const adminRead = guard.beginRefreshRead("a1", "tok-admin");
  assert.equal(guard.isRefreshCurrent(adminRead, "a1", "tok-admin"), true);
  assert.equal(adminRead.controller.signal.aborted, false);
  guard.invalidateSession(); // logout
  assert.equal(adminRead.controller.signal.aborted, true);
  assert.equal(guard.isRefreshCurrent(adminRead, "", ""), false);
  assert.equal(guard.isSessionCurrent(adminRead, "", ""), false);
  // Even if another account signs in later (m1), Admin's stale read/error cannot match m1.
  assert.equal(guard.isRefreshCurrent(adminRead, "m1", "tok-m1"), false);
  assert.equal(guard.isSessionCurrent(adminRead, "m1", "tok-m1"), false);
  guard.endRead(adminRead);

  // 2. Local write / offline queue invalidates an in-flight live refresh without terminating session reads.
  const memberRefresh = guard.beginRefreshRead("m1", "tok-m1");
  const memberSessionRead = guard.beginSessionRead("m1", "tok-m1");
  guard.invalidateWrites(); // act() or sync() started
  assert.equal(memberRefresh.controller.signal.aborted, true);
  assert.equal(guard.isRefreshCurrent(memberRefresh, "m1", "tok-m1"), false);
  assert.equal(memberSessionRead.controller.signal.aborted, false);
  assert.equal(guard.isSessionCurrent(memberSessionRead, "m1", "tok-m1"), true);
  guard.endRead(memberRefresh);
  guard.endRead(memberSessionRead);

  // 3. applyLiveRefreshState preserves pending/failed queue operations for all users and replays actor ops cleanly.
  const queuedOp = operation("m1", { type: "task.start", id: "t2", revision: 0 }, "op-m1-offline");
  const otherUserOp = operation("m2", { type: "task.start", id: "t3", revision: 0 }, "op-m2-offline");
  const stateBefore: AppState = {
    version: 1,
    server: scopeDataset(base, member),
    caches: { m1: scopeDataset(base, member) },
    queue: [queuedOp, otherUserOp],
    lastSync: {},
    logins: { m1: new Date().toISOString() },
  };
  const refreshed = applyLiveRefreshState(stateBefore, "m1", member, base, "2026-12-08T12:00:00.000Z");
  assert.equal(refreshed.queue.length, 2);
  assert.equal(refreshed.caches["m1"].tasks.find((t) => t.id === "t2")?.status, "Ongoing");
  assert.equal(refreshed.caches["a1"], undefined);

  // 4. PersistQueue strictly serializes overlapping storage commits so logout always wins after an earlier write,
  // and recovers cleanly if an earlier persistence task throws.
  const pq = new PersistQueue();
  const order: string[] = [];
  let persistedState: AppState = {
    version: 1,
    server: scopeDataset(base, admin),
    caches: { a1: scopeDataset(base, admin) },
    queue: [],
    lastSync: {},
    logins: { a1: new Date().toISOString() },
  };
  const slowWrite = pq.run(async () => {
    await new Promise((r) => setTimeout(r, 25));
    persistedState = applyLiveRefreshState(persistedState, "a1", admin, base);
    order.push("refresh");
  });
  const failingWrite = pq.run(async () => {
    order.push("fail");
    throw new Error("transient storage error");
  });
  const logoutWrite = pq.run(async () => {
    persistedState = applyLogoutState(persistedState, "a1");
    order.push("logout");
  });
  await slowWrite;
  await assert.rejects(() => failingWrite, /transient storage error/);
  await logoutWrite;
  assert.deepEqual(order, ["refresh", "fail", "logout"]);
  assert.equal(persistedState.caches["a1"], undefined);
  assert.equal(persistedState.server.tasks.length, 0);
  assert.equal(persistedState.server.users.length, 0);
});

test("AUD-18 / QA-RT-02: partner SSE invalidation for approved shared tasks/events, revocation cleanup, and scoped Last-Event-ID reconnect catch-up", async () => {
  const hub = createRealtimeHub({ maxTotalClients: 10, maxPerUser: 2, heartbeatMs: 0, maxHistory: 50 });
  const makeRes = () => {
    const chunks: string[] = [];
    const headers: Record<string, string> = {};
    return {
      chunks,
      headers,
      writableEnded: false,
      destroyed: false,
      setHeader(k: string, v: string) { headers[k.toLowerCase()] = v; },
      write(s: string) { chunks.push(s); return true; },
      end() { this.writableEnded = true; },
    };
  };

  const ownerRes = makeRes();
  const partnerRes = makeRes();
  const unrelatedRes = makeRes();

  const unsubOwner = hub.subscribe({ res: ownerRes, userId: "h1", role: "head", committeeIds: ["c1"] });
  const unsubPartner = hub.subscribe({
    res: partnerRes,
    userId: "m10",
    role: "member",
    committeeIds: ["c3"],
    collabTaskIds: ["t1"],
    collabEventIds: ["e1"],
  });
  const unsubUnrelated = hub.subscribe({ res: unrelatedRes, userId: "m20", role: "member", committeeIds: ["c4"] });

  // 1. Owner head edits approved shared task t1 (or owner member submits t1 with only taskIds: ["t1"]):
  // both owner and approved partner receive opaque invalidation; unrelated c4 receives nothing.
  const d1 = hub.publish({ committeeIds: ["c1"], taskIds: ["t1"] });
  assert.equal(d1, 2);
  assert.equal(ownerRes.chunks.length, 2);
  assert.equal(partnerRes.chunks.length, 2);
  assert.equal(unrelatedRes.chunks.length, 1);
  assert.match(
    partnerRes.chunks[1],
    /^event: invalidate\ndata: \{"seq":1,"at":"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z"\}\nid: 1\n\n$/,
  );

  // 2. Owner edits approved shared event e1: partner gets opaque ping; unrelated c4 gets none.
  const d2 = hub.publish({ committeeIds: ["c1"], eventIds: ["e1"] });
  assert.equal(d2, 2);
  assert.equal(partnerRes.chunks.length, 3);
  assert.equal(unrelatedRes.chunks.length, 1);

  // 3. Brief stream interruption + reconnect with Last-Event-ID:
  // Disconnect partner and unrelated client after seq 2; owner edits shared task t1 (seq 3).
  unsubPartner();
  unsubUnrelated();
  hub.publish({ committeeIds: ["c1"], taskIds: ["t1"] }); // seq 3 while disconnected

  const partnerReconnected = makeRes();
  const unrelatedReconnected = makeRes();
  hub.subscribe({
    res: partnerReconnected,
    userId: "m10",
    role: "member",
    committeeIds: ["c3"],
    collabTaskIds: ["t1"],
    collabEventIds: ["e1"],
    lastEventId: "2",
  });
  hub.subscribe({
    res: unrelatedReconnected,
    userId: "m20",
    role: "member",
    committeeIds: ["c4"],
    lastEventId: "2",
  });
  // Authorized partner catches up immediately with one opaque invalidation; unrelated committee gets none.
  assert.equal(partnerReconnected.chunks.length, 2);
  assert.match(partnerReconnected.chunks[1], /^event: invalidate\ndata: \{"seq":3,/);
  assert.equal(unrelatedReconnected.chunks.length, 1); // ready only

  // 4. Revocation updates live partner scope so subsequent edits to t1 emit zero pings to former partner.
  assert.deepEqual(hub.userIdsInCommittees(["c3"]), ["m10"]);
  hub.updateUserScope("m10", { role: "member", committeeIds: ["c3"], collabTaskIds: [], collabEventIds: [] });
  const revokeDelivered = hub.publish({ committeeIds: ["c1", "c3"] }); // seq 4 (revocation itself)
  assert.equal(revokeDelivered, 2);
  assert.equal(partnerReconnected.chunks.length, 3);
  const afterRevoke = hub.publish({ committeeIds: ["c1"], taskIds: ["t1"] }); // seq 5 (later edit)
  assert.equal(afterRevoke, 1); // owner only!
  assert.equal(partnerReconnected.chunks.length, 3); // no new frame for former partner

  // 5. Client LiveSyncController sends Last-Event-ID header (never in URL) and triggers catch-up on brief reconnect.
  const parser = new SseParser();
  const parsed = parser.feed("event: invalidate\ndata: {\"seq\":7,\"at\":\"2026-12-08T00:00:00.000Z\"}\nid: 7\n\n");
  assert.equal(parsed[0]?.id, "7");

  const encoder = new TextEncoder();
  const reqHeaders: Record<string, string>[] = [];
  const reqUrls: string[] = [];
  let attempt = 0;
  let invalidations = 0;
  let currentToken = "tok-partner";
  const authEvents: Array<{ status: number; token?: string }> = [];

  const reconnectFetch: typeof fetch = async (input, init) => {
    attempt += 1;
    reqUrls.push(String(input));
    reqHeaders.push({ ...(init?.headers as Record<string, string>) });
    if (attempt === 1) {
      // First stream sends ready with id: 10 then closes briefly (simulating brief interruption).
      const s1 = new ReadableStream({
        start(c) {
          c.enqueue(encoder.encode("event: ready\ndata: {\"connected\":true}\nid: 10\n\n"));
          c.close();
        },
      });
      return new Response(s1, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }
    const s2 = new ReadableStream({
      start(c) {
        c.enqueue(encoder.encode("event: ready\ndata: {\"connected\":true}\nid: 11\n\n"));
      },
    });
    return new Response(s2, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  };

  const liveCtrl = new LiveSyncController({
    streamUrl: () => "http://127.0.0.1:8101/api/stream",
    getToken: () => currentToken,
    canConnect: () => true,
    onInvalidate: () => { invalidations += 1; },
    onPoll: () => {},
    onAuthError: (status, _reason, token) => { authEvents.push({ status, token }); },
    fetchImpl: reconnectFetch,
    reconnectMinMs: 30,
    debounceMs: 20,
    pollIntervalMs: 10_000,
  });
  liveCtrl.start();
  await new Promise((r) => setTimeout(r, 120));
  liveCtrl.stop();

  assert.ok(attempt >= 2, "Should reconnect after brief stream close");
  assert.equal(reqHeaders[1]?.["Last-Event-ID"], "10");
  assert.equal(reqUrls.every((u) => !u.includes("tok-partner") && !u.includes("Last-Event-ID")), true);
  assert.ok(invalidations >= 1, "Brief reconnect should trigger scoped catch-up refresh without waiting for 25s poll");
  assert.equal(authEvents.length, 0);

  // invalidationScopeFor includes taskIds/eventIds and refreshScopeCommittees cleanly.
  const scopeTask = invalidationScopeFor(
    operation("h1", { type: "task.update", id: "t1", title: "Edited", assignedTo: "m1", dueDate: new Date().toISOString(), revision: 0 }),
    { committeeIds: ["c1", "c3"], taskIds: ["t1"] },
  );
  assert.ok(scopeTask.committeeIds.includes("c3"));
  assert.ok(scopeTask.taskIds.includes("t1"));

  unsubOwner();
  hub.closeAll();
});

test("AUD-20 / QA-REPORT-04: finalized absences and member standing exclude upcoming and open events across screen, CSV, and PDF while honoring confirmed, pending, and flagged scans", () => {
  const base = seedData();
  const c2 = base.committees.find((c) => c.id === "c2")!;
  const members = c2.memberIds;
  assert.equal(members.length, 5, "Seed fixture c2 should have 5 expected members");

  const now = Date.parse("2026-12-09T01:17:00+08:00"); // exact timestamp from Codex QA report
  const closedEvent = {
    id: "ev-closed",
    title: "Closed Planning Workshop",
    committeeId: "c2",
    start: "2026-12-07T09:00:00+08:00",
    end: "2026-12-07T12:00:00+08:00",
    qrToken: "qr-closed",
    createdBy: "h1",
    revision: 0,
  };
  const openEvent = {
    id: "ev-open",
    title: "Open Coordination Session",
    committeeId: "c2",
    start: "2026-12-08T22:00:00+08:00",
    end: "2026-12-09T04:00:00+08:00",
    qrToken: "qr-open",
    createdBy: "h1",
    revision: 0,
  };
  const upcomingEvent = {
    id: "ev-upcoming",
    title: "Campus showcase preparation",
    committeeId: "c2",
    start: "2026-12-10T09:00:00+08:00",
    end: "2026-12-10T12:00:00+08:00",
    qrToken: "qr-upcoming",
    createdBy: "h1",
    revision: 0,
  };

  // Exact inclusive window endpoints: start and end are still "open"; 1 ms past end is "closed".
  assert.equal(eventAttendancePhase(upcomingEvent, Date.parse(upcomingEvent.start) - 1), "upcoming");
  assert.equal(eventAttendancePhase(upcomingEvent, Date.parse(upcomingEvent.start)), "open");
  assert.equal(eventAttendancePhase(openEvent, Date.parse(openEvent.end)), "open");
  assert.equal(eventAttendancePhase(openEvent, Date.parse(openEvent.end) + 1), "closed");

  const attendance = [
    // Closed event: 2 confirmed (QR + manual), 1 pending local scan, 1 review-flagged scan, 1 no-scan -> 3 finalized absences.
    { id: "a-c-1", eventId: "ev-closed", userId: members[0], timeIn: "2026-12-07T09:05:00+08:00", method: "QR" as const, enteredBy: members[0], validation: "accepted" as const },
    { id: "a-c-2", eventId: "ev-closed", userId: members[1], timeIn: "2026-12-07T09:10:00+08:00", method: "manual" as const, enteredBy: "h1", validation: "accepted" as const },
    { id: "a-c-pending", eventId: "ev-closed", userId: members[2], timeIn: "2026-12-07T09:15:00+08:00", method: "QR" as const, enteredBy: members[2], validation: "accepted" as const },
    { id: "a-c-flagged", eventId: "ev-closed", userId: members[3], timeIn: "2026-12-07T12:30:00+08:00", method: "QR" as const, enteredBy: members[3], validation: "flagged" as const },
    // Open event: 1 confirmed QR, 1 pending, 1 flagged -> live Present = 1, Rate = 20%, ZERO finalized absences!
    { id: "a-o-1", eventId: "ev-open", userId: members[0], timeIn: "2026-12-08T22:15:00+08:00", method: "QR" as const, enteredBy: members[0], validation: "accepted" as const },
    { id: "a-o-pending", eventId: "ev-open", userId: members[1], timeIn: "2026-12-08T22:20:00+08:00", method: "QR" as const, enteredBy: members[1], validation: "accepted" as const },
    { id: "a-o-flagged", eventId: "ev-open", userId: members[2], timeIn: "2026-12-08T22:25:00+08:00", method: "QR" as const, enteredBy: members[2], validation: "flagged" as const },
  ];
  const pendingIds = new Set(["a-c-pending", "a-o-pending"]);

  const report = buildAttendanceReportData({
    events: [upcomingEvent, openEvent, closedEvent],
    committees: base.committees,
    users: base.users,
    attendance,
    pendingAttendanceIds: pendingIds,
    nowMs: now,
    formatDate: (iso) => iso.slice(0, 10),
  });

  // 1. Summary totals count closed events ONLY.
  assert.equal(report.closedEventCount, 1);
  assert.equal(report.totalFinalizedAbsences, 3);

  // 2. Upcoming event ("Campus showcase preparation"): NEVER marks anyone absent on screen, CSV, or PDF.
  const upSum = report.summaries.find((s) => s.event.id === "ev-upcoming")!;
  assert.equal(upSum.finalized, false);
  assert.equal(upSum.absentCount, null);
  assert.equal(upSum.absentMembers.length, 0);
  assert.equal(upSum.absentDisplay, "Upcoming");
  assert.equal(upSum.presentCount, 0);
  const upCsv = report.csvAttendanceRows.find((r) => r.Event === "Campus showcase preparation")!;
  assert.equal(upCsv.Absent, "Upcoming");
  assert.equal(upCsv["Absent Members"], "Pending (upcoming event)");
  const upPdf = report.pdfOverviewRows.find((r) => r.Event === "Campus showcase preparation")!;
  assert.equal(upPdf.Status, "Upcoming");
  assert.equal(upPdf.Absent, "Upcoming");

  // 3. Open event: shows live confirmed check-in (1/5 = 20%, excluding pending/flagged) and ZERO finalized absences.
  const openSum = report.summaries.find((s) => s.event.id === "ev-open")!;
  assert.equal(openSum.finalized, false);
  assert.equal(openSum.presentCount, 1);
  assert.equal(openSum.rateLabel, "20%");
  assert.equal(openSum.absentCount, null);
  assert.equal(openSum.absentMembers.length, 0);
  assert.equal(openSum.absentDisplay, "Open");
  const openCsv = report.csvAttendanceRows.find((r) => r.Event === "Open Coordination Session")!;
  assert.equal(openCsv.Absent, "Open");
  assert.equal(openCsv["Absent Members"], "Pending (event open)");

  // 4. Closed event: 2 confirmed (QR=1, manual=1), 3 finalized absences (including pending & flagged members).
  const closedSum = report.summaries.find((s) => s.event.id === "ev-closed")!;
  assert.equal(closedSum.finalized, true);
  assert.equal(closedSum.presentCount, 2);
  assert.equal(closedSum.qrCount, 1);
  assert.equal(closedSum.manualCount, 1);
  assert.equal(closedSum.rateLabel, "40%");
  assert.equal(closedSum.absentCount, 3);
  assert.deepEqual(
    closedSum.absentMembers.map((m) => m.id).sort(),
    [members[2], members[3], members[4]].sort(),
  );

  // 5. Named absences table contains ONLY closed-event rows (zero upcoming or open rows).
  assert.equal(report.absentByEventRows.length, 3);
  assert.ok(report.absentByEventRows.every((r) => r.Event === "Closed Planning Workshop"));

  // 6. Member Attendance Standing denominators count ONLY the 1 closed event (Expected = 1, NEVER 3!).
  assert.equal(report.memberStandingRows.length, 5);
  assert.ok(report.memberStandingRows.every((r) => r.Expected === 1));
  const presentStanding = report.memberStandingRows.filter((r) => r.Absent === 0);
  const absentStanding = report.memberStandingRows.filter((r) => r.Absent === 1);
  assert.equal(presentStanding.length, 2);
  assert.equal(absentStanding.length, 3);
  assert.ok(presentStanding.every((r) => r.Present === 1 && r.Rate === "100%"));
  assert.ok(absentStanding.every((r) => r.Present === 0 && r.Rate === "0%"));

  // 7. When ONLY upcoming/open events are in range, absences and standing are cleanly empty.
  const onlyUnfinished = buildAttendanceReportData({
    events: [upcomingEvent, openEvent],
    committees: base.committees,
    users: base.users,
    attendance,
    pendingAttendanceIds: pendingIds,
    nowMs: now,
    formatDate: (iso) => iso.slice(0, 10),
  });
  assert.equal(onlyUnfinished.closedEventCount, 0);
  assert.equal(onlyUnfinished.totalFinalizedAbsences, 0);
  assert.equal(onlyUnfinished.absentByEventRows.length, 0);
  assert.equal(onlyUnfinished.memberStandingRows.length, 0);
});

test("flag.acknowledge loads target flag by flag_id so admins can acknowledge any user's flag while heads stay scoped to their own", async () => {
  const memberFlagRow = {
    flag_id: "op-qa-mem-app-1",
    actor_id: "m1",
    target: "Task review conflict",
    message: "This task changed before your action reached the server.",
    acknowledged: false,
    flagged_at: new Date("2026-12-07T03:49:00.000Z"),
  };
  const flagQueries: { sql: string; args: unknown[] }[] = [];
  const fakeConn = {
    async query(sql: string, args: unknown[] = []) {
      const normalized = sql.replace(/\s+/g, " ").trim();
      if (normalized.startsWith("SELECT user_id, role FROM users WHERE user_id = ?")) {
        const uid = args[0];
        if (uid === "a1") return [[{ user_id: "a1", role: "admin" }]];
        if (uid === "h1") return [[{ user_id: "h1", role: "head" }]];
        return [[{ user_id: "m1", role: "member" }]];
      }
      if (normalized.includes("FROM users WHERE user_id IN")) {
        const ids = Array.isArray(args[0]) ? args[0] : [];
        const all = [
          { user_id: "a1", student_id: "ADM-001", full_name: "Taylor Cruz", role: "admin", is_active: 1 },
          { user_id: "h1", student_id: "FAC-001", full_name: "Jamie Santos", role: "head", is_active: 1 },
          { user_id: "m1", student_id: "2026-001", full_name: "Alex Rivera", role: "member", is_active: 1 },
        ];
        return [all.filter((u) => ids.includes(u.user_id))];
      }
      if (normalized.startsWith("SELECT * FROM flags WHERE flag_id = ?")) {
        flagQueries.push({ sql: normalized, args });
        return [args[0] === memberFlagRow.flag_id ? [memberFlagRow] : []];
      }
      if (normalized.startsWith("SELECT * FROM flags")) {
        flagQueries.push({ sql: normalized, args });
        return [[]];
      }
      if (normalized.includes("FROM committees WHERE committee_id IN")) {
        const ids = Array.isArray(args[0]) ? args[0] : [];
        const c1 = { committee_id: "c1", name: "Events & Logistics", description: "", head_id: "h1", color: "#0f766e", revision: 0 };
        return [ids.includes("c1") ? [c1] : []];
      }
      if (normalized.startsWith("SELECT committee_id FROM committees WHERE school_year = ? AND head_id = ?")) {
        return [args[1] === "h1" ? [{ committee_id: "c1" }] : []];
      }
      return [[]];
    },
  };

  // 1. Admin acknowledging a member's review flag loads the flag by flag_id and succeeds.
  const adminOp = operation("a1", { type: "flag.acknowledge", id: memberFlagRow.flag_id });
  const loadedForAdmin = await loadForCommand(fakeConn, adminOp, "2026-2027");
  assert.equal(flagQueries.length, 1);
  assert.equal(flagQueries[0].sql, "SELECT * FROM flags WHERE flag_id = ?");
  assert.deepEqual(flagQueries[0].args, [memberFlagRow.flag_id]);
  assert.equal(loadedForAdmin.flags.length, 1);
  assert.equal(loadedForAdmin.flags[0].id, memberFlagRow.flag_id);
  const afterAdmin = applyCommand(loadedForAdmin, adminOp, true);
  assert.equal(afterAdmin.flags[0].acknowledged, true);

  // 2. Committee Head trying to acknowledge a different user's flag is still rejected.
  const headOp = operation("h1", { type: "flag.acknowledge", id: memberFlagRow.flag_id });
  const loadedForHead = await loadForCommand(fakeConn, headOp, "2026-2027");
  assert.throws(
    () => applyCommand(loadedForHead, headOp, true),
    /You do not have access to this action\./,
  );
});

test("loadForCommand covers unapproved Awaiting review tasks for membership and target committees for user.save", async () => {
  const seenSql: string[] = [];
  const fakeConn = {
    async query(sql: string, args: unknown[] = []) {
      const normalized = sql.replace(/\s+/g, " ").trim();
      seenSql.push(normalized);
      if (normalized.startsWith("SELECT user_id, role FROM users WHERE user_id = ?")) {
        return [[{ user_id: "a1", role: "admin" }]];
      }
      if (normalized.startsWith("SELECT committee_id FROM committees WHERE head_id = ? UNION")) {
        return [[{ committee_id: "c1" }]];
      }
      if (normalized.startsWith("SELECT user_id, student_id, full_name, role, is_active FROM users")) {
        return [[
          { user_id: "a1", student_id: "ADM-001", full_name: "Taylor Cruz", role: "admin", is_active: 1 },
          { user_id: "h1", student_id: "FAC-001", full_name: "Jamie Santos", role: "head", is_active: 1 },
        ]];
      }
      if (normalized.includes("FROM committees WHERE committee_id IN")) {
        return [[{ committee_id: "c1", name: "Events & Logistics", description: "", head_id: "h1", color: "#0f766e", revision: 0 }]];
      }
      return [[]];
    },
  };

  // 1. membership queries unfinished OR unapproved tasks (so Awaiting review tasks are not missed)
  const memOp = operation("a1", { type: "membership", committeeId: "c1", userId: "m1", add: false, role: "member" });
  await loadForCommand(fakeConn, memOp, "2026-2027");
  assert.ok(
    seenSql.some((s) => s.includes("t.status <> 'Done' OR t.review <> 'Approved'")),
    "membership loader must include unapproved Done tasks",
  );

  // 2. user.save deactivating a head loads their committees and rejects server-side
  const deactOp = operation("a1", {
    type: "user.save",
    user: { id: "h1", studentId: "FAC-001", name: "Jamie Santos", role: "head", active: false, committeeIds: [] },
  });
  const loaded = await loadForCommand(fakeConn, deactOp, "2026-2027");
  assert.throws(
    () => applyCommand(loaded, deactOp, true),
    /Reassign this head's committees before deactivating the account\./,
  );
});
