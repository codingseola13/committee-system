// ETL: committee_db (operational) -> committee_dw (warehouse)
// Extract, transform and load run as separate steps. The load is a full refresh
// inside one transaction, so a failure leaves the previous warehouse untouched.
//
// Run:  node backend/etl.mjs            (uses the committee_etl database account)
//       node backend/etl.mjs --json out.json   (also writes a run summary file)
import { createConnection, engine } from "./db.mjs";
import { config } from "./config.mjs";
import { writeFileSync } from "node:fs";

const env = process.env;
const PG = engine() === "postgres";
// PostgreSQL: live data in schema public, warehouse in schema dw (same database).
const src = await createConnection({ url: config.etl.url, schema: "public",
  mysql: { ...config.etl.mysql, database: env.DB_NAME || "committee_db" } });
const dw = await createConnection({ url: config.etl.url, schema: "dw,public",
  mysql: { ...config.etl.mysql, database: env.DW_NAME || "committee_dw" } });
await src.query("SET time_zone = '+00:00'");
await dw.query("SET time_zone = '+00:00'");

const log = (...a) => console.log(new Date().toISOString(), ...a);
const started = new Date();
const [run] = await dw.query(`INSERT INTO etl_run_log (started_at, status) VALUES (?, 'running')${PG ? " RETURNING run_id" : ""}`, [started]);
const runId = PG ? run[0].run_id : run.insertId;
const summary = { runId, startedAt: started.toISOString() };

