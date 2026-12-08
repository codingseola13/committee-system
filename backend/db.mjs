// Database adapter: one interface for MariaDB (mysql2) and PostgreSQL / Supabase (pg).
// The rest of the backend keeps writing mysql2-style calls:
//   const [rows] = await conn.query("SELECT ... WHERE id IN (?)", [ids]);
// For PostgreSQL this file rewrites "?" to $1..$n, expands arrays for IN (?) and
// bulk "VALUES ?", and maps PostgreSQL error codes to the names the code checks.
// Choose with DB_ENGINE=postgres|mariadb (default: postgres when a DB URL is set).
import mysql from "mysql2/promise";
import pg from "pg";

// Keep bigint counts as numbers and DATE columns as plain "YYYY-MM-DD" text.
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1700, (v) => Number(v));
pg.types.setTypeParser(1082, (v) => v);

export const engine = () => (process.env.DB_ENGINE || (process.env.DB_URL ? "postgres" : "mariadb"));

function rewrite(sql, params = []) {
  // MySQL-only statements that have no PostgreSQL meaning here.
  if (/^\s*SET\s+time_zone/i.test(sql)) return null;
  sql = sql.replace(/SET SESSION TRANSACTION ISOLATION LEVEL/i, "SET SESSION CHARACTERISTICS AS TRANSACTION ISOLATION LEVEL");
  const out = [];
  let i = 0;
  const text = sql.replace(/\?/g, () => {
    const v = params[i++];
    if (Array.isArray(v)) {
      if (Array.isArray(v[0])) {
        // bulk VALUES ? -> ($1,$2),($3,$4)
        return v.map((row) => `(${row.map((x) => { out.push(x); return `$${out.length}`; }).join(",")})`).join(",");
      }
      return v.map((x) => { out.push(x); return `$${out.length}`; }).join(",");
    }
    out.push(v);
    return `$${out.length}`;
  });
  return { text, values: out };
}

const PG_CODES = { "23505": "ER_DUP_ENTRY", "23503": "ER_ROW_IS_REFERENCED_2", "40P01": "ER_LOCK_DEADLOCK", "55P03": "ER_LOCK_WAIT_TIMEOUT", "42501": "ER_TABLEACCESS_DENIED_ERROR" };
function mapError(e) {
  e.pgCode = e.code;
  if (PG_CODES[e.code]) e.code = PG_CODES[e.code];
  if (e.pgCode === "23514") e.errno = 4025; // CHECK constraint failed (same number the MariaDB code uses)
  e.sqlMessage = `${e.message}${e.constraint ? ` (${e.constraint})` : ""}`;
  return e;
}

class PgConn {
  constructor(client, release) { this.client = client; this._release = release; }
  async query(sql, params) {
    const q = rewrite(sql, params);
    if (!q) return [[], []];
    try {
      // No parameters: send plain text so multi-statement scripts (index files) work.
      const r = await this.client.query(q.values.length ? q : q.text);
      if (Array.isArray(r)) return [r.at(-1).rows, r.at(-1).fields];
      return [r.command === "SELECT" || r.rows.length ? r.rows : { affectedRows: r.rowCount, insertId: r.rows?.[0]?.id }, r.fields];
    } catch (e) { throw mapError(e); }
  }
  beginTransaction() { return this.client.query("BEGIN"); }
  commit() { return this.client.query("COMMIT"); }
  rollback() { return this.client.query("ROLLBACK"); }
  release() { this._release?.(); }
  end() { return this.client.end(); }
}

const PG_SCHEMA_RE = /^[a-z_][a-z0-9_]*$/i;

export function validatePgSchema(schema = "public") {
  const value = String(schema || "public").trim();
  const schemas = value.split(",").map((name) => name.trim());
  if (!schemas.every((name) => PG_SCHEMA_RE.test(name))) {
    throw new Error(`Invalid PostgreSQL schema name: ${value}`);
  }
  return schemas.join(", ");
}

export async function ensurePgSession(client, schema, initialized) {
  if (initialized.has(client)) return;
  const safeSchema = validatePgSchema(schema);
  await client.query(`SET search_path = ${safeSchema}`);
  await client.query("SET TIME ZONE 'UTC'");
  initialized.add(client);
}

export function createPgPoolAdapter(pool, schema = "public") {
  const safeSchema = validatePgSchema(schema);
  const initialized = new WeakSet();
  if (typeof pool.on === "function") {
    pool.on("error", (err) => {
      console.error("PostgreSQL pool idle client error:", err?.message || err);
    });
  }
  async function acquire() {
    const c = await pool.connect();
    try {
      await ensurePgSession(c, safeSchema, initialized);
      return c;
    } catch (err) {
      c.release(err);
      throw err;
    }
  }
  return {
    async query(sql, params) {
      const c = await acquire();
      try {
        return await new PgConn(c).query(sql, params);
      } finally {
        c.release();
      }
    },
    async getConnection() {
      const c = await acquire();
      return new PgConn(c, () => c.release());
    },
    end: () => pool.end(),
    pool,
  };
}

// cfg: { url, schema (search_path), user? } for postgres; mysql2 options for mariadb.
export async function createConnection(cfg) {
  if (engine() === "mariadb") return mysql.createConnection(cfg.mysql);
  const safeSchema = validatePgSchema(cfg.schema || "public");
  const client = new pg.Client({ connectionString: cfg.url, ssl: sslFor(cfg.url) });
  await client.connect();
  await client.query(`SET search_path = ${safeSchema}`);
  await client.query("SET TIME ZONE 'UTC'");
  return new PgConn(client);
}

export function createPool(cfg) {
  if (engine() === "mariadb") return mysql.createPool(cfg.mysql);
  const safeSchema = validatePgSchema(cfg.schema || "public");
  const pool = new pg.Pool({ connectionString: cfg.url, ssl: sslFor(cfg.url), max: cfg.max || 10 });
  return createPgPoolAdapter(pool, safeSchema);
}

// Supabase requires TLS; a local server does not.
const sslFor = (url = "") => (/localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false });

// Runs fn with app.user_id set, so PostgreSQL Row Level Security applies to this person.
export async function asUser(pool, userId, fn) {
  if (engine() === "mariadb") return fn(pool);
  const conn = await pool.getConnection();
  try {
    await conn.query("SELECT set_config('app.user_id', ?, false)", [userId || ""]);
    return await fn(conn);
  } finally {
    await conn.query("SELECT set_config('app.user_id', '', false)").catch(() => {});
    conn.release();
  }
}
