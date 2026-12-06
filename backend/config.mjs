// Connection settings. Reads .env if present.
// DB_ENGINE=postgres (default when .env has PostgreSQL URLs) or mariadb (old XAMPP version).
// DB_TARGET=local (local PostgreSQL) or supabase (online).
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const envFile = join(dirname(fileURLToPath(import.meta.url)), "..", ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);
const env = process.env;
const clean = (v) => (v ? String(v).trim().replace(/^[A-Z0-9_]+=/, "").replace(/^['"]|['"]$/g, "") : v);
const target = (env.DB_TARGET || "local").toUpperCase();
const url = (k) => clean(env[`${target}_${k}_DB_URL`]);
if (!env.DB_ENGINE) env.DB_ENGINE = url("APP") ? "postgres" : "mariadb";
if (env.DB_ENGINE === "postgres") env.DB_URL = url("APP");

const mysqlBase = { host: env.DB_HOST || "127.0.0.1", port: Number(env.DB_PORT || 3307), timezone: "Z" };

export const config = {
  port: Number(env.PORT || 8101),
  schoolYear: env.SCHOOL_YEAR || "2026-2027",
  sessionHours: Number(env.SESSION_HOURS || 12),
  engine: env.DB_ENGINE,
  target: target.toLowerCase(),
  db: {
    url: env.APP_URL_OVERRIDE || url("APP"),
    schema: "public",
    max: 10,
    mysql: { ...mysqlBase, database: env.DB_NAME || "committee_db", user: env.DB_USER || "committee_app",
      password: env.DB_PASSWORD ?? "app_demo_2026", connectionLimit: 8 },
  },
  warehouse: {
    url: env.REPORT_URL_OVERRIDE || url("REPORT"),
    schema: "dw",
    max: 2,
    mysql: { ...mysqlBase, database: env.DW_NAME || "committee_dw", user: env.DW_USER || "committee_report",
      password: env.DW_PASSWORD ?? "report_demo_2026", connectionLimit: 2 },
  },
  etl: {
    url: env.ETL_URL_OVERRIDE || url("ETL"),
    mysql: { ...mysqlBase, user: env.ETL_USER || "committee_etl", password: env.ETL_PASSWORD ?? "etl_demo_2026" },
  },
};
