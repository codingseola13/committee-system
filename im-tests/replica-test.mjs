// TC-DIST-01..03 and TC-DR-02/03: primary (3307) -> replica (3308) replication.
// Run: node im-tests/replica-test.mjs   (replica must be set up first)
import { spawn, execFileSync } from "node:child_process";
import mysql from "mysql2/promise";
import { join } from "node:path";
import { save, environment, median } from "./common.mjs";

const BIN = process.env.MARIADB_BIN || "C:/xampp/mysql/bin";
const open = (port, user = "root", password = "", database = "committee_db") =>
  mysql.createConnection({ host: "127.0.0.1", port, user, password, database, timezone: "Z" });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const record = (id, method, expected, observed, pass) => {
  results.push({ id, method, expected, observed, status: pass ? "PASS" : "FAIL" });
  console.log(`${pass ? "PASS" : "FAIL"}  ${id}  ${observed}`);
};

let primary = await open(3307);
let replica = await open(3308);
const env = await environment(primary);

async function checksums(conn) {
  const out = {};
  for (const t of ["committee_db.tasks", "committee_db.attendance", "committee_db.users", "committee_db.audit_log", "committee_dw.fact_task"]) {
    const [[r]] = await conn.query(`CHECKSUM TABLE ${t}`);
    out[t] = String(r.Checksum);
  }
  return out;
}
async function status() {
  const [[s]] = await replica.query("SHOW SLAVE STATUS");
  return { io: s.Slave_IO_Running, sql: s.Slave_SQL_Running, behind: s.Seconds_Behind_Master, error: s.Last_Error || s.Last_IO_Error };
}
async function waitForCount(where, expected, timeoutMs = 30000) {
  const t0 = performance.now();
  while (performance.now() - t0 < timeoutMs) {
    const [[r]] = await replica.query(`SELECT COUNT(*) n FROM tasks WHERE ${where}`);
    if (Number(r.n) === expected) return performance.now() - t0;
    await wait(5);
  }
  return null;
}

// ---------- TC-DIST-01: connectivity and consistency ----------
const st = await status();
const p1 = await checksums(primary), r1 = await checksums(replica);
const same1 = Object.keys(p1).every((k) => p1[k] === r1[k]);
record("TC-DIST-01", "SHOW SLAVE STATUS + CHECKSUM TABLE on 5 tables (both servers)", "Replication threads running; checksums equal",
  `IO=${st.io}, SQL=${st.sql}, behind=${st.behind}s; ${same1 ? "all 5 checksums equal" : "checksums differ"}`, st.io === "Yes" && st.sql === "Yes" && same1);

// ---------- TC-DIST-02: lag under load ----------
const single = [];
for (let i = 0; i < 20; i++) {
  await primary.query(`INSERT INTO tasks (task_id,title,committee_id,assigned_to,assigned_by,due_date) VALUES (?, 'Replication probe', 'c2025-1', 's0161', 'h1', '2026-01-15 01:00:00')`, [`repl-one-${i}`]);
  single.push(await waitForCount(`task_id='repl-one-${i}'`, 1));
}
const burstRows = Array.from({ length: 1000 }, (_, i) => [`repl-burst-${i}`, "Replication burst", "c2025-1", "s0161", "h1", new Date(Date.UTC(2026, 0, 1 + (i % 120)))]);
const tb = performance.now();
await primary.query("INSERT INTO tasks (task_id,title,committee_id,assigned_to,assigned_by,due_date) VALUES ?", [burstRows]);
const primaryWriteMs = performance.now() - tb;
const burstLag = await waitForCount("task_id LIKE 'repl-burst-%'", 1000);
record("TC-DIST-02", "20 single-row inserts, then one 1,000-row insert on the primary", "Rows appear on the replica within 5 s",
  `single-row lag median ${median(single).toFixed(1)} ms (max ${Math.max(...single).toFixed(1)} ms); 1,000-row burst visible after ${burstLag?.toFixed(1)} ms`,
  burstLag !== null && burstLag < 5000);

