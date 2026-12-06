// Scale test against the separate committee_scale database (API on port 8102).
// A) one request per role, B) members reading, C) heads reading, D) concurrent writes,
// E) analytics (warehouse) queries. Run: node im-tests/scale-test.mjs
import { save, environment, connect, median, PG } from "./common.mjs";

const API = "http://localhost:8102";
const SECONDS = 10;
const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]); };
const post = (path, token, body) => fetch(API + path, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
const login = async (id) => (await (await post("/api/login", "", { studentId: id, password: "demo123" })).json());
const get = (path, token) => fetch(API + path, { headers: { Authorization: `Bearer ${token}` } });

const db = await connect("root", "", "committee_scale");
const env = await environment(db);
const out = { test: "Scale test: 3,031 accounts, 30 committees, 90,000 tasks, 40,940 time-ins (current school year)", environment: env };

// A) single request per role
out.perRole = {};
for (const [role, id] of [["member", "S-0001"], ["head", "FAC-001"], ["admin", "ADM-001"]]) {
  const s = await login(id);
  const ms = [];
  let kb = 0;
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    const body = await (await get("/api/data", s.token)).text();
    ms.push(performance.now() - t0);
    kb = Math.round(body.length / 1024);
  }
  out.perRole[role] = { account: id, payloadKB: kb, medianMs: Math.round(median(ms)), tasksReturned: s.data.tasks.length };
  console.log(role, out.perRole[role]);
}

async function readLoad(ids, levels) {
  const rows = [];
  for (const users of levels) {
    const tokens = (await Promise.all(Array.from({ length: users }, (_, i) => login(ids[i % ids.length])))).map((x) => x.token);
    const lat = []; let errors = 0, n = 0;
    const end = Date.now() + SECONDS * 1000;
    await Promise.all(tokens.map(async (t) => {
      while (Date.now() < end) {
        const t0 = performance.now();
        try { const r = n % 2 ? await post("/api/sync", t, { operations: [] }) : await get("/api/data", t); await r.arrayBuffer(); if (!r.ok) errors++; } catch { errors++; }
        lat.push(performance.now() - t0); n++;
      }
    }));
    const row = { users, reqPerSec: Math.round(n / SECONDS), p50ms: pct(lat, 0.5), p95ms: pct(lat, 0.95), p99ms: pct(lat, 0.99), errors };
    rows.push(row); console.log(row);
  }
  return rows;
}
const memberIds = Array.from({ length: 3000 }, (_, i) => `S-${String(i + 1).padStart(4, "0")}`);
const headIds = Array.from({ length: 30 }, (_, i) => `FAC-${String(i + 1).padStart(3, "0")}`);
console.log("B) members reading");
// BEFORE the P2 fix, the full run crashed the API at 50 users with "JavaScript heap out of memory"
// (recorded below). Re-run at levels it survives.
out.membersReadCrash = { levels: [{ users: 10, p50ms: 8727, p95ms: 15299, errors: 0 }, { users: 25, p50ms: 25794, p95ms: 29706, errors: 0 }, { users: 50, result: "API process crashed: JavaScript heap out of memory" }] };
out.membersRead = await readLoad(memberIds, [1, 10, 25, 50, 100]);
console.log("C) heads reading");
out.headsRead = await readLoad(headIds, [1, 5, 10, 30]);

// D) concurrent writes: each member starts one of their own pending tasks at the same moment
async function writeBurst(count, offset) {
  const sessions = await Promise.all(Array.from({ length: count }, (_, i) => login(memberIds[offset + i])));
  const ops = sessions.map((s) => {
    const t = s.data.tasks.find((x) => x.status === "Pending");
    return { s, op: { id: `op-scale-${offset}-${s.user.id}-${Date.now()}`, actorId: s.user.id, time: new Date().toISOString(), state: "pending", command: { type: "task.start", id: t.id, revision: t.revision } }, taskId: t.id };
  });
  const lat = []; let failed = 0;
  const t0 = performance.now();
  await Promise.all(ops.map(async ({ s, op }) => {
    const a = performance.now();
    const r = await (await post("/api/sync", s.token, { operations: [op] })).json();
    lat.push(performance.now() - a);
    if (r.results?.[0]?.state !== "applied") failed++;
  }));
  const totalMs = performance.now() - t0;
  const [[ok]] = await db.query(`SELECT COUNT(*) AS n FROM tasks WHERE status='Ongoing' AND task_id IN (?)`, [ops.map((o) => o.taskId)]);
  const row = { writers: count, totalSeconds: +(totalMs / 1000).toFixed(2), writesPerSec: +(count / (totalMs / 1000)).toFixed(1), p50ms: pct(lat, 0.5), p95ms: pct(lat, 0.95), maxMs: pct(lat, 1), failed, rowsChangedInDb: Number(ok.n) };
  console.log(row);
  return row;
}
console.log("D) concurrent writes");
out.writes = [await writeBurst(10, 1000), await writeBurst(50, 1100), await writeBurst(100, 1300)];

// E) warehouse-backed analytics
const admin = await login("ADM-001");
const an = [];
for (let i = 0; i < 20; i++) { const t0 = performance.now(); await (await get("/api/analytics", admin.token)).json(); an.push(performance.now() - t0); }
const anF = [];
for (let i = 0; i < 20; i++) { const t0 = performance.now(); await (await get("/api/analytics?committee=Committee%207", admin.token)).json(); anF.push(performance.now() - t0); }
out.analytics = { allCommitteesMedianMs: Math.round(median(an)), oneCommitteeMedianMs: Math.round(median(anF)), runs: 20 };
console.log("E) analytics", out.analytics);
const sizeSql = (schema) => PG
  ? `SELECT ROUND(SUM(pg_total_relation_size(format('%I.%I', schemaname, tablename)))/1048576.0, 1) AS mb FROM pg_tables WHERE schemaname = '${schema}'`
  : `SELECT ROUND(SUM(data_length+index_length)/1024/1024,1) AS mb FROM information_schema.tables WHERE table_schema='${schema}'`;
const [[size]] = await db.query(sizeSql(PG ? "public" : "committee_scale"));
const [[dwSize]] = await db.query(sizeSql(PG ? "dw" : "committee_scale_dw"));
out.storageMB = { operational: Number(size.mb), warehouse: Number(dwSize.mb) };
console.log("storage", out.storageMB);
save(process.env.OUT || "capacity/scale-results-after-p2.json", out);
await db.end();
