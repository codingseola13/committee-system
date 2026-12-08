// Committee API: Node.js + Express in front of MariaDB.
// Business rules come from the same domain module the Ionic app uses, so the
// browser and the server agree on what is allowed. The server's decision wins.
import express from "express";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { config } from "./config.mjs";
import { createPool, asUser } from "./db.mjs";
import { hashPassword, verifyPassword, createSession, readSession, endSession } from "./auth.mjs";
import { createLoginRateLimiter } from "./rate-limit.mjs";
import { createRealtimeHub, invalidationScopeFor } from "./realtime.mjs";
import {
  applySyncOperation,
  loadForUser,
  streamScopeForUser,
} from "./repository.mjs";
import { ensureBucket, signProofs, storageEnabled } from "./storage.mjs";
import { scopeDataset } from "../src/app/core/domain.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pool = createPool(config.db);
const warehouse = createPool(config.warehouse);
// Store every timestamp in UTC, including DEFAULT CURRENT_TIMESTAMP values.
if (config.engine === "mariadb") for (const p of [pool, warehouse]) p.pool.on("connection", (c) => c.query("SET time_zone = '+00:00'"));
const pg = config.engine === "postgres";
const defaultPasswordHash = hashPassword("demo123");



// Loads only this person's rows (see repository.loadForUser), then applies the
// shared domain scope filter again as a second safety check.
async function scopedFor(userId) {
  const { user, data } = await asUser(pool, userId, (conn) => loadForUser(conn, userId, config.schoolYear));
  if (!user) return { user, data };
  const meta = data.meta;
  const scoped = await signProofs(scopeDataset(data, user));
  return { user, data: { ...scoped, meta } };
}

