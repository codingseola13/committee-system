// TC-SEC: access control, injection, transaction rollback and audit evidence.
// Needs the API running on port 8101 (node backend/server.mjs).
// Run: node im-tests/security-test.mjs
import { randomUUID } from "node:crypto";
import { connect, save, apiCall, login, environment, PG } from "./common.mjs";

const results = [];
const record = (id, attempt, expected, actual, pass, detail = "") => {
  results.push({ id, attempt, expected, actual, status: pass ? "PASS" : "FAIL", detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${id}  ${attempt} -> ${actual}`);
};
const op = (actorId, command) => ({ id: `op-sec-${randomUUID()}`, actorId, command, time: new Date().toISOString(), state: "pending" });

const root = await connect();
const env = await environment(root);

// ---------- TC-SEC-01: application roles (allowed and denied) ----------
// Make sure the member has one not-started task to work with (earlier runs may have started it).
await root.query("UPDATE tasks SET status = 'Pending' WHERE task_id = 't2' AND review = 'Not submitted'");
const member = await login("2026-001");
const head = await login("FAC-001");
const admin = await login("ADM-001");

// member tries to delete a task -> denied
const memberTask = member.data.tasks[0];
let r = await apiCall("/api/sync", member.token, { operations: [op(member.user.id, { type: "task.delete", id: memberTask.id, revision: memberTask.revision })] });
record("TC-SEC-01a", "Member deletes a task", "Denied", r.body.results?.[0]?.state === "failed" ? `Denied: ${r.body.results[0].error}` : "Allowed", r.body.results?.[0]?.state === "failed");

// member starts own pending task -> allowed (then the row is checked in the DB)
const pending = member.data.tasks.find((t) => t.status === "Pending");
r = await apiCall("/api/sync", member.token, { operations: [op(member.user.id, { type: "task.start", id: pending.id, revision: pending.revision })] });
const [[started]] = await root.query("SELECT status FROM tasks WHERE task_id=?", [pending.id]);
record("TC-SEC-01b", "Member starts own task", "Allowed; status Ongoing in DB", `${r.body.results?.[0]?.state}; DB status ${started.status}`, started.status === "Ongoing");

// head tries to save a user account -> denied
r = await apiCall("/api/sync", head.token, { operations: [op(head.user.id, { type: "user.save", user: { id: "u-sec-test", studentId: "SEC-001", name: "Should Not Exist", role: "admin", active: true, committeeIds: [] } })] });
const [[ghost]] = await root.query("SELECT COUNT(*) n FROM users WHERE user_id='u-sec-test'");
record("TC-SEC-01c", "Head creates an admin account", "Denied; no row created", `${r.body.results?.[0]?.state}; rows=${ghost.n}`, r.body.results?.[0]?.state === "failed" && ghost.n === 0);

// head reads another head's committee -> not in the data returned
const otherCommittee = head.data.committees.some((c) => c.id === "c3");
record("TC-SEC-01d", "Head FAC-001 reads committee c3 (led by FAC-002)", "Not returned", otherCommittee ? "Returned" : "Not returned", !otherCommittee);

// admin tries a head-only action -> denied
r = await apiCall("/api/sync", admin.token, { operations: [op(admin.user.id, { type: "task.create", task: { id: "t-sec-admin", title: "Admin task", committeeId: "c1", assignedTo: "m2", assignedBy: admin.user.id, dueDate: new Date(Date.now() + 86400000).toISOString(), status: "Pending", review: "Not submitted", updatedAt: new Date().toISOString(), revision: 0 } })] });
record("TC-SEC-01e", "Admin assigns a task (head-only action)", "Denied", r.body.results?.[0]?.state === "failed" ? "Denied" : "Allowed", r.body.results?.[0]?.state === "failed");

// member opens the analytics endpoint -> 403
r = await apiCall("/api/analytics", member.token);
record("TC-SEC-01f", "Member opens /api/analytics", "HTTP 403", `HTTP ${r.status}`, r.status === 403);

// no / fake token -> 401
r = await apiCall("/api/data", "not-a-real-token");
record("TC-SEC-01g", "Read data with an invalid token", "HTTP 401", `HTTP ${r.status}`, r.status === 401);

// ---------- TC-SEC-02: SQL injection through the login form ----------
const [[before]] = await root.query("SELECT COUNT(*) n FROM users");
r = await apiCall("/api/login", "", { studentId: "' OR '1'='1", password: "' OR '1'='1" });
const r2 = await apiCall("/api/login", "", { studentId: "ADM-001'; DROP TABLE users; -- ", password: "x" });
const [[after]] = await root.query("SELECT COUNT(*) n FROM users");
record("TC-SEC-02", "SQL injection strings in the login form", "HTTP 401; users table unchanged",
  `HTTP ${r.status}/${r2.status}; users ${before.n} -> ${after.n}`, r.status === 401 && r2.status === 401 && before.n === after.n);

// ---------- TC-SEC-03: database roles (separate from app roles) ----------
async function tryAs(user, pass, db, sql) {
  const c = await connect(user, pass, db);
  try { await c.query(sql); return "allowed"; } catch (e) { return `${e.code}`; } finally { await c.end(); }
}
const X = (my, pg) => (PG ? pg : my); // same test, each engine's syntax
const dbChecks = [
  ["committee_report", "report_demo_2026", "committee_dw", "SELECT COUNT(*) FROM fact_task", "allowed"],
  ["committee_report", "report_demo_2026", "committee_dw", "DELETE FROM fact_task", "ER_TABLEACCESS_DENIED_ERROR"],
  ["committee_report", "report_demo_2026", "committee_dw", X("SELECT * FROM committee_db.users LIMIT 1", "SELECT * FROM public.users LIMIT 1"), "ER_TABLEACCESS_DENIED_ERROR"],
  ["committee_app", "app_demo_2026", "committee_db", "SELECT COUNT(*) FROM tasks", "allowed"],
  ["committee_app", "app_demo_2026", "committee_db", "DROP TABLE audit_log", "ER_TABLEACCESS_DENIED_ERROR"],
  ["committee_app", "app_demo_2026", "committee_db", X("DELETE FROM committee_dw.fact_task", "DELETE FROM dw.fact_task"), "ER_TABLEACCESS_DENIED_ERROR"],
  ["committee_etl", "etl_demo_2026", "committee_db", "UPDATE tasks SET title='x' WHERE task_id='t1'", "ER_TABLEACCESS_DENIED_ERROR"],
  ["committee_backup", "backup_demo_2026", "committee_db", "INSERT INTO flags (flag_id,actor_id,message,flagged_at) VALUES ('x','a1','x',NOW())", "ER_TABLEACCESS_DENIED_ERROR"],
];
const dbMatrix = [];
for (const [user, pass, db, sql, expected] of dbChecks) {
  const actual = await tryAs(user, pass, db, sql);
  dbMatrix.push({ user, sql, expected, actual, pass: actual === expected });
}
const [grants] = await root.query(PG
  ? "SELECT table_schema || '.' || table_name || ': ' || string_agg(privilege_type, ', ') AS grant FROM information_schema.role_table_grants WHERE grantee = 'role_app' GROUP BY table_schema, table_name ORDER BY 1"
  : "SHOW GRANTS FOR role_app");
record("TC-SEC-03", "Each database account runs allowed and denied statements", "Only granted statements succeed",
  `${dbMatrix.filter((d) => d.pass).length}/${dbMatrix.length} matched`, dbMatrix.every((d) => d.pass));

// ---------- TC-SEC-04: transaction rollback (stored procedure) ----------
const [[attBefore]] = await root.query("SELECT (SELECT COUNT(*) FROM attendance) a, (SELECT COUNT(*) FROM audit_log) l");
let procError = "";
try {
  // m10 belongs to c3, not to c1 -> the procedure must reject and roll back
  await root.query(PG ? "SELECT sp_record_manual_attendance(?,?,?,?)" : "CALL sp_record_manual_attendance(?,?,?,?)", [`at-sec-${Date.now()}`, "e1", "m10", "h1"]);
} catch (e) { procError = e.message; }
const [[attAfter]] = await root.query("SELECT (SELECT COUNT(*) FROM attendance) a, (SELECT COUNT(*) FROM audit_log) l");
record("TC-SEC-04a", "Manual time-in for a non-member (stored procedure)", "Error; no attendance or audit row",
  `${procError}; attendance ${attBefore.a}->${attAfter.a}, audit ${attBefore.l}->${attAfter.l}`,
  !!procError && attBefore.a === attAfter.a && attBefore.l === attAfter.l);

// CHECK constraint: a Returned task without a reason
let checkError = "";
// MariaDB reports a failed CHECK as error 4025 (the mysql2 driver labels that number with a MySQL name).
try { await root.query("UPDATE tasks SET review='Returned', return_reason=NULL WHERE task_id='t1'"); } catch (e) { checkError = `${e.errno}: ${e.sqlMessage}`; }
record("TC-SEC-04b", "Set a task to Returned without a reason", "CHECK constraint rejects it", checkError || "accepted", checkError.startsWith("4025"));

// API transaction: a command that fails half-way leaves nothing behind
const [[opsBefore]] = await root.query("SELECT COUNT(*) n FROM processed_operations");
r = await apiCall("/api/sync", head.token, { operations: [op(head.user.id, { type: "task.create", task: { id: "t-sec-bad", title: "x".repeat(200), committeeId: "c1", assignedTo: "m2", assignedBy: "h1", dueDate: new Date(Date.now() + 86400000).toISOString(), status: "Pending", review: "Not submitted", updatedAt: new Date().toISOString(), revision: 0 } })] });
const [[opsAfter]] = await root.query("SELECT COUNT(*) n FROM processed_operations");
const [[bad]] = await root.query("SELECT COUNT(*) n FROM tasks WHERE task_id='t-sec-bad'");
record("TC-SEC-04c", "API command with an invalid title (200 chars)", "Rejected; no task, no operation row",
  `${r.body.results?.[0]?.state}; tasks=${bad.n}; ops ${opsBefore.n}->${opsAfter.n}`, bad.n === 0 && opsBefore.n === opsAfter.n);

// ---------- TC-SEC-05: audit trail ----------
const [[auditApp]] = await root.query("SELECT action, actor_id, target FROM audit_log WHERE action='task.start' ORDER BY logged_at DESC LIMIT 1");
record("TC-SEC-05a", "App writes an audit row for the member's task.start", "audit_log row exists",
  auditApp ? `${auditApp.action} by ${auditApp.actor_id} on "${auditApp.target}"` : "none", !!auditApp);
// a direct edit outside the app (as if done in phpMyAdmin) is still logged by the trigger
await root.query("UPDATE tasks SET status='Ongoing' WHERE task_id='t7'");
const [[trg]] = await root.query("SELECT * FROM db_change_log WHERE row_id='t7' ORDER BY change_id DESC LIMIT 1");
await root.query("UPDATE tasks SET status='Pending' WHERE task_id='t7'");
record("TC-SEC-05b", "Direct UPDATE in the database (outside the app)", "Trigger logs old/new value and DB account",
  trg ? `${trg.old_value} -> ${trg.new_value} by ${trg.db_user}` : "none", !!trg);

// ---------- password storage ----------
const [[pw]] = await root.query("SELECT COUNT(*) AS total, SUM(CASE WHEN password_hash LIKE 'scrypt$%' THEN 1 ELSE 0 END) AS hashed, SUM(CASE WHEN password_hash LIKE '%demo123%' THEN 1 ELSE 0 END) AS plain FROM users");
record("TC-SEC-06", "Inspect stored passwords", "All salted scrypt hashes; no plain text",
  `${pw.hashed}/${pw.total} hashed, ${pw.plain} plain`, Number(pw.hashed) === Number(pw.total) && Number(pw.plain) === 0);

// ---------- TC-SEC-07: Row Level Security inside PostgreSQL ----------
if (PG) {
  const app = await connect("committee_app");
  const visible = async (uid, sql = "SELECT COUNT(*) AS n FROM tasks") => {
    await app.query("SELECT set_config('app.user_id', ?, false)", [uid]);
    return Number((await app.query(sql))[0][0].n);
  };
  const none = await visible("");
  const memberRows = await visible("m1");
  const memberOwn = await visible("m1", "SELECT COUNT(*) AS n FROM tasks WHERE assigned_to = 'm1'");
  const headCross = await visible("h1", "SELECT COUNT(*) AS n FROM tasks WHERE committee_id = 'c3'");
  await app.query("SELECT set_config('app.user_id', 'h1', false)");
  const [upd] = await app.query("UPDATE tasks SET title = title WHERE committee_id = 'c3'");
  const adminRows = await visible("a1");
  await app.end();
  record("TC-SEC-07a", "committee_app reads tasks with no user set", "0 rows", `${none} rows`, none === 0);
  record("TC-SEC-07b", "Member m1 reads all tasks", "Only own tasks", `${memberRows} rows, ${memberOwn} assigned to m1`, memberRows > 0 && memberRows === memberOwn);
  record("TC-SEC-07c", "Head h1 reads and updates committee c3 (not theirs)", "0 rows read, 0 changed", `${headCross} read, ${upd.affectedRows ?? 0} changed`, headCross === 0 && !(upd.affectedRows > 0));
  record("TC-SEC-07d", "Admin reads tasks", "All rows", `${adminRows} rows`, adminRows > 1000);
}

// put the member's task back so the demo data stays as it was
await root.query("UPDATE tasks SET status='Pending', revision=revision WHERE task_id=?", [pending.id]);

const passed = results.filter((x) => x.status === "PASS").length;
save("security/security-results.json", { test: "TC-SEC", environment: env, passed, total: results.length, results, databaseRoleMatrix: dbMatrix, roleAppGrants: grants.map((g) => Object.values(g)[0]) });
console.log(`\n${passed}/${results.length} passed`);
console.table(dbMatrix.map(({ user, sql, actual, pass }) => ({ user, sql: sql.slice(0, 50), actual, pass })));
await root.end();
