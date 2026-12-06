// TC-DR-01 (PostgreSQL): backup with pg_dump, one write after the backup,
// DROP DATABASE, restore with pg_restore, verify every table and the app.
// Needs the API running. Run: node im-tests/dr-test-pg.mjs
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, statSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { save, environment, root, apiCall, login, connect } from "./common.mjs";

const BIN = process.env.PG_BIN || "C:/Program Files/PostgreSQL/16/bin";
const TABLES = ["users", "committees", "memberships", "tasks", "task_proofs", "events", "attendance",
  "audit_log", "flags", "processed_operations", "dw.fact_task", "dw.fact_attendance"];
const backupUrl = process.env.LOCAL_BACKUP_DB_URL;
const ownerUrl = new URL(process.env.LOCAL_DB_URL);
const dir = join(root, "evidence", "pg", "recovery");
mkdirSync(dir, { recursive: true });
const dumpFile = join(dir, "committee_backup.dump");

const db = await connect();
const env = await environment(db);
// Row-level fingerprint of each table (PostgreSQL has no CHECKSUM TABLE).
async function snapshot(c) {
  const out = {};
  for (const t of TABLES) {
    const [[r]] = await c.query(`SELECT COUNT(*) AS n, md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) AS h FROM ${t} x`);
    out[t] = { rows: Number(r.n), checksum: r.h };
  }
  return out;
}
const before = await snapshot(db);
await db.end();

// backup as the read-only backup account (RLS policy lets it read every row)
const t0 = performance.now();
execFileSync(join(BIN, "pg_dump.exe"), ["--format=custom", "--enable-row-security", `--file=${dumpFile}`, `--dbname=${backupUrl}`], { stdio: ["ignore", "ignore", "pipe"] });
const backupMs = performance.now() - t0;
const backupDone = new Date();
const sha256 = createHash("sha256").update(readFileSync(dumpFile)).digest("hex");
const sizeKB = Math.round(statSync(dumpFile).size / 1024);
console.log(`Backup: ${Math.round(backupMs)} ms, ${sizeKB} KB`);

// a change after the backup (will be lost)
let c = await connect();
await c.query(`INSERT INTO tasks (task_id,title,committee_id,assigned_to,assigned_by,due_date)
  VALUES ('t-after-backup','Change made after the backup','c1','m2','h1', now() + interval '3 days')`);
await c.end();

// disaster: drop the whole database (as owner, from the maintenance database)
const admin = new pg.Client({ connectionString: Object.assign(new URL(ownerUrl), { pathname: "/postgres" }).toString() });
await admin.connect();
const failureAt = new Date();
await admin.query("DROP DATABASE committee WITH (FORCE)");
const down = await apiCall("/api/health");
console.log("After DROP DATABASE, API health:", down.status);

// restore
const t1 = performance.now();
await admin.query("CREATE DATABASE committee");
execFileSync(join(BIN, "pg_restore.exe"), ["--exit-on-error", `--dbname=${ownerUrl.toString()}`, dumpFile], { stdio: ["ignore", "ignore", "pipe"] });
const restoreMs = performance.now() - t1;
await admin.end();

c = await connect();
const afterRestore = await snapshot(c);
const mismatches = TABLES.filter((t) => before[t].checksum !== afterRestore[t].checksum || before[t].rows !== afterRestore[t].rows);
const [[lost]] = await c.query("SELECT COUNT(*) AS n FROM tasks WHERE task_id = 't-after-backup'");
const [fns] = await c.query("SELECT proname FROM pg_proc WHERE proname LIKE 'sp_%' OR proname LIKE 'log_%' ORDER BY 1");
const [[pol]] = await c.query("SELECT COUNT(*) AS n FROM pg_policies");
await c.end();
let up = { status: 0 };
for (let i = 0; i < 20 && up.status !== 200; i++) { up = await apiCall("/api/health"); if (up.status !== 200) await new Promise((r) => setTimeout(r, 250)); }
const session = await login("FAC-001");
const serviceBack = new Date();
const appOk = up.status === 200 && Array.isArray(session.data?.tasks);

const result = {
  test: "TC-DR-01 (PostgreSQL)", environment: env,
  backup: { tool: "pg_dump --format=custom --enable-row-security (account committee_backup)", file: "evidence/pg/recovery/committee_backup.dump", sizeKB, sha256, durationMs: Math.round(backupMs), completedAt: backupDone.toISOString() },
  failure: { action: "DROP DATABASE committee WITH (FORCE)", at: failureAt.toISOString(), apiHealthDuringOutage: down.status },
  restore: { command: "CREATE DATABASE committee; pg_restore committee_backup.dump", durationMs: Math.round(restoreMs), functionsRestored: fns.map((f) => f.proname), rlsPoliciesRestored: Number(pol.n) },
  verification: { tablesChecked: TABLES.length, checksumMismatches: mismatches, apiHealthAfter: up.status, headCanSignInAndRead: appOk },
  dataLoss: { writesAfterBackup: 1, lostRows: Number(lost.n) === 0 ? 1 : 0, lossWindowMs: failureAt - backupDone },
  outage: { from: failureAt.toISOString(), to: serviceBack.toISOString(), measuredMs: serviceBack - failureAt },
  tablesBefore: before, tablesAfter: afterRestore,
  status: mismatches.length === 0 && appOk ? "PASS" : "FAIL",
};
save("recovery/dr-results.json", result);
console.log(JSON.stringify({ restoreMs: result.restore.durationMs, outageMs: result.outage.measuredMs, mismatches, lostRows: result.dataLoss.lostRows, functions: fns.length, policies: Number(pol.n), appOk, status: result.status }));
