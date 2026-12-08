// Fills committee_db with sample data.
//  - S.Y. 2026-2027 (current): the small demo set the app has always used.
//  - S.Y. 2024-2025 and 2025-2026: generated history for performance tests and the warehouse.
// All names and IDs are fictional. Random choices use a fixed seed (103), so every run
// produces the same records.
//
// Run as the database owner:  node backend/seed.mjs
import { createConnection, engine } from "./db.mjs";
import "./config.mjs";
import { hashPassword } from "./auth.mjs";
import { seedData } from "../src/app/core/seed.ts";

// Seeds as the database owner (PostgreSQL: LOCAL_DB_URL or SUPABASE_DB_URL, so RLS does not apply).
const PG = engine() === "postgres";
const conn = await createConnection({
  url: process.env[`${(process.env.DB_TARGET || "local").toUpperCase()}_DB_URL`], schema: "public",
  mysql: { host: process.env.DB_HOST || "127.0.0.1", port: Number(process.env.DB_PORT || 3307),
    user: process.env.DB_ADMIN_USER || "root", password: process.env.DB_ADMIN_PASSWORD || "", database: "committee_db", timezone: "Z" },
});
await conn.query("SET time_zone = '+00:00'");

// deterministic random numbers
let s = 103;
const rand = () => {
  s |= 0; s = (s + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const between = (a, b) => a + Math.floor(rand() * (b - a + 1));

async function bulk(table, columns, rows) {
  for (let i = 0; i < rows.length; i += 1000) {
    const chunk = rows.slice(i, i + 1000);
    await conn.query(`INSERT INTO ${table} (${columns.join(",")}) VALUES ?`, [chunk]);
  }
}

console.log("Clearing tables...");
const ALL = ["collaborations", "pending_offline_attendance", "processed_operations", "flags", "db_change_log", "audit_log", "attendance", "events",
  "task_proofs", "tasks", "memberships", "committees", "users"];
if (PG) {
  await conn.query(`TRUNCATE TABLE ${ALL.join(", ")} RESTART IDENTITY CASCADE`);
} else {
  await conn.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const t of ALL) await conn.query(`TRUNCATE TABLE ${t}`);
  await conn.query("SET FOREIGN_KEY_CHECKS = 1");
}

const passwordFor = () => hashPassword("demo123");

// ---------- current school year: the original demo data ----------
const demo = seedData();
const users = demo.users.map((u) => [u.id, u.studentId, u.name, u.role, true, passwordFor()]);

// extra heads for the historical committees
const extraHeads = ["Dana Villanueva", "Miko Aquino", "Bea Santiago", "Paolo Castillo", "Lia Bautista", "Nico Salazar"];
extraHeads.forEach((name, i) => users.push([`h${i + 3}`, `FAC-${String(i + 3).padStart(3, "0")}`, name, "head", true, passwordFor()]));

// historical members (alumni of earlier school years and continuing students)
const first = ["Andrea", "Bianca", "Carlo", "Denise", "Enzo", "Francine", "Gabriel", "Hannah", "Ivan", "Jasmine",
  "Kevin", "Lara", "Marco", "Nina", "Oscar", "Patricia", "Rafael", "Sofia", "Tristan", "Ursula", "Vince", "Wendy",
  "Xander", "Yvonne", "Zach", "Angelo", "Bea", "Cedric", "Daphne", "Elijah"];
const last = ["Reyes", "Cruz", "Bautista", "Ocampo", "Garcia", "Mendoza", "Torres", "Tomas", "Andrada", "Castillo",
  "Flores", "Villanueva", "Ramos", "Navarro", "Aquino", "Santos", "Dizon", "Lopez", "Gonzales", "Mercado"];
const POOL = 400;
for (let i = 1; i <= POOL; i++) {
  const year = i <= 200 ? 2024 : 2025;
  users.push([`s${String(i).padStart(4, "0")}`, `${year}-${String(1000 + i)}`,
    `${pick(first)} ${pick(last)}`, "member", i > 120, passwordFor()]);
}
console.log(`Hashing done. Inserting ${users.length} users...`);
await bulk("users", ["user_id", "student_id", "full_name", "role", "is_active", "password_hash"], users);

const committeeRows = demo.committees.map((c) => [c.id, c.name, c.description, c.headId, c.color, "2026-2027", 0]);
const membershipRows = demo.committees.flatMap((c) => c.memberIds.map((m) => [c.id, m]));

const NAMES = [
  ["Events & Logistics", "#17665d"], ["Creatives & Media", "#7763b6"], ["Community Outreach", "#bd834b"],
  ["Finance", "#2f6db5"], ["Documentation", "#8a5a44"], ["Registration", "#4e8f3a"],
  ["Technical Support", "#5c6670"], ["Publicity", "#b5476b"],
];
const HEADS = ["h1", "h2", "h3", "h4", "h5", "h6", "h7", "h8"];
const TITLES = {
  "Events & Logistics": ["Prepare the venue checklist", "Reserve the function room", "Arrange chairs and tables", "Coordinate the sound system", "Confirm the event program flow"],
  "Creatives & Media": ["Design the event poster", "Edit the recap video", "Take committee photos", "Prepare social media captions", "Update the photo archive"],
  "Community Outreach": ["Contact partner barangay", "Pack the donation boxes", "Confirm volunteer list", "Prepare outreach kits", "Write the outreach report"],
  Finance: ["Collect committee dues", "Prepare liquidation report", "Canvass supply prices", "Record event expenses", "Update the budget sheet"],
  Documentation: ["Write the meeting minutes", "File signed attendance sheets", "Draft the activity report", "Compile event photos", "Archive approved documents"],
  Registration: ["Prepare registration forms", "Encode participant list", "Print name tags", "Set up registration booth", "Count final attendees"],
  "Technical Support": ["Test the projector", "Set up event livestream", "Check extension cords", "Prepare backup laptop", "Fix the shared drive access"],
  Publicity: ["Post event announcement", "Send reminders to members", "Prepare the tarpaulin layout", "Coordinate with the student council page", "Draft the press release"],
};

// School year: August to May. Dates stored in UTC (Manila 9:00 AM = 01:00 UTC).
const yearDays = (startYear) => {
  const start = Date.UTC(startYear, 7, 1, 1, 0, 0);
  const end = Date.UTC(startYear + 1, 4, 31, 1, 0, 0);
  return [start, end];
};

const taskRows = [];
const eventRows = [];
const attendanceRows = [];
const auditRows = [];
let taskNo = 0, eventNo = 0, attNo = 0;

for (const [y, startYear, memberOffset] of [["2024-2025", 2024, 1], ["2025-2026", 2025, 161]]) {
  const [ys, ye] = yearDays(startYear);
  NAMES.forEach(([name, color], k) => {
    const cid = `c${startYear}-${k + 1}`;
    const head = HEADS[k];
    committeeRows.push([cid, name, `${name} committee, S.Y. ${y}`, head, color, y, 0]);
    const members = [];
    for (let m = 0; m < 30; m++) {
      const id = `s${String(memberOffset + k * 30 + m).padStart(4, "0")}`;
      members.push(id);
      membershipRows.push([cid, id]);
    }
    // each committee has its own habits, so the charts have something to say
    const lateness = 0.04 + (k % 4) * 0.035 + (startYear === 2025 ? 0.02 : 0);
    const attendRate = 0.62 + ((k * 7) % 5) * 0.07;

    const tasksHere = 920 + between(0, 60);
    for (let i = 0; i < tasksHere; i++) {
      taskNo++;
      const due = new Date(ys + Math.floor(rand() * (ye - ys)));
      due.setUTCHours(9, 0, 0, 0);
      const assignee = pick(members);
      let status = "Done", review = "Approved", reason = null, approvedBy = head;
      const r = rand();
      if (r < lateness) { status = "Pending"; review = "Not submitted"; approvedBy = null; }
      else if (r < lateness * 2) { status = "Ongoing"; review = "Not submitted"; approvedBy = null; }
      else if (r < lateness * 2 + 0.05) { status = "Ongoing"; review = "Returned"; reason = "Please attach a clearer photo of the output."; approvedBy = null; }
      else if (r < lateness * 2 + 0.09) { status = "Done"; review = "Awaiting review"; approvedBy = null; }
      const id = `t${startYear}-${String(taskNo).padStart(5, "0")}`;
      const created = new Date(due.getTime() - between(3, 14) * 86400000);
      const updated = new Date(Math.min(due.getTime() + between(-2, 3) * 86400000, ye));
      taskRows.push([id, pick(TITLES[name]), cid, assignee, head, due, status, review, reason, approvedBy, review === "Not submitted" ? 0 : between(1, 3), updated]);
      auditRows.push([`audit-${id}-create`, head, "task.create", id, created]);
      if (review === "Approved") auditRows.push([`audit-${id}-review`, head, "task.review", id, updated]);
    }

    for (let e = 0; e < 20; e++) {
      eventNo++;
      const day = new Date(ys + Math.floor(((e + rand()) / 20) * (ye - ys)));
      day.setUTCHours(1, 0, 0, 0);
      const start = new Date(day.getTime());
      const end = new Date(day.getTime() + 3 * 3600000);
      const eid = `e${startYear}-${String(eventNo).padStart(4, "0")}`;
      eventRows.push([eid, `${name} meeting #${e + 1}`, cid, day, start, end, `qr-${eid}`, head, 0]);
      const monthDip = [11, 0, 4].includes(day.getUTCMonth()) ? 0.12 : 0; // exam months
      for (const m of members) {
        if (rand() < attendRate - monthDip) {
          attNo++;
          const manual = rand() < 0.12;
          attendanceRows.push([`at${startYear}-${String(attNo).padStart(6, "0")}`, eid, m,
            new Date(start.getTime() + between(0, 45) * 60000), manual ? "manual" : "QR", manual ? head : m, "accepted"]);
        }
      }
    }
  });
}

await bulk("committees", ["committee_id", "name", "description", "head_id", "color", "school_year", "revision"], committeeRows);
const headMemberships = committeeRows.map((c) => [c[0], c[3], "head"]);
const memberMemberships = membershipRows.map((m) => [m[0], m[1], "member"]);
await bulk("memberships", ["committee_id", "user_id", "role"], [...headMemberships, ...memberMemberships]);

// demo tasks / proofs / events / attendance
const demoTasks = demo.tasks.map((t) => [t.id, t.title, t.committeeId, t.assignedTo, t.assignedBy, new Date(t.dueDate), t.status, t.review,
  t.reason || null, t.approvedBy || null, t.revision, new Date(t.updatedAt)]);
const taskCols = ["task_id", "title", "committee_id", "assigned_to", "assigned_by", "due_date", "status", "review", "return_reason", "approved_by", "revision", "updated_at"];
await bulk("tasks", taskCols, [...demoTasks, ...taskRows]);
const proofs = demo.tasks.filter((t) => t.proof).map((t) => [t.id, t.proof]);
await bulk("task_proofs", ["task_id", "image_data"], proofs);

const demoEvents = demo.events.map((e) => [e.id, e.title, e.committeeId, new Date(e.date), new Date(e.start), new Date(e.end), e.qrToken, e.createdBy, 0]);
await bulk("events", ["event_id", "title", "committee_id", "event_date", "starts_at", "ends_at", "qr_token", "created_by", "revision"], [...demoEvents, ...eventRows]);
const demoAttendance = demo.attendance.map((a) => [a.id, a.eventId, a.userId, new Date(a.timeIn), a.method, a.enteredBy, a.validation]);
await bulk("attendance", ["attendance_id", "event_id", "user_id", "time_in", "method", "entered_by", "validation"], [...demoAttendance, ...attendanceRows]);
await bulk("audit_log", ["audit_id", "actor_id", "action", "target", "logged_at"], auditRows);

// the seed itself is not an audited change
await conn.query(PG ? "TRUNCATE TABLE db_change_log RESTART IDENTITY" : "TRUNCATE TABLE db_change_log");

const [counts] = await conn.query(`
  SELECT 'users' AS t, COUNT(*) AS n FROM users UNION ALL SELECT 'committees', COUNT(*) FROM committees
  UNION ALL SELECT 'memberships', COUNT(*) FROM memberships UNION ALL SELECT 'tasks', COUNT(*) FROM tasks
  UNION ALL SELECT 'task_proofs', COUNT(*) FROM task_proofs UNION ALL SELECT 'events', COUNT(*) FROM events
  UNION ALL SELECT 'attendance', COUNT(*) FROM attendance UNION ALL SELECT 'audit_log', COUNT(*) FROM audit_log`);
console.table(counts);
console.log("Total rows:", counts.reduce((a, r) => a + Number(r.n), 0));
await conn.end();
