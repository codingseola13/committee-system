# Committee Task Monitoring and Attendance System

Ionic 9 / Angular 21 app for the PLV BSIT 3-11 committee project, backed by a Node.js/Express API and a **MariaDB 10.4 database (XAMPP)**. It covers task assignments, photo proof, event attendance, committee records, reports and an administrator analytics dashboard that reads from a data warehouse.

```
Ionic app (browser / Android WebView)  --HTTP JSON-->  Express API :8101  -->  MariaDB committee_db :3307
   IndexedDB cache + offline queue                                         |-->  replica :3308 (read-only)
                                                       ETL (backend/etl.mjs) -->  committee_dw (star schema)
```

## Folder guide

| Folder | What is inside |
| --- | --- |
| `src/` | Ionic/Angular app (the `core/domain.ts` rules are shared with the API) |
| `backend/` | `server.mjs` (API), `repository.mjs` (SQL mapping), `auth.mjs`, `seed.mjs`, `etl.mjs` |
| `database/` | `01_schema.sql`, `02_logic.sql` (triggers, procedures, views), `03_roles.sql`, `04_indexes.sql`, `05_warehouse.sql` |
| `replica/` | `my-replica.ini` and `setup-replica.mjs` for the port-3308 replica |
| `im-tests/` | Evidence scripts: performance, security, recovery, ETL, replica, in-memory, replay |
| `evidence/` | Output of those scripts (JSON), screenshots, defects log |

## Setup (Windows + XAMPP)

1. XAMPP MariaDB must listen on port 3307 (this laptop's `my.ini`) with `skip-grant-tables` **off** and `log-bin=mysql-bin` **on** (needed for the replica). Start MySQL in the XAMPP Control Panel.
2. Create the databases and accounts. Run these in this folder (`mysql` is `C:\xampp\mysql\bin\mysql.exe`):

```powershell
mysql -uroot -h127.0.0.1 -P3307 -e "source database/01_schema.sql"
mysql -uroot -h127.0.0.1 -P3307 -e "source database/02_logic.sql"
mysql -uroot -h127.0.0.1 -P3307 -e "source database/05_warehouse.sql"
mysql -uroot -h127.0.0.1 -P3307 -e "source database/03_roles.sql"
mysql -uroot -h127.0.0.1 -P3307 -e "source database/04_indexes.sql"
```

3. Install, seed (about 50,000 rows), load the warehouse, build the app, start the API:

```powershell
npm ci
node backend/seed.mjs
node backend/etl.mjs
npm run build
node backend/server.mjs
```

Open http://localhost:8101. The API serves the built app. For live frontend editing, run `npx ionic serve` (port 8100) with the API still running.

4. Optional replica: run `mysql_install_db.exe --datadir=<this folder>\replica\data`, start it with `mysqld --defaults-file=replica/my-replica.ini --standalone`, then `node replica/setup-replica.mjs`.

Connection settings come from environment variables (`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `PORT`, ...); see `backend/config.mjs`. The passwords in `03_roles.sql` are classroom examples only.

## Evidence scripts

With the API running: `node im-tests/perf-test.mjs`, `security-test.mjs`, `dr-test.mjs` (drops and restores `committee_db`), `etl-test.mjs`, `replica-test.mjs` (stops and restarts the primary), `memory-engine-test.mjs` (restarts the primary). Results go to `evidence/`.

## Demo accounts

Enter an institutional ID and password on the sign-in form. All seeded accounts use `demo123`; passwords are stored as salted scrypt hashes in MariaDB.

| Role | Institutional ID | Name |
| --- | --- | --- |
| Member | `2026-001` | Alex Rivera |
| Committee head | `FAC-001` | Jamie Santos |
| Committee head | `FAC-002` | Morgan Reyes |
| Administrator | `ADM-001` | Taylor Cruz |

The sample has three committees, twelve member accounts, two committee heads, one administrator, twelve tasks and four events. Reset demo data in More to recreate the sample and its currently open event. Reset removes local changes.

## Features by role

- **Member:** View assigned tasks, start work, attach one compressed photo, submit proof, see returned feedback, scan event QR codes, and check personal attendance.
- **Committee head:** Create assignments, edit unsubmitted tasks, delete pending tasks without proof, approve or return work, manage committee members, create and manage future events, record manual attendance, and export CSV/PDF reports.
- **Administrator:** Manage accounts and committees, inspect tasks and attendance, view audit activity, and export reports. Administrators cannot approve member tasks or enter attendance as a committee head.

Record changes are checked in `src/app/core/domain.ts`, including permissions. Task, event and committee edits use revisions so stale changes are rejected. The demo server tracks operation IDs to avoid applying a repeated queued change twice. Times are stored in UTC and entered/displayed in Asia/Manila time.

| Record | Create | Edit | Delete |
| --- | --- | --- | --- |
| Task | Head | Head, before submission | Head, pending and no proof |
| Event | Head | Head, future and no attendance | Head, future and no attendance |
| Committee | Admin | Name and description | Empty, no tasks or events |
| Account | Admin | Profile, role and status subject to history | Unreferenced accounts other than self |
| Membership | Head | Add or remove; unfinished work blocks removal | Not a separate record |
| Attendance | Member QR or head manual | Not supported | Not supported; history retained |

## Demonstrate a task and attendance

1. Sign in as Alex Rivera. Open Tasks, then **Prepare the venue checklist**. Add photo proof and submit the task.
2. Wait until Sync center shows the saved change. Sign out and use Jamie Santos's head account.
3. Open the same task to approve it or return it with a reason. In Events, open **Committee coordination session** to see the QR and record manual attendance for `2026-004`.
4. Open Reports to download CSV or PDF.

For QR time-in, scan that event's QR while signed in as a member. Browser camera access requires localhost or HTTPS and permission. The Scan page also includes a labeled QR simulation for a one-device demo; it does not claim a real camera scan.

## Demonstrate offline work and a conflict

1. As a committee head, open Sync center and turn on **Simulate offline mode** under Demo tools.
2. Approve a task awaiting review. The action stays in the local queue. Reload to show it was saved; sign-out is blocked while work is pending.
3. For a conflict demonstration, select **Simulate competing approval** before reconnecting.
4. Turn offline simulation off. The queued action is compared with the server version. A stale review is flagged instead of overwriting the earlier accepted outcome.

Offline simulation does not disconnect the computer. The app is not a PWA with a cached application shell: browser reloads still need the dev server running.

## Limits

- All seeded accounts share the demo password `demo123`, and sessions are kept in the API's memory (restarting the API signs everyone out).
- Everything runs on one laptop. The replica protects reads, not the laptop itself; keep a copy of the backup on another device.
- Traffic between the app and the API is plain HTTP on localhost; there is no TLS. The database files are not encrypted at rest.
- Failover is manual: the replica is read-only until someone promotes it.
- The browser cache (IndexedDB) is not encrypted, so a shared device can expose cached records until sign-out.
- Native Android install and camera QR scanning have not been tested on a physical phone.
- Do not enter real student records; all seeded names and IDs are fictional.
