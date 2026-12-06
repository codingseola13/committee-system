// Creates the PostgreSQL login accounts for each program and saves their
// connection URLs in .env (passwords are generated here, never written to SQL files).
// Run:  node database/pg/create-logins.mjs            (local, uses LOCAL_DB_URL)
//       node database/pg/create-logins.mjs supabase   (uses SUPABASE_DB_URL, writes SUPABASE_* URLs)
import pg from "pg";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const envPath = join(dirname(fileURLToPath(import.meta.url)), "..", "..", ".env");
process.loadEnvFile(envPath);
const target = process.argv[2] === "supabase" ? "SUPABASE" : "LOCAL";
const adminUrl = process.env[`${target}_DB_URL`];
if (!adminUrl) throw new Error(`${target}_DB_URL is missing in .env`);

const accounts = { APP: ["committee_app", "role_app"], ETL: ["committee_etl", "role_etl"], REPORT: ["committee_report", "role_report"], BACKUP: ["committee_backup", "role_backup"] };
const client = new pg.Client({ connectionString: adminUrl, ssl: /localhost|127\.0\.0\.1/.test(adminUrl) ? false : { rejectUnauthorized: false } });
await client.connect();
let env = readFileSync(envPath, "utf8");
for (const [key, [login, role]] of Object.entries(accounts)) {
  const password = randomBytes(15).toString("base64url");
  const exists = (await client.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [login])).rowCount;
  await client.query(`${exists ? "ALTER" : "CREATE"} ROLE ${login} LOGIN PASSWORD '${password}'`);
  await client.query(`GRANT ${role} TO ${login}`);
  const u = new URL(adminUrl);
  // Supabase pooler user names look like "postgres.<project-ref>"; keep the suffix for our roles.
  const suffix = u.username.includes(".") ? u.username.slice(u.username.indexOf(".")) : "";
  u.username = login + suffix;
  u.password = password;
  const line = `${target}_${key}_DB_URL=${u.toString()}`;
  env = env.match(new RegExp(`^${target}_${key}_DB_URL=.*$`, "m")) ? env.replace(new RegExp(`^${target}_${key}_DB_URL=.*$`, "m"), line) : `${env.trimEnd()}\n${line}\n`;
  console.log(`${login}: ready (member of ${role})`);
}
writeFileSync(envPath, env);
await client.end();
console.log(`Saved ${target}_*_DB_URL entries in .env`);
