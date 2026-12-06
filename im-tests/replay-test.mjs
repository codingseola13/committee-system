// TC-NOSQL-03 / N1: replaying an operation that was already applied must not apply it twice.
// Run: node im-tests/replay-test.mjs <operation-id> <actor-student-id>
import { connect, save, apiCall, login } from "./common.mjs";
const [opId, studentId = "FAC-001"] = process.argv.slice(2);
const db = await connect();
const [[op]] = await db.query("SELECT operation_id, actor_id FROM processed_operations WHERE operation_id=?", [opId]);
const [[before]] = await db.query("SELECT task_id, review, revision FROM tasks WHERE task_id=(SELECT CASE WHEN 1=1 THEN 't2' END)");
const s = await login(studentId);
const replay = { id: opId, actorId: s.user.id, time: new Date().toISOString(), state: "pending",
  command: { type: "task.start", id: "t2", revision: 0 } };
const r = await apiCall("/api/sync", s.token, { operations: [replay] });
const [[after]] = await db.query("SELECT task_id, review, revision FROM tasks WHERE task_id=(SELECT CASE WHEN 1=1 THEN 't2' END)");
const out = { test: "TC-NOSQL-03 (replayed queue item)", operation: op, before, response: r.body.results, after,
  status: r.body.results?.[0]?.duplicate === true && before.revision === after.revision ? "PASS" : "FAIL" };
save("nosql/replay-results.json", out);
console.log(JSON.stringify(out, null, 1));
await db.end();
