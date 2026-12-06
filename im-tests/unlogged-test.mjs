// TC-TECH-01 (PostgreSQL): UNLOGGED tables as fast, disposable staging/cache for the ETL
// and dashboard, compared with a normal (logged) table. Unlogged tables skip the
// write-ahead log: writes are faster, but PostgreSQL empties them after a crash and
// they are not copied to replicas. Run: node im-tests/unlogged-test.mjs
import { connect, save, environment, median } from "./common.mjs";

const c = await connect();
const env = await environment(c);
const RUNS = 7;
await c.query("DROP TABLE IF EXISTS dw.lab_logged, dw.lab_unlogged");
const cols = "task_key int PRIMARY KEY, committee_key int, due_date_key int, status varchar(10), review varchar(20), is_overdue smallint";
await c.query(`CREATE TABLE dw.lab_logged (${cols})`);
await c.query(`CREATE UNLOGGED TABLE dw.lab_unlogged (${cols})`);
const [[{ n }]] = await c.query("SELECT COUNT(*) AS n FROM dw.fact_task");

// Write test: reload all task facts (what a full ETL refresh does), then truncate.
async function load(table) {
  const ms = [];
  for (let i = 0; i < RUNS; i++) {
    await c.query(`TRUNCATE dw.${table}`);
    const t0 = performance.now();
    await c.query(`INSERT INTO dw.${table} SELECT task_key, committee_key, due_date_key, status, review, is_overdue FROM dw.fact_task`);
    ms.push(performance.now() - t0);
  }
  return Math.round(median(ms) * 100) / 100;
}
const loadLogged = await load("lab_logged");
const loadUnlogged = await load("lab_unlogged");
await c.query("ANALYZE dw.lab_logged, dw.lab_unlogged");

// Read test: the dashboard backlog aggregation.
async function read(table) {
  const sql = `SELECT committee_key, SUM(is_overdue) AS overdue, SUM(CASE WHEN review='Awaiting review' THEN 1 ELSE 0 END) AS awaiting
                 FROM dw.${table} GROUP BY committee_key ORDER BY committee_key`;
  for (let i = 0; i < 5; i++) await c.query(sql);
  const ms = []; let last;
  for (let i = 0; i < 50; i++) { const t0 = performance.now(); [last] = await c.query(sql); ms.push(performance.now() - t0); }
  return { median: Math.round(median(ms) * 1000) / 1000, result: JSON.stringify(last) };
}
const rl = await read("lab_logged"), ru = await read("lab_unlogged");
const [[wal]] = await c.query("SELECT relpersistence FROM pg_class WHERE relname = 'lab_unlogged'");

const result = {
  test: "TC-TECH-01 (PostgreSQL UNLOGGED tables)", environment: env,
  problem: "The ETL rebuilds warehouse tables on every refresh. Writing them through the write-ahead log costs time, even though they can always be rebuilt from the live data.",
  rows: Number(n),
  load: { loggedMedianMs: loadLogged, unloggedMedianMs: loadUnlogged, improvementPct: Math.round(((loadLogged - loadUnlogged) / loadLogged) * 1000) / 10, runs: RUNS },
  read: { loggedMedianMs: rl.median, unloggedMedianMs: ru.median, sameResult: rl.result === ru.result, runs: 50 },
  persistence: { unloggedRelpersistence: wal.relpersistence, meaning: "'u' = unlogged: emptied by PostgreSQL after a crash or unclean shutdown, and not replicated" },
  conclusion: "Use unlogged tables only for data that can be rebuilt (ETL staging, dashboard cache). Keep live data and the published warehouse logged.",
};
save("emerging/unlogged-results.json", result);
console.log(JSON.stringify({ rows: n, load: result.load, read: result.read }, null, 1));
await c.query("DROP TABLE IF EXISTS dw.lab_logged, dw.lab_unlogged");
await c.end();
