// TC-TECH-01: emerging technology prototype — MariaDB in-memory (MEMORY engine) tables
// as a cache for dashboard queries, compared with the normal disk-based InnoDB table.
// Run: node im-tests/memory-engine-test.mjs
import { spawn, execFileSync } from "node:child_process";
import { join } from "node:path";
import mysql from "mysql2/promise";
import { save, environment, median } from "./common.mjs";

const BIN = process.env.MARIADB_BIN || "C:/xampp/mysql/bin";
const open = () => mysql.createConnection({ host: "127.0.0.1", port: 3307, user: "root", database: "committee_dw", timezone: "Z" });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let conn = await open();
const env = await environment(conn);
const RUNS = 50;

// same rows, two storage engines
await conn.query("DROP TABLE IF EXISTS lab_fact_task_innodb, lab_fact_task_memory");
await conn.query("CREATE TABLE lab_fact_task_innodb ENGINE=InnoDB AS SELECT task_key, committee_key, due_date_key, status, review, is_overdue FROM fact_task");
await conn.query("CREATE TABLE lab_fact_task_memory ENGINE=MEMORY AS SELECT task_key, committee_key, due_date_key, status, review, is_overdue FROM fact_task");
for (const t of ["lab_fact_task_innodb", "lab_fact_task_memory"]) {
  await conn.query(`ALTER TABLE ${t} ADD PRIMARY KEY (task_key), ADD INDEX ix_c (committee_key)`);
}
const [[rows]] = await conn.query("SELECT COUNT(*) n FROM lab_fact_task_memory");

const workload = (t) => `SELECT SQL_NO_CACHE committee_key, SUM(is_overdue) overdue, SUM(review='Awaiting review') awaiting,
  SUM(status='Done') done FROM ${t} GROUP BY committee_key ORDER BY committee_key`;

async function measure(sql) {
  for (let i = 0; i < 5; i++) await conn.query(sql);
  const ms = [];
  let last;
  for (let i = 0; i < RUNS; i++) {
    const t0 = performance.now();
    [last] = await conn.query(sql);
    ms.push(performance.now() - t0);
  }
  return { median: Math.round(median(ms) * 1000) / 1000, min: Math.round(Math.min(...ms) * 1000) / 1000, max: Math.round(Math.max(...ms) * 1000) / 1000, result: JSON.stringify(last) };
}

const innodb = await measure(workload("lab_fact_task_innodb"));
const memory = await measure(workload("lab_fact_task_memory"));
const sameResult = innodb.result === memory.result;

// write test: 2,000-row insert into each engine
async function insertCost(t) {
  const data = Array.from({ length: 2000 }, (_, i) => [900000 + i, 1, 20250101, "Pending", "Not submitted", 0]);
  const ms = [];
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    await conn.query(`INSERT INTO ${t} (task_key, committee_key, due_date_key, status, review, is_overdue) VALUES ?`, [data]);
    ms.push(performance.now() - t0);
    await conn.query(`DELETE FROM ${t} WHERE task_key >= 900000`);
  }
  return Math.round(median(ms) * 100) / 100;
}
const insertInnodb = await insertCost("lab_fact_task_innodb");
const insertMemory = await insertCost("lab_fact_task_memory");

const [[mem]] = await conn.query(`SELECT ROUND((data_length+index_length)/1024/1024,2) mb FROM information_schema.tables WHERE table_schema='committee_dw' AND table_name='lab_fact_task_memory'`);
const [[disk]] = await conn.query(`SELECT ROUND((data_length+index_length)/1024/1024,2) mb FROM information_schema.tables WHERE table_schema='committee_dw' AND table_name='lab_fact_task_innodb'`);

// durability: restart the server and count the rows again
execFileSync(join(BIN, "mysqladmin.exe"), ["-uroot", "-h127.0.0.1", "-P3307", "shutdown"]);
await conn.end().catch(() => {});
await wait(1500);
const child = spawn(join(BIN, "mysqld.exe"), ["--defaults-file=C:/xampp/mysql/bin/my.ini", "--standalone"], { detached: true, stdio: "ignore" });
child.unref();
for (let i = 0; i < 60; i++) { try { conn = await open(); break; } catch { await wait(500); } }
const [[afterMem]] = await conn.query("SELECT COUNT(*) n FROM lab_fact_task_memory");
const [[afterDisk]] = await conn.query("SELECT COUNT(*) n FROM lab_fact_task_innodb");

const improvement = Math.round(((innodb.median - memory.median) / innodb.median) * 1000) / 10;
const result = {
  test: "TC-TECH-01", technology: "MariaDB 10.4.32 MEMORY storage engine (in-memory tables)", environment: env,
  problem: "The admin analytics dashboard re-runs the same backlog aggregation on every visit and every filter change.",
  setup: { rows: Number(rows.n), workload: workload("<table>").replace(/\s+/g, " "), runs: RUNS, warmup: 5 },
  baseline: { engine: "InnoDB (disk-based, default)", ...innodb, result: undefined, sizeMB: Number(disk.mb) },
  prototype: { engine: "MEMORY", ...memory, result: undefined, sizeMB: Number(mem.mb) },
  readImprovementPct: improvement, sameResult,
  insert2000RowsMedianMs: { innodb: insertInnodb, memory: insertMemory },
  afterServerRestart: { memoryRows: Number(afterMem.n), innodbRows: Number(afterDisk.n) },
};
save("emerging/memory-engine-results.json", result);
console.log(JSON.stringify({ rows: rows.n, innodbMs: innodb.median, memoryMs: memory.median, improvement, sameResult, insertInnodb, insertMemory, sizeMB: [disk.mb, mem.mb], afterRestart: result.afterServerRestart }, null, 1));
await conn.end();
process.exit(0);
