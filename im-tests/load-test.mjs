// Read-only load test: N virtual users repeatedly load their workspace
// (GET /api/data) and run an empty sync (POST /api/sync), like the app does.
// Nothing is written to the database. Run: node im-tests/load-test.mjs
import { save, environment, connect, median } from "./common.mjs";

const API = "http://localhost:8101";
const ACCOUNTS = ["2026-001", "FAC-001", "ADM-001"]; // member, head, admin
const LEVELS = [1, 10, 25, 50, 100];
const SECONDS = 10;

const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
async function login(id) {
  const r = await fetch(`${API}/api/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ studentId: id, password: "demo123" }) });
  return (await r.json()).token;
}

const db = await connect();
const env = await environment(db);
await db.end();

// payload size per role
const sizes = {};
for (const id of ACCOUNTS) {
  const t = await login(id);
  const body = await (await fetch(`${API}/api/data`, { headers: { Authorization: `Bearer ${t}` } })).text();
  sizes[id] = Math.round(body.length / 1024);
}

const results = [];
for (const users of LEVELS) {
  const tokens = await Promise.all(Array.from({ length: users }, (_, i) => login(ACCOUNTS[i % 3])));
  const lat = [];
  let errors = 0, done = 0;
  const end = Date.now() + SECONDS * 1000;
  await Promise.all(tokens.map(async (t, i) => {
    while (Date.now() < end) {
      const syncCall = done % 2 === 1;
      const t0 = performance.now();
      try {
        const r = syncCall
          ? await fetch(`${API}/api/sync`, { method: "POST", headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" }, body: '{"operations":[]}' })
          : await fetch(`${API}/api/data`, { headers: { Authorization: `Bearer ${t}` } });
        await r.arrayBuffer();
        if (!r.ok) errors++;
      } catch { errors++; }
      lat.push(performance.now() - t0);
      done++;
    }
  }));
  const row = { users, requests: done, reqPerSec: Math.round(done / SECONDS), p50ms: Math.round(median(lat)), p95ms: Math.round(pct(lat, 0.95)), p99ms: Math.round(pct(lat, 0.99)), errors };
  results.push(row);
  console.log(row);
}
save("capacity/load-baseline.json", { test: "Read-only load test (GET /api/data + empty POST /api/sync)", environment: env, secondsPerLevel: SECONDS, payloadKB: sizes, results });
