// TC-PERF: three real queries, measured before and after the optimization indexes.
// Same data, same SQL, same parameters. 3 warm-up runs, then 30 timed runs each.
// Run: node im-tests/perf-test.mjs
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { connect, save, environment, median, root, PG } from "./common.mjs";

const conn = await connect();
// PostgreSQL has no query cache, so SQL_NO_CACHE is a MariaDB-only hint.
const sqlFor = (q) => (PG ? q.sql.replace("SQL_NO_CACHE ", "") : q.sql);
const RUNS = 30, WARMUP = 3;

const queries = [
  {
    id: "Q-01",
    purpose: "Overdue work list: unfinished tasks past their deadline, oldest first (admin monitoring)",
    sql: `SELECT SQL_NO_CACHE task_id, title, committee_id, assigned_to, due_date
            FROM tasks
           WHERE due_date < ? AND status IN ('Pending','Ongoing')
           ORDER BY due_date, task_id
           LIMIT 50`,
    params: ["2026-06-01 00:00:00"],
  },
  {
    id: "Q-02",
    purpose: "Committee backlog: one committee's pending tasks due before a date (head view)",
    sql: `SELECT SQL_NO_CACHE task_id, title, assigned_to, due_date
            FROM tasks
           WHERE committee_id = ? AND status = ? AND due_date < ?
           ORDER BY due_date, task_id`,
    params: ["c2025-8", "Pending", "2026-03-01 00:00:00"],
  },
  {
    id: "Q-03",
    purpose: "Review queue: submissions still awaiting review, counted per committee (dashboard)",
    sql: `SELECT SQL_NO_CACHE c.name, c.school_year, COUNT(*) AS awaiting
            FROM tasks t JOIN committees c ON c.committee_id = t.committee_id
           WHERE t.review = ?
           GROUP BY c.committee_id, c.name, c.school_year
           ORDER BY awaiting DESC, c.name, c.school_year`,
    params: ["Awaiting review"],
  },
];

const INDEXES = ["ix_tasks_due", "ix_tasks_due_status", "ix_tasks_committee_status_due", "ix_tasks_review_committee"];

async function dropIndexes() {
  if (PG) {
    for (const ix of INDEXES) await conn.query(`DROP INDEX IF EXISTS ${ix}`);
    await conn.query("ANALYZE tasks");
    return;
  }
  const [rows] = await conn.query("SHOW INDEX FROM tasks");
  const have = new Set(rows.map((r) => r.Key_name));
  // InnoDB drops the automatic foreign-key index once a composite index covers it;
  // put it back first so the baseline always has the plain FK indexes.
  if (!have.has("fk_tasks_committee")) await conn.query("CREATE INDEX fk_tasks_committee ON tasks (committee_id)");
  for (const ix of INDEXES) if (have.has(ix)) await conn.query(`DROP INDEX ${ix} ON tasks`);
  await conn.query("ANALYZE TABLE tasks");
}