try {
  // ---------------- EXTRACT ----------------
  // A consistent snapshot: every SELECT below sees the same committed data.
  await src.query("SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ");
  await src.beginTransaction();
  const [users] = await src.query("SELECT user_id, student_id, full_name, role, is_active FROM users");
  const [committees] = await src.query(
    `SELECT c.committee_id, c.name, c.school_year, h.full_name AS head_name,
            (SELECT COUNT(*) FROM memberships m WHERE m.committee_id = c.committee_id AND m.role = 'member') AS member_count
       FROM committees c JOIN users h ON h.user_id = c.head_id`);
  const [memberships] = await src.query("SELECT committee_id, user_id FROM memberships WHERE role = 'member'");
  const [tasks] = await src.query(
    "SELECT task_id, committee_id, assigned_to, due_date, status, review FROM tasks");
  const [events] = await src.query("SELECT event_id, title, committee_id, starts_at, ends_at FROM events");
  const [attendance] = await src.query(
    "SELECT event_id, user_id, time_in, method, validation FROM attendance");
  await src.commit();
  log(`Extract: ${tasks.length} tasks, ${attendance.length} attendance rows, ${events.length} events`);
  Object.assign(summary, {
    extracted: { users: users.length, committees: committees.length, tasks: tasks.length,
      events: events.length, attendance: attendance.length, memberships: memberships.length },
  });

  // ---------------- TRANSFORM ----------------
  const MANILA = 8 * 3600_000;
  const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August",
    "September", "October", "November", "December"];
  const manila = (d) => new Date(new Date(d).getTime() + MANILA); // shift, then read UTC parts
  const dateKey = (d) => {
    const m = manila(d);
    return m.getUTCFullYear() * 10000 + (m.getUTCMonth() + 1) * 100 + m.getUTCDate();
  };
  const dates = new Map();
  const addDate = (d) => {
    const key = dateKey(d);
    if (!dates.has(key)) {
      const m = manila(d);
      const y = m.getUTCFullYear(), mo = m.getUTCMonth();
      const syStart = mo >= 7 ? y : y - 1;
      dates.set(key, [key, `${y}-${String(mo + 1).padStart(2, "0")}-${String(m.getUTCDate()).padStart(2, "0")}`,
        DAYS[m.getUTCDay()], mo + 1, MONTHS[mo], `${y}-${String(mo + 1).padStart(2, "0")}`,
        `${syStart}-${syStart + 1}`, mo >= 7 ? "1st semester" : mo <= 4 ? "2nd semester" : "Summer",
        [0, 6].includes(m.getUTCDay()) ? 1 : 0]);
    }
    return key;
  };

  const rejects = [];
  const reject = (table, id, reason) => rejects.push([runId, table, id, reason]);
  const userIds = new Set(users.map((u) => u.user_id));
  const committeeIds = new Set(committees.map((c) => c.committee_id));
  const validDate = (d) => d instanceof Date && !Number.isNaN(d.getTime());

  const now = Date.now();
  const taskFacts = [];
  for (const t of tasks) {
    if (!validDate(t.due_date)) { reject("tasks", t.task_id, "Invalid or missing due date"); continue; }
    if (!committeeIds.has(t.committee_id)) { reject("tasks", t.task_id, "Unknown committee"); continue; }
    if (!userIds.has(t.assigned_to)) { reject("tasks", t.task_id, "Unknown assignee"); continue; }
    taskFacts.push({ ...t, dateKey: addDate(t.due_date),
      completed: t.status === "Done" ? 1 : 0, approved: t.review === "Approved" ? 1 : 0,
      overdue: t.status !== "Done" && t.due_date.getTime() < now ? 1 : 0 });
  }

  const membersOf = new Map();
  for (const m of memberships) {
    if (!membersOf.has(m.committee_id)) membersOf.set(m.committee_id, []);
    membersOf.get(m.committee_id).push(m.user_id);
  }
  const attended = new Map(attendance.filter((a) => a.validation === "accepted")
    .map((a) => [`${a.event_id}|${a.user_id}`, a]));
  const attendanceFacts = [];
  const eventRows = [];
  for (const e of events) {
    if (!validDate(e.starts_at)) { reject("events", e.event_id, "Invalid start time"); continue; }
    eventRows.push(e);
    // Events that have not started yet have no attendance to measure.
    if (e.starts_at.getTime() > now) continue;
    const key = addDate(e.starts_at);
    for (const userId of membersOf.get(e.committee_id) || []) {
      const a = attended.get(`${e.event_id}|${userId}`);
      attendanceFacts.push({ eventId: e.event_id, userId, committeeId: e.committee_id, dateKey: key,
        attended: a ? 1 : 0, manual: a?.method === "manual" ? 1 : 0,
        late: a ? Math.max(0, Math.round((a.time_in - e.starts_at) / 60000)) : null });
    }
  }
  log(`Transform: ${taskFacts.length} task facts, ${attendanceFacts.length} attendance facts, ${rejects.length} rejected`);

  // ---------------- LOAD ----------------
  await dw.beginTransaction();
  for (const t of ["fact_attendance", "fact_task", "dim_event", "dim_committee", "dim_member", "dim_date"]) {
    await dw.query(`DELETE FROM ${t}`);
  }
  // Test hook: simulate a crash in the middle of the load (used by im-tests/etl-test.mjs).
  if (env.ETL_SIMULATE_FAILURE === "1") throw new Error("Simulated failure during load (test)");
  const insert = async (table, cols, rows) => {
    for (let i = 0; i < rows.length; i += 2000) {
      await dw.query(`INSERT INTO ${table} (${cols.join(",")}) VALUES ?`, [rows.slice(i, i + 2000)]);
    }
  };
  await insert("dim_date", ["date_key", "full_date", "day_name", "month_no", "month_name", "year_month_label",
    "school_year", "semester", "is_weekend"], [...dates.values()]);
  await insert("dim_member", ["user_id", "student_id", "role", "is_active", "cohort_year"],
    users.map((u) => [u.user_id, u.student_id, u.role, u.is_active ? 1 : 0,
      /^\d{4}-/.test(u.student_id) ? Number(u.student_id.slice(0, 4)) : null]));
  await insert("dim_committee", ["committee_id", "committee_name", "school_year", "head_name", "member_count"],
    committees.map((c) => [c.committee_id, c.name, c.school_year, c.head_name, c.member_count]));
  await insert("dim_event", ["event_id", "event_title", "start_hour", "duration_minutes"],
    eventRows.map((e) => [e.event_id, e.title, manila(e.starts_at).getUTCHours(),
      Math.round((e.ends_at - e.starts_at) / 60000)]));

  // surrogate key lookups
  const keys = async (sql) => new Map((await dw.query(sql))[0].map((r) => [r.id, r.k]));
  const memberKey = await keys("SELECT user_id id, member_key k FROM dim_member");
  const committeeKey = await keys("SELECT committee_id id, committee_key k FROM dim_committee");
  const eventKey = await keys("SELECT event_id id, event_key k FROM dim_event");

  await insert("fact_task", ["task_id", "due_date_key", "committee_key", "member_key", "status", "review",
    "task_count", "is_completed", "is_approved", "is_overdue"],
    taskFacts.map((t) => [t.task_id, t.dateKey, committeeKey.get(t.committee_id), memberKey.get(t.assigned_to),
      t.status, t.review, 1, t.completed, t.approved, t.overdue]));
  await insert("fact_attendance", ["event_key", "member_key", "committee_key", "date_key", "expected_count",
    "attended", "is_manual", "minutes_late"],
    attendanceFacts.map((f) => [eventKey.get(f.eventId), memberKey.get(f.userId), committeeKey.get(f.committeeId),
      f.dateKey, 1, f.attended, f.manual, f.late]));
  if (rejects.length) await insert("etl_rejects", ["run_id", "source_table", "source_id", "reason"], rejects);
  await dw.commit();

  const finished = new Date();
  await dw.query(
    `UPDATE etl_run_log SET finished_at=?, status='success', source_tasks=?, source_attendance=?,
       facts_task=?, facts_attendance=?, rejected_rows=?, message=? WHERE run_id=?`,
    [finished, tasks.length, attendance.length, taskFacts.length, attendanceFacts.length, rejects.length,
      "Full refresh completed", runId]);
  Object.assign(summary, { status: "success", finishedAt: finished.toISOString(),
    durationMs: finished - started, factsTask: taskFacts.length, factsAttendance: attendanceFacts.length,
    dimensions: { dim_date: dates.size, dim_member: users.length, dim_committee: committees.length, dim_event: eventRows.length },
    rejected: rejects.length });
  log(`Load: done in ${finished - started} ms (run ${runId})`);
} catch (e) {
  await dw.rollback().catch(() => {});
  await src.rollback().catch(() => {});
  await dw.query("UPDATE etl_run_log SET finished_at=?, status='failed', message=? WHERE run_id=?",
    [new Date(), String(e.message).slice(0, 250), runId]);
  Object.assign(summary, { status: "failed", error: e.message });
  log("ETL failed, previous warehouse kept:", e.message);
  process.exitCode = 1;
} finally {
  const out = process.argv.indexOf("--json");
  if (out > 0) writeFileSync(process.argv[out + 1], JSON.stringify(summary, null, 2));
  await src.end();
  await dw.end();
}
