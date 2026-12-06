// TC-ETL: run the ETL twice, reconcile source vs warehouse, then prove a failed
// load leaves the previous warehouse untouched.
// Run: node im-tests/etl-test.mjs
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { connect, save, environment, root, DB, DW, NOW, PG } from "./common.mjs";

const conn = await connect();
const env = await environment(conn);
const etl = (extra = {}) => {
  const out = join(root, "evidence", PG ? (process.env.DB_TARGET === "supabase" ? "supabase" : "pg") : "", "etl", "last-run.json");
  try {
    execFileSync(process.execPath, [join(root, "backend", "etl.mjs"), "--json", out], { env: { ...process.env, ...extra }, stdio: "pipe" });
  } catch { /* a failed run still writes its summary */ }
  return JSON.parse(readFileSync(out, "utf8"));
};
save("etl/.keep", "");

const run1 = etl();
const run2 = etl();

const q = async (sql) => (await conn.query(sql))[0][0];
const now = NOW;
const checks = [];
const check = (id, rule, source, warehouse) => {
  const pass = String(source) === String(warehouse);
  checks.push({ id, rule, source, warehouse, outcome: pass ? "PASS" : "FAIL" });
};

// ETL-01 row counts
let s = await q(`SELECT COUNT(*) AS n FROM ${DB}.tasks`);
let w = await q(`SELECT COUNT(*) AS n FROM ${DW}.fact_task`);
check("ETL-01a", "Every source task has exactly one task fact", s.n, w.n);
s = await q(`SELECT COUNT(*) AS n FROM ${DB}.events e JOIN ${DB}.memberships m ON m.committee_id = e.committee_id WHERE e.starts_at <= ${now}`);
w = await q(`SELECT COUNT(*) AS n FROM ${DW}.fact_attendance`);
check("ETL-01b", "One attendance fact per expected member per started event", s.n, w.n);

// ETL-02 aggregate totals
s = await q(`SELECT SUM(CASE WHEN status='Done' THEN 1 ELSE 0 END) AS done, SUM(CASE WHEN review='Approved' THEN 1 ELSE 0 END) AS approved, SUM(CASE WHEN review='Awaiting review' THEN 1 ELSE 0 END) AS awaiting FROM ${DB}.tasks`);
w = await q(`SELECT SUM(is_completed) AS done, SUM(is_approved) AS approved, SUM(CASE WHEN review='Awaiting review' THEN 1 ELSE 0 END) AS awaiting FROM ${DW}.fact_task`);
check("ETL-02a", "Completed tasks (Done) total", s.done, w.done);
check("ETL-02b", "Approved tasks total", s.approved, w.approved);
check("ETL-02c", "Awaiting-review total", s.awaiting, w.awaiting);
s = await q(`SELECT COUNT(*) AS n FROM ${DB}.attendance a JOIN ${DB}.events e ON e.event_id=a.event_id
             JOIN ${DB}.memberships m ON m.committee_id=e.committee_id AND m.user_id=a.user_id
            WHERE a.validation='accepted' AND e.starts_at <= ${now}`);
w = await q(`SELECT SUM(attended) AS n FROM ${DW}.fact_attendance`);
check("ETL-02d", "Accepted time-ins total (members only)", s.n, w.n);
s = await q(`SELECT SUM(CASE WHEN method='manual' THEN 1 ELSE 0 END) AS n FROM ${DB}.attendance a JOIN ${DB}.events e ON e.event_id=a.event_id JOIN ${DB}.memberships m ON m.committee_id=e.committee_id AND m.user_id=a.user_id WHERE a.validation='accepted'`);
w = await q(`SELECT SUM(is_manual) n FROM ${DW}.fact_attendance`);
check("ETL-02e", "Manual time-ins total", s.n, w.n);

// ETL-03 duplicates and nulls
w = await q(`SELECT COUNT(*) - COUNT(DISTINCT task_id) AS n FROM ${DW}.fact_task`);
check("ETL-03a", "Duplicate task facts", 0, w.n);
w = await q(`SELECT SUM(CASE WHEN due_date_key IS NULL OR committee_key IS NULL OR member_key IS NULL THEN 1 ELSE 0 END) AS n FROM ${DW}.fact_task`);
check("ETL-03b", "Task facts with a missing dimension key", 0, w.n ?? 0);
w = await q(`SELECT COUNT(*) AS n FROM ${DW}.fact_task f LEFT JOIN ${DW}.dim_committee c ON c.committee_key=f.committee_key WHERE c.committee_key IS NULL`);
check("ETL-03c", "Task facts pointing to a missing committee", 0, w.n);
check("ETL-03d", "Repeat run produces the same fact counts", `${run1.factsTask}/${run1.factsAttendance}`, `${run2.factsTask}/${run2.factsAttendance}`);

// failure test
const beforeFail = await q(`SELECT COUNT(*) AS t, (SELECT COUNT(*) FROM ${DW}.fact_attendance) AS a FROM ${DW}.fact_task`);
const failed = etl({ ETL_SIMULATE_FAILURE: "1" });
const afterFail = await q(`SELECT COUNT(*) AS t, (SELECT COUNT(*) FROM ${DW}.fact_attendance) AS a FROM ${DW}.fact_task`);
const [log] = await conn.query(`SELECT run_id, started_at, finished_at, status, facts_task, facts_attendance, rejected_rows, message FROM ${DW}.etl_run_log ORDER BY run_id DESC LIMIT 3`);
check("ETL-04", "Failed load keeps the previous warehouse", `${beforeFail.t}/${beforeFail.a}`, `${afterFail.t}/${afterFail.a}`);

// final good run so the dashboard reads a successful refresh
const finalRun = etl();

const passed = checks.filter((c) => c.outcome === "PASS").length;
save("etl/etl-results.json", { test: "TC-ETL", environment: env, run1, run2, failedRun: failed, finalRun, checks, passed, total: checks.length, runLog: log });
console.table(checks);
console.log(`${passed}/${checks.length} passed. Run 1: ${run1.durationMs} ms, run 2: ${run2.durationMs} ms, failed run status: ${failed.status}`);
await conn.end();