async function plan(q) {
  if (PG) {
    const [rows] = await conn.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT) ${sqlFor(q)}`, q.params);
    const lines = rows.map((r) => r["QUERY PLAN"]);
    return { explain: lines.map((l) => ({ table: "", type: l })), text: lines };
  }
  const [explain] = await conn.query(`EXPLAIN ${q.sql.replace("SQL_NO_CACHE ", "")}`, q.params);
  const [analyze] = await conn.query(`ANALYZE FORMAT=JSON ${q.sql.replace("SQL_NO_CACHE ", "")}`, q.params);
  return { explain, analyze: JSON.parse(Object.values(analyze[0])[0]) };
}

async function time(q) {
  for (let i = 0; i < WARMUP; i++) await conn.query(sqlFor(q), q.params);
  const ms = [];
  let hash = "";
  for (let i = 0; i < RUNS; i++) {
    const t0 = performance.now();
    const [rows] = await conn.query(sqlFor(q), q.params);
    ms.push(performance.now() - t0);
    hash = createHash("sha256").update(JSON.stringify(rows)).digest("hex").slice(0, 16);
    if (i === 0) q.rows = rows.length;
  }
  return { ms: ms.map((x) => Math.round(x * 1000) / 1000), median: Math.round(median(ms) * 1000) / 1000, hash };
}

// Write cost: insert 2,000 tasks inside a transaction, then roll back.
async function writeCost() {
  const rows = Array.from({ length: 2000 }, (_, i) => [`perf-${i}`, "Write cost probe", "c2025-1", "s0161", "h1",
    new Date(Date.UTC(2026, 0, 1 + (i % 150))), "Pending", "Not submitted", 0]);
  const ms = [];
  for (let r = 0; r < 5; r++) {
    await conn.beginTransaction();
    const t0 = performance.now();
    await conn.query(`INSERT INTO tasks (task_id,title,committee_id,assigned_to,assigned_by,due_date,status,review,revision) VALUES ?`, [rows]);
    ms.push(performance.now() - t0);
    await conn.rollback();
  }
  return Math.round(median(ms) * 100) / 100;
}

const env = await environment(conn);
const [[counts]] = await conn.query(`SELECT (SELECT COUNT(*) FROM tasks) AS tasks, (SELECT COUNT(*) FROM attendance) AS attendance,
  (SELECT COUNT(DISTINCT committee_id) FROM tasks) AS committees, (SELECT COUNT(DISTINCT assigned_to) FROM tasks) AS assignees`);
const [dist] = await conn.query("SELECT status, review, COUNT(*) AS n FROM tasks GROUP BY status, review ORDER BY status, review");

console.log("Baseline (no optimization indexes)...");
await dropIndexes();
const baseline = {};
for (const q of queries) baseline[q.id] = { plan: await plan(q), timing: await time(q) };
const writeBefore = await writeCost();

console.log("Applying database/04_indexes.sql ...");
await conn.query(readFileSync(join(root, "database", PG ? "pg" : "", "04_indexes.sql"), "utf8"));
const optimized = {};
for (const q of queries) optimized[q.id] = { plan: await plan(q), timing: await time(q) };
const writeAfter = await writeCost();

const [[size]] = await conn.query(PG
  ? "SELECT ROUND(pg_relation_size('tasks')/1048576.0, 2) AS data_mb, ROUND(pg_indexes_size('tasks')/1048576.0, 2) AS index_mb"
  : `SELECT ROUND(data_length/1024/1024,2) data_mb, ROUND(index_length/1024/1024,2) index_mb
  FROM information_schema.tables WHERE table_schema='committee_db' AND table_name='tasks'`);

const summary = queries.map((q) => {
  const b = baseline[q.id].timing.median, a = optimized[q.id].timing.median;
  return {
    id: q.id, purpose: q.purpose, rowsReturned: q.rows, rowsInTable: Number(counts.tasks),
    baselineMedianMs: b, optimizedMedianMs: a,
    changePct: Math.round(((b - a) / b) * 1000) / 10,
    sameResult: baseline[q.id].timing.hash === optimized[q.id].timing.hash,
    baselinePlan: PG ? baseline[q.id].plan.text : baseline[q.id].plan.explain.map((r) => `${r.table}: type=${r.type}, key=${r.key ?? "NULL"}, rows=${r.rows}, extra=${r.Extra ?? ""}`),
    optimizedPlan: PG ? optimized[q.id].plan.text : optimized[q.id].plan.explain.map((r) => `${r.table}: type=${r.type}, key=${r.key ?? "NULL"}, rows=${r.rows}, extra=${r.Extra ?? ""}`),
  };
});

const result = {
  test: "TC-PERF-01..03", environment: env, runsPerCondition: RUNS, warmupRuns: WARMUP,
  cachePolicy: "SQL_NO_CACHE on every statement; InnoDB buffer pool warm (same for both phases); single client, no concurrency",
  dataset: { ...counts, statusReviewDistribution: dist },
  summary,
  writeCost: { insert2000RowsMedianMs: { before: writeBefore, after: writeAfter }, tasksTableSizeAfter: size },
  sql: Object.fromEntries(queries.map((q) => [q.id, { sql: q.sql.replace(/\s+/g, " ").trim(), params: q.params }])),
  raw: { baseline, optimized },
};
save("performance/perf-results.json", result);
console.table(summary.map(({ id, rowsReturned, baselineMedianMs, optimizedMedianMs, changePct, sameResult }) =>
  ({ id, rowsReturned, baselineMedianMs, optimizedMedianMs, changePct, sameResult })));
console.log("Write cost (2,000-row insert, ms):", writeBefore, "->", writeAfter, "| tasks table size:", size);
for (const s of summary) console.log(s.id, "\n  before:", s.baselinePlan.join(" | "), "\n  after: ", s.optimizedPlan.join(" | "));
await conn.end();
