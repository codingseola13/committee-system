// TC-DR-01: full backup, simulated database loss, restore, verification.
// 1) checksum every table  2) mysqldump with the read-only backup account
// 3) one write AFTER the backup (to measure data loss)  4) DROP DATABASE
// 5) restore from the dump  6) compare checksums, confirm the app works again.
// Needs the API running. Run: node im-tests/dr-test.mjs
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { connect, save, environment, root, apiCall, login } from "./common.mjs";

const BIN = process.env.MARIADB_BIN || "C:/xampp/mysql/bin";
const TABLES = ["users", "committees", "memberships", "tasks", "task_proofs", "events", "attendance", "audit_log", "flags", "processed_operations"];
const dumpFile = join(root, "evidence", "recovery", "committee_db_backup.sql");

const admin = await connect();
const env = await environment(admin);

async function snapshot(conn) {
  const out = {};
  for (const t of TABLES) {
    const [[c]] = await conn.query(`SELECT COUNT(*) n FROM committee_db.${t}`);
    const [[k]] = await conn.query(`CHECKSUM TABLE committee_db.${t}`);
    out[t] = { rows: Number(c.n), checksum: String(k.Checksum) };
  }
  return out;
}

const before = await snapshot(admin);
save("recovery/.keep", "");

// --- backup ---
const t0 = performance.now();
execFileSync(join(BIN, "mysqldump.exe"), [
  "-h127.0.0.1", "-P3307", "-ucommittee_backup", "-pbackup_demo_2026",
  "--single-transaction", "--routines", "--triggers", "--databases", "committee_db",
  `--result-file=${dumpFile}`,
], { stdio: ["ignore", "ignore", "pipe"] });
const backupMs = performance.now() - t0;
const backupDone = new Date();
const sha256 = createHash("sha256").update(readFileSync(dumpFile)).digest("hex");
const sizeKB = Math.round(statSync(dumpFile).size / 1024);
console.log(`Backup: ${Math.round(backupMs)} ms, ${sizeKB} KB, sha256 ${sha256.slice(0, 16)}…`);

// --- a change made after the backup (this one will be lost) ---
await admin.query(`INSERT INTO committee_db.tasks (task_id,title,committee_id,assigned_to,assigned_by,due_date)
  VALUES ('t-after-backup','Change made after the backup','c1','m2','h1', UTC_TIMESTAMP() + INTERVAL 3 DAY)`);

// --- disaster ---
const failureAt = new Date();
await admin.query("DROP DATABASE committee_db");
const down = await apiCall("/api/health");
console.log("After DROP DATABASE, API health:", down.status);

// --- restore ---
const t1 = performance.now();
execFileSync(join(BIN, "mysql.exe"), ["-h127.0.0.1", "-P3307", "-uroot"], { input: readFileSync(dumpFile), stdio: ["pipe", "ignore", "pipe"] });
const restoreMs = performance.now() - t1;

// --- verify ---
const afterRestore = await snapshot(admin);
const mismatches = TABLES.filter((t) => before[t].checksum !== afterRestore[t].checksum || before[t].rows !== afterRestore[t].rows);
const [[lost]] = await admin.query("SELECT COUNT(*) n FROM committee_db.tasks WHERE task_id='t-after-backup'");
const [routines] = await admin.query("SELECT ROUTINE_NAME FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA='committee_db'");
const [triggers] = await admin.query("SELECT TRIGGER_NAME FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA='committee_db'");
const up = await apiCall("/api/health");
const session = await login("FAC-001");
const serviceBack = new Date();
const appOk = up.status === 200 && Array.isArray(session.data?.tasks);

const result = {
  test: "TC-DR-01", environment: env,
  backup: { tool: "mysqldump --single-transaction --routines --triggers (account committee_backup)", file: "evidence/recovery/committee_db_backup.sql", sizeKB, sha256, durationMs: Math.round(backupMs), completedAt: backupDone.toISOString() },
  failure: { action: "DROP DATABASE committee_db (as root)", at: failureAt.toISOString(), apiHealthDuringOutage: down.status },
  restore: { command: "mysql -uroot < committee_db_backup.sql", durationMs: Math.round(restoreMs), routinesRestored: routines.map((r) => r.ROUTINE_NAME), triggersRestored: triggers.map((t) => t.TRIGGER_NAME) },
  verification: { tablesChecked: TABLES.length, checksumMismatches: mismatches, apiHealthAfter: up.status, headCanSignInAndRead: appOk, visibleTasksForHead: session.data?.tasks?.length },
  dataLoss: { writesAfterBackup: 1, lostRows: lost.n === 0 ? 1 : 0, lossWindowMs: failureAt - backupDone },
  outage: { from: failureAt.toISOString(), to: serviceBack.toISOString(), measuredMs: serviceBack - failureAt },
  tablesBefore: before, tablesAfter: afterRestore,
  status: mismatches.length === 0 && appOk ? "PASS" : "FAIL",
};
save("recovery/dr-results.json", result);
console.log(JSON.stringify({ restoreMs: result.restore.durationMs, outageMs: result.outage.measuredMs, mismatches, lostRows: result.dataLoss.lostRows, appOk, status: result.status }, null, 1));
await admin.end();