// read-only protection on the replica
const replicaApp = await open(3308, "committee_app", "app_demo_2026");
let roError = "";
try { await replicaApp.query("UPDATE tasks SET title='x' WHERE task_id='t1'"); } catch (e) { roError = `${e.errno} ${e.sqlMessage}`; }
await replicaApp.end();

// ---------- TC-DIST-03 / TC-DR-02: primary goes down ----------
const [[before]] = await replica.query("SELECT COUNT(*) n FROM tasks");
const stopAt = new Date();
execFileSync(join(BIN, "mysqladmin.exe"), ["-uroot", "-h127.0.0.1", "-P3307", "shutdown"]);
await primary.end().catch(() => {});
await wait(1500);
let primaryReachable = true;
try { const c = await open(3307); await c.end(); } catch { primaryReachable = false; }
const reportOnReplica = await open(3308, "committee_report", "report_demo_2026", "committee_dw");
const [[dwRead]] = await reportOnReplica.query("SELECT COUNT(*) n FROM fact_task");
await reportOnReplica.end();
const [[readDuring]] = await replica.query("SELECT COUNT(*) n FROM tasks");
const stDown = await status();
record("TC-DIST-03", "Shut down the primary; read from the replica", "Primary unreachable; replica still serves reads; writes refused",
  `primary reachable=${primaryReachable}; replica tasks=${readDuring.n}, warehouse facts=${dwRead.n}; IO thread=${stDown.io}; write as committee_app -> ${roError}`,
  !primaryReachable && Number(readDuring.n) === Number(before.n) && roError.startsWith("1290"));

// ---------- restart primary; replica reconnects and catches up (TC-DR-03) ----------
const child = spawn(join(BIN, "mysqld.exe"), ["--defaults-file=C:/xampp/mysql/bin/my.ini", "--standalone"], { detached: true, stdio: "ignore" });
child.unref();
for (let i = 0; i < 60; i++) {
  try { primary = await open(3307); break; } catch { await wait(500); }
}
const restartedAt = new Date();
await primary.query("DELETE FROM tasks WHERE task_id LIKE 'repl-%'");
const caughtUp = await waitForCount("task_id LIKE 'repl-%'", 0, 60000);
const p2 = await checksums(primary), r2 = await checksums(replica);
const same2 = Object.keys(p2).every((k) => p2[k] === r2[k]);
const stUp = await status();
record("TC-DR-03", "Restart primary, delete the 1,020 test rows, compare checksums", "Replica reconnects, applies the delete, checksums equal",
  `IO=${stUp.io}, SQL=${stUp.sql}; delete visible after ${caughtUp?.toFixed(0)} ms; ${same2 ? "all 5 checksums equal" : "checksums differ"}`,
  stUp.io === "Yes" && caughtUp !== null && same2);

save("distributed/replica-results.json", {
  test: "TC-DIST / TC-DR-02,03", environment: env,
  topology: { primary: "MariaDB 10.4.32 port 3307 (XAMPP), log-bin, server-id 1", replica: "MariaDB 10.4.32 port 3308, server-id 2, read_only=1, replicate_wild_do_table=committee_db.%, committee_dw.%", mode: "asynchronous binlog replication (ROW format)" },
  singleRowLagMs: single.map((x) => Math.round(x * 10) / 10), burst: { rows: 1000, primaryWriteMs: Math.round(primaryWriteMs), replicaVisibleAfterMs: Math.round(burstLag) },
  outage: { primaryStoppedAt: stopAt.toISOString(), primaryRestartedAt: restartedAt.toISOString(), writeUnavailableMs: restartedAt - stopAt },
  checksumsBefore: { primary: p1, replica: r1 }, checksumsAfter: { primary: p2, replica: r2 },
  results,
});
console.log(`${results.filter((r) => r.status === "PASS").length}/${results.length} passed`);
await primary.end(); await replica.end();
process.exit(0);
