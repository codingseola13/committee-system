// Scale-test data for the CURRENT school year (2026-2027) in committee_scale.
// 3,000 members, 30 committees (100 members each), 30 heads, 1 admin,
// ~90,000 tasks, 1,200 events, ~84,000 time-ins. Fixed random seed.
// Synthetic accounts share one precomputed password hash (demo123) to keep seeding fast.
// Run: node im-tests/seed-scale.mjs
import { createConnection, engine } from "../backend/db.mjs";
import "../backend/config.mjs";
import { hashPassword } from "../backend/auth.mjs";

const PG = engine() === "postgres";
const scaleUrl = PG ? Object.assign(new URL(process.env.LOCAL_DB_URL), { pathname: "/committee_scale" }).toString() : "";
const c = await createConnection({ url: scaleUrl, schema: "public",
  mysql: { host: "127.0.0.1", port: 3307, user: "root", database: "committee_scale", timezone: "Z" } });
await c.query("SET time_zone='+00:00'");
let s = 2026;
const rand = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rand() * a.length)];
const bulk = async (table, cols, rows) => { for (let i = 0; i < rows.length; i += 2000) await c.query(`INSERT INTO ${table} (${cols}) VALUES ?`, [rows.slice(i, i + 2000)]); };

const HASH = hashPassword("demo123");
const MEMBERS = 3000, COMMITTEES = 30, PER = MEMBERS / COMMITTEES, TASKS_EACH = 30, EVENTS_EACH = 40;
const users = [["a1", "ADM-001", "Admin User", "admin", true, HASH]];
for (let h = 1; h <= COMMITTEES; h++) users.push([`h${h}`, `FAC-${String(h).padStart(3, "0")}`, `Head ${h}`, "head", true, HASH]);
for (let m = 1; m <= MEMBERS; m++) users.push([`m${m}`, `S-${String(m).padStart(4, "0")}`, `Member ${m}`, "member", true, HASH]);
await bulk("users", "user_id,student_id,full_name,role,is_active,password_hash", users);

const committees = [], memberships = [];
for (let k = 1; k <= COMMITTEES; k++) {
  committees.push([`c${k}`, `Committee ${k}`, `Scale test committee ${k}`, `h${k}`, "#17665d", "2026-2027", 0]);
  for (let i = 1; i <= PER; i++) memberships.push([`c${k}`, `m${(k - 1) * PER + i}`]);
}
await bulk("committees", "committee_id,name,description,head_id,color,school_year,revision", committees);
await bulk("memberships", "committee_id,user_id", memberships);

const start = Date.UTC(2026, 7, 1, 1), end = Date.UTC(2027, 4, 31, 1), now = Date.UTC(2026, 11, 6, 4);
const tasks = [], events = [], att = [];
let tn = 0, en = 0, an = 0;
for (let k = 1; k <= COMMITTEES; k++) {
  for (let i = 1; i <= PER; i++) {
    const m = `m${(k - 1) * PER + i}`;
    for (let t = 0; t < TASKS_EACH; t++) {
      const due = new Date(start + rand() * (end - start));
      const past = due.getTime() < now, r = rand();
      let status = "Pending", review = "Not submitted", reason = null, appr = null;
      if (past) { if (r < 0.75) { status = "Done"; review = "Approved"; appr = `h${k}`; } else if (r < 0.85) { status = "Done"; review = "Awaiting review"; } else if (r < 0.92) { status = "Ongoing"; review = "Returned"; reason = "Please redo the photo."; } else status = "Ongoing"; }
      else if (r < 0.2) status = "Ongoing";
      tasks.push([`t${++tn}`, `Task ${tn}`, `c${k}`, m, `h${k}`, due, status, review, reason, appr, review === "Not submitted" ? 0 : 1, due]);
    }
  }
  for (let e = 0; e < EVENTS_EACH; e++) {
    const day = new Date(start + ((e + 0.5) / EVENTS_EACH) * (end - start));
    const eid = `e${++en}`;
    events.push([eid, `Committee ${k} meeting ${e + 1}`, `c${k}`, day, day, new Date(day.getTime() + 3 * 3600000), `qr-${eid}`, `h${k}`, 0]);
    if (day.getTime() < now) for (let i = 1; i <= PER; i++) if (rand() < 0.8) att.push([`at${++an}`, eid, `m${(k - 1) * PER + i}`, new Date(day.getTime() + rand() * 2700000), rand() < 0.1 ? "manual" : "QR", `h${k}`, "accepted"]);
  }
}
await bulk("tasks", "task_id,title,committee_id,assigned_to,assigned_by,due_date,status,review,return_reason,approved_by,revision,updated_at", tasks);
await bulk("events", "event_id,title,committee_id,event_date,starts_at,ends_at,qr_token,created_by,revision", events);
await bulk("attendance", "attendance_id,event_id,user_id,time_in,method,entered_by,validation", att);
await c.query(PG ? "TRUNCATE db_change_log RESTART IDENTITY" : "TRUNCATE db_change_log");
await c.query(PG ? "ANALYZE" : "ANALYZE TABLE tasks, attendance, events, memberships, users");
const [[n]] = await c.query("SELECT (SELECT COUNT(*) FROM users) AS users,(SELECT COUNT(*) FROM tasks) AS tasks,(SELECT COUNT(*) FROM events) AS events,(SELECT COUNT(*) FROM attendance) AS attendance");
console.log(n);
await c.end();
