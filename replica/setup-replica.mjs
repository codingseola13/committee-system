// One-time setup: copy committee_db + committee_dw to the replica (port 3308)
// and start asynchronous binlog replication from the primary (port 3307).
// Prerequisites: primary has log-bin + server-id=1 in C:/xampp/mysql/bin/my.ini,
// replica started with: mysqld --defaults-file=replica/my-replica.ini --standalone
// Run: node replica/setup-replica.mjs
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const BIN = process.env.MARIADB_BIN || "C:/xampp/mysql/bin";
const here = dirname(fileURLToPath(import.meta.url));
const sql = (port, input) =>
  execFileSync(join(BIN, "mysql.exe"), ["-uroot", "-h127.0.0.1", `-P${port}`], { input, stdio: ["pipe", "pipe", "pipe"] }).toString();

// 1. replication account on the primary
sql(3307, `DROP USER IF EXISTS 'committee_repl'@'127.0.0.1';
CREATE USER 'committee_repl'@'127.0.0.1' IDENTIFIED BY 'repl_demo_2026';
GRANT REPLICATION SLAVE ON *.* TO 'committee_repl'@'127.0.0.1';`);

// 2. consistent snapshot with the binlog position written into the dump
const dump = execFileSync(join(BIN, "mysqldump.exe"), [
  "-uroot", "-h127.0.0.1", "-P3307", "--single-transaction", "--master-data=1",
  "--routines", "--triggers", "--databases", "committee_db", "committee_dw",
], { maxBuffer: 512 * 1024 * 1024 });

// 3. load it on the replica, recreate the same database accounts, point it at the primary
sql(3308, "STOP SLAVE; RESET SLAVE ALL;");
sql(3308, dump);
sql(3308, readFileSync(join(here, "..", "database", "03_roles.sql")));
sql(3308, `CHANGE MASTER TO MASTER_HOST='127.0.0.1', MASTER_PORT=3307,
  MASTER_USER='committee_repl', MASTER_PASSWORD='repl_demo_2026'; START SLAVE;`);

console.log(sql(3308, "SHOW SLAVE STATUS\\G").split("\n")
  .filter((l) => /Slave_IO_Running|Slave_SQL_Running:|Seconds_Behind_Master|Last_Error|Master_Log_File/.test(l)).join("\n"));