const app = express();
app.set("trust proxy", 1);
const loginLimiter = createLoginRateLimiter();
const realtime = createRealtimeHub();
// Express 4 does not catch rejected promises; pass them to the error handler.
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
app.use(express.json({ limit: "8mb" }));
// Allow the Ionic dev server (ionic serve on port 8100) to call this API.
app.use((req, res, next) => {
  if (/^http:\/\/(localhost|127\.0\.0\.1):8100$/.test(req.headers.origin || "")) {
    res.setHeader("Access-Control-Allow-Origin", req.headers.origin);
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, Last-Event-ID");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

function auth(req, res, next) {
  const token = (req.headers.authorization || "").replace(/^Bearer /, "");
  const userId = readSession(token);
  if (!userId) return res.status(401).json({ error: "Session expired. Sign in again." });
  req.userId = userId;
  req.token = token;
  next();
}

app.post("/api/login", h(async (req, res) => {
  const { studentId = "", password = "" } = req.body || {};
  const cleanId = String(studentId).trim();
  const clientIp = req.ip || req.socket?.remoteAddress || "unknown";
  const limit = loginLimiter.check(clientIp, cleanId);
  if (!limit.allowed) {
    res.setHeader("Retry-After", String(limit.retryAfterSec));
    return res.status(429).json({
      error: "Too many failed sign-in attempts. Please wait before trying again.",
    });
  }
  const [rows] = await pool.query(
    "SELECT user_id, password_hash, is_active FROM users WHERE student_id = ?",
    [cleanId],
  );
  const row = rows[0];
  if (!row || !verifyPassword(String(password), row.password_hash)) {
    loginLimiter.recordFailure(clientIp, cleanId);
    return res.status(401).json({ error: "Incorrect ID or password, or the account is inactive." });
  }
  if (!row.is_active) {
    loginLimiter.recordFailure(clientIp, cleanId);
    return res.status(403).json({ error: "Account disabled." });
  }
  loginLimiter.recordSuccess(clientIp, cleanId);
  const token = createSession(row.user_id, config.sessionHours);
  const { user, data } = await scopedFor(row.user_id);
  res.json({ token, user, data });
}));

app.post("/api/logout", auth, (req, res) => {
  endSession(req.token);
  res.json({ ok: true });
});

app.get("/api/data", auth, h(async (req, res) => {
  const { user, data } = await scopedFor(req.userId);
  if (!user?.active) return res.status(403).json({ error: "Account disabled." });
  res.json({ user, data });
}));

// Committee-scoped SSE invalidation stream (DEC-03 / FB-01).
// Uses Authorization: Bearer header only (zero tokens in URLs) and sends only
// opaque invalidation pings so clients always perform fresh RLS-scoped reads.
app.get("/api/stream", auth, h(async (req, res) => {
  const scope = await asUser(pool, req.userId, (conn) =>
    streamScopeForUser(conn, req.userId, config.schoolYear),
  );
  if (!scope?.active) return res.status(403).json({ error: "Account disabled." });
  const unsubscribe = realtime.subscribe({
    res,
    userId: scope.userId,
    role: scope.role,
    committeeIds: scope.committeeIds,
    collabTaskIds: scope.collabTaskIds,
    collabEventIds: scope.collabEventIds,
    lastEventId: String(req.headers["last-event-id"] || ""),
  });
  req.on("close", unsubscribe);
  res.on("close", unsubscribe);
}));

// Applies queued operations in order. Each operation is its own transaction.
app.post("/api/sync", auth, h(async (req, res) => {
  const [[me]] = await pool.query("SELECT is_active FROM users WHERE user_id = ?", [req.userId]);
  if (!me?.is_active) return res.status(403).json({ error: "Account disabled." });
  const operations = Array.isArray(req.body?.operations) ? req.body.operations : [];
  const results = [];
  const notifyCommittees = new Set();
  const notifyUsers = new Set();
  const notifyTasks = new Set();
  const notifyEvents = new Set();
  const refreshScopeUsers = new Set();
  const refreshScopeCommittees = new Set();
  const revokedUsers = new Set();
  let broadcastAll = false;
  for (const op of operations) {
    if (op.actorId !== req.userId) {
      results.push({ id: op.id, state: "failed", error: "Operation belongs to another account." });
      break;
    }
    // Commands run in parallel; row locks inside each transaction keep them consistent.
    const outcome = await applyOne(op);
    const hint = outcome._notify;
    delete outcome._notify;
    results.push(outcome);
    if (outcome.state === "applied" || outcome.state === "review") {
      const inv = invalidationScopeFor(op, hint);
      for (const cid of inv.committeeIds) notifyCommittees.add(cid);
      for (const uid of inv.userIds) notifyUsers.add(uid);
      for (const tid of inv.taskIds) notifyTasks.add(tid);
      for (const eid of inv.eventIds) notifyEvents.add(eid);
      for (const uid of inv.refreshScopeUserIds) refreshScopeUsers.add(uid);
      for (const cid of inv.refreshScopeCommittees) refreshScopeCommittees.add(cid);
      if (inv.revokedUserId) revokedUsers.add(inv.revokedUserId);
      if (inv.broadcastAll) broadcastAll = true;
    }
    if (outcome.state === "failed") break;
  }
  for (const uid of revokedUsers) {
    realtime.revokeUser(uid, "disabled");
  }
  for (const uid of realtime.userIdsInCommittees([...refreshScopeCommittees])) {
    refreshScopeUsers.add(uid);
  }
  for (const uid of refreshScopeUsers) {
    if (revokedUsers.has(uid)) continue;
    const updated = await asUser(pool, uid, (conn) =>
      streamScopeForUser(conn, uid, config.schoolYear),
    ).catch(() => null);
    if (updated?.active) {
      realtime.updateUserScope(uid, {
        role: updated.role,
        committeeIds: updated.committeeIds,
        collabTaskIds: updated.collabTaskIds,
        collabEventIds: updated.collabEventIds,
      });
    }
  }
  if (
    broadcastAll ||
    notifyCommittees.size ||
    notifyUsers.size ||
    notifyTasks.size ||
    notifyEvents.size
  ) {
    realtime.publish({
      committeeIds: [...notifyCommittees],
      userIds: [...notifyUsers],
      taskIds: [...notifyTasks],
      eventIds: [...notifyEvents],
      broadcastAll,
    });
  }
  const { user, data } = await scopedFor(req.userId);
  res.json({ results, user, data });
}));

// Parallel transactions can occasionally deadlock; the database rolls one back,
// so retry it a few times before reporting a failure.
async function applyOne(op, attempt = 1) {
  const result = await applyOnce(op);
  if (result.retry && attempt < 4) return applyOne(op, attempt + 1);
  delete result.retry;
  return result;
}

async function applyOnce(op) {
  const conn = await pool.getConnection();
  try {
    return await applySyncOperation(conn, op, {
      isPg: pg,
      schoolYear: config.schoolYear,
      defaultPasswordHash,
      friendly,
    });
  } finally {
    conn.release();
  }
}

function friendly(e) {
  if (e?.code === "ER_ROW_IS_REFERENCED_2") return "This record has related history in the database. Deactivate it instead.";
  if (e?.code === "ER_DUP_ENTRY") return "A record with the same unique value already exists.";
  if (e?.errno === 4025) return "The database rejected a value that breaks a CHECK rule.";
  return e instanceof Error ? e.message : "The server could not apply this change.";
}

// Administrator-only analytics, read from the data warehouse with a read-only account.
app.get("/api/analytics", auth, h(async (req, res) => {
  const [[me]] = await pool.query("SELECT role, is_active FROM users WHERE user_id = ?", [req.userId]);
  if (!me?.is_active) return res.status(403).json({ error: "Account disabled." });
  if (me.role !== "admin") return res.status(403).json({ error: "Administrators only." });
  const committee = req.query.committee ? String(req.query.committee) : null;
  const where = committee ? "WHERE c.committee_name = ?" : "";
  const args = committee ? [committee] : [];
  try {
    const [committees] = await warehouse.query(
      "SELECT DISTINCT committee_name FROM dim_committee ORDER BY committee_name",
    );
    const [status] = await warehouse.query(
      `SELECT f.status, SUM(f.task_count) AS tasks FROM fact_task f
         JOIN dim_committee c ON c.committee_key = f.committee_key ${where}
        GROUP BY f.status ORDER BY CASE f.status WHEN 'Pending' THEN 1 WHEN 'Ongoing' THEN 2 ELSE 3 END`, args);
    const [attendance] = await warehouse.query(
      `SELECT d.year_month_label AS month, ROUND(100.0 * SUM(f.attended) / SUM(f.expected_count), 1) AS rate
         FROM fact_attendance f
         JOIN dim_date d ON d.date_key = f.date_key
         JOIN dim_committee c ON c.committee_key = f.committee_key ${where}
        GROUP BY d.year_month_label ORDER BY d.year_month_label`, args);
    const [backlog] = await warehouse.query(
      `SELECT c.committee_name AS committee,
              SUM(f.is_overdue) AS overdue,
              SUM(CASE WHEN f.review = 'Awaiting review' THEN 1 ELSE 0 END) AS awaiting_review
         FROM fact_task f JOIN dim_committee c ON c.committee_key = f.committee_key ${where}
        GROUP BY c.committee_name ORDER BY overdue DESC`, args);
    const [[run]] = await warehouse.query(
      "SELECT run_id, finished_at, facts_task, facts_attendance FROM etl_run_log WHERE status='success' ORDER BY run_id DESC LIMIT 1",
    );
    // SUM() comes back as text from the driver; send plain numbers.
    res.json({
      committees: committees.map((c) => c.committee_name),
      status: status.map((r) => ({ status: r.status, tasks: Number(r.tasks) })),
      attendance: attendance.map((r) => ({ month: r.month, rate: Number(r.rate) })),
      backlog: backlog.map((r) => ({ committee: r.committee, overdue: Number(r.overdue), awaiting_review: Number(r.awaiting_review) })),
      run: run || null,
    });
  } catch (e) {
    res.status(503).json({ error: "The data warehouse is not ready. Run the ETL job first.", detail: friendly(e) });
  }
}));

// Administrator-only paginated view of all historical + current tasks (15,000+ rows).
app.get("/api/admin/tasks", auth, h(async (req, res) => {
  const [[me]] = await pool.query("SELECT role, is_active FROM users WHERE user_id = ?", [req.userId]);
  if (!me?.is_active) return res.status(403).json({ error: "Account disabled." });
  if (me.role !== "admin") return res.status(403).json({ error: "Administrators only." });
  const q = String(req.query.q || "").trim();
  const status = String(req.query.status || "").trim();
  const committee = String(req.query.committee || "").trim();
  const page = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1);
  const pageSize = Math.min(100, Math.max(10, parseInt(String(req.query.pageSize || "25"), 10) || 25));
  const offset = (page - 1) * pageSize;

  const conds = [];
  const args = [];
  if (q) {
    conds.push("(LOWER(t.title) LIKE LOWER(?) OR LOWER(t.task_id) LIKE LOWER(?))");
    args.push(`%${q}%`, `%${q}%`);
  }
  if (status && ["Pending", "Ongoing", "Done"].includes(status)) {
    conds.push("t.status = ?");
    args.push(status);
  }
  if (committee) {
    conds.push("c.name = ?");
    args.push(committee);
  }
  const where = conds.length ? "WHERE " + conds.join(" AND ") : "";

  const result = await asUser(pool, req.userId, async (conn) => {
    const [[countRow]] = await conn.query(
      `SELECT COUNT(*) AS total FROM tasks t JOIN committees c ON c.committee_id = t.committee_id ${where}`,
      args,
    );
    const total = Number(countRow?.total || 0);
    const [items] = await conn.query(
      `SELECT t.task_id AS id, t.title, t.status, t.review, t.due_date AS due,
              c.name AS committee, c.school_year AS schoolYear,
              u.full_name AS assignee
         FROM tasks t
         JOIN committees c ON c.committee_id = t.committee_id
         LEFT JOIN users u ON u.user_id = t.assigned_to
        ${where}
        ORDER BY t.due_date DESC, t.task_id DESC
        LIMIT ? OFFSET ?`,
      [...args, pageSize, offset],
    );
    const [committees] = await conn.query(
      "SELECT DISTINCT name FROM committees ORDER BY name",
    );
    const [summaryRows] = await conn.query(
      `SELECT t.status, COUNT(*) AS n FROM tasks t JOIN committees c ON c.committee_id = t.committee_id ${where} GROUP BY t.status`,
      args,
    );
    const summary = { pending: 0, ongoing: 0, done: 0 };
    for (const r of summaryRows) {
      if (r.status === "Pending") summary.pending = Number(r.n);
      else if (r.status === "Ongoing") summary.ongoing = Number(r.n);
      else if (r.status === "Done") summary.done = Number(r.n);
    }
    return {
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      committees: committees.map((c) => c.name),
      summary,
      items,
    };
  });
  res.json(result);
}));

app.get("/api/health", h(async (_req, res) => {
  // Reads a real table so a missing or broken database reports HTTP 503,
  // without disclosing internal database version, login account, or row counts.
  try {
    await pool.query("SELECT 1 FROM users LIMIT 1");
    res.json({ status: "up", storage: pg && storageEnabled() ? "supabase" : "inline" });
  } catch {
    res.status(503).json({ status: "down" });
  }
}));

// Serve the built Ionic app (npm run build -> www/) from the same port.
const www = join(root, "www", "browser");
const staticDir = existsSync(www) ? www : join(root, "www");
if (existsSync(staticDir)) {
  app.use(
    express.static(staticDir, {
      setHeaders(res, filePath) {
        if (/(?:^|[\\/])(ngsw-worker\.js|ngsw\.json|index\.html)$/.test(filePath)) {
          res.setHeader("Cache-Control", "no-cache");
        }
      },
    }),
  );
  app.get(/^\/(?!api\/).*/, (_req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(join(staticDir, "index.html"));
  });
}

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: friendly(err) });
});

app.listen(config.port, () => {
  console.log(`Committee API listening on http://localhost:${config.port} (${config.engine}${config.engine === "postgres" ? ", " + config.target : ""}, storage: ${pg && storageEnabled() ? "supabase" : "inline"})`);
  if (pg && storageEnabled()) {
    ensureBucket().catch((e) => console.error("Photo storage bucket check failed:", e.message));
  }
});

// Scheduled warehouse refresh for hosts without a cron service (Render free plan).
// ETL_EVERY_MINUTES=30 runs backend/etl.mjs shortly after start and then every 30 minutes,
// as a separate process so a slow load never blocks API requests. Off when unset.
const etlEvery = Number(process.env.ETL_EVERY_MINUTES || 0);
if (etlEvery > 0) {
  const { spawn } = await import("node:child_process");
  let running = false;
  const runEtl = () => {
    if (running) return;
    running = true;
    const child = spawn(process.execPath, [join(root, "backend", "etl.mjs")], { stdio: "inherit", env: process.env });
    child.on("exit", (code) => { running = false; console.log(`Scheduled ETL finished (exit ${code})`); });
  };
  setTimeout(runEtl, 15_000);
  setInterval(runEtl, etlEvery * 60_000);
}
