// Shared helpers for the IM103 evidence scripts. Works on PostgreSQL (default, from .env)
// and on the old MariaDB/XAMPP version (DB_ENGINE=mariadb).
import os from "node:os";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "../backend/config.mjs";
import { createConnection, engine } from "../backend/db.mjs";

export const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const API = process.env.API || "http://localhost:8101";
export const PG = engine() === "postgres";
// Schema/database names used in fully qualified queries.
export const DB = PG ? "public" : "committee_db";
export const DW = PG ? "dw" : "committee_dw";
export const NOW = PG ? "now()" : "UTC_TIMESTAMP(3)";
const T = config.target.toUpperCase();

// user: "root" (database owner) or one of the program accounts.
const PG_URLS = { root: `${T}_DB_URL`, committee_app: `${T}_APP_DB_URL`, committee_etl: `${T}_ETL_DB_URL`,
  committee_report: `${T}_REPORT_DB_URL`, committee_backup: `${T}_BACKUP_DB_URL` };
export async function connect(user = "root", password = "", database = "committee_db") {
  const schema = /dw$/.test(database) ? "dw,public" : "public";
  return createConnection({
    url: process.env[PG_URLS[user]], schema,
    mysql: { host: "127.0.0.1", port: 3307, user, password, database, timezone: "Z", multipleStatements: true },
  });
}

export function save(relPath, content) {
  const full = join(root, "evidence", PG ? (config.target === "supabase" ? "supabase" : "pg") : "", relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, typeof content === "string" ? content : JSON.stringify(content, null, 2));
  return full;
}

export async function environment(conn) {
  const [[v]] = await conn.query(PG ? "SELECT version() AS version" : "SELECT VERSION() AS version");
  return {
    testedAt: new Date().toISOString(),
    os: `${os.type()} ${os.release()} (${os.arch()})`,
    cpu: os.cpus()[0]?.model?.trim(), cpuCores: os.cpus().length,
    ramGB: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
    node: process.version,
    database: PG ? `${v.version.split(",")[0]} (${config.target})` : `MariaDB ${v.version} (XAMPP)`,
  };
}

export const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export async function apiCall(path, token, body) {
  const res = await fetch(API + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

export async function login(studentId, password = "demo123") {
  return (await apiCall("/api/login", "", { studentId, password })).body;
}
