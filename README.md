# Committee Task Monitoring and Attendance System

Ionic 9 / Angular 21 app for the PLV BSIT 3-11 committee project, backed by a Node.js 24 / Express API. Supports **PostgreSQL 16/17 (local or Supabase)** with Row Level Security (RLS) and optional Supabase Storage for proof photos, as well as the original **MariaDB 10.4 (XAMPP)** + async replica setup.

It covers task assignments, photo proof, event QR/manual attendance, committee and account management, CSV/PDF reports, offline queueing in IndexedDB with auto-sync retry, and an administrator analytics dashboard backed by a star-schema data warehouse.

```
Ionic app (browser / WebView)  --HTTPS/HTTP JSON-->  Express API (:8101 / Render)
   IndexedDB cache + offline queue                       |-- OLTP: PostgreSQL (Supabase / local) or MariaDB (:3307)
                                                         |-- Storage: Supabase Storage "proofs" (or inline fallback)
                                                         |-- ETL (backend/etl.mjs) --> dw / committee_dw (star schema)
                                                         '-- MariaDB replica (:3308, read-only)
```

## Folder guide

| Folder | What is inside |
| --- | --- |
| `src/` | Ionic 9 / Angular 21 app (`src/app/core/domain.ts` rules are shared with the API) |
| `backend/` | `server.mjs` (API + static host + optional scheduled ETL), `db.mjs` (PG/MariaDB adapter), `repository.mjs`, `auth.mjs` (HMAC tokens), `storage.mjs` (Supabase Storage), `seed.mjs`, `etl.mjs` |
| `database/` | MariaDB SQL (`01_schema.sql` .. `05_warehouse.sql`) |
| `database/pg/` | PostgreSQL / Supabase SQL (`01_schema.sql` .. `07_storage_proofs.sql`) + `create-logins.mjs` |
| `replica/` | `my-replica.ini` and `setup-replica.mjs` for the MariaDB port-3308 replica |
| `im-tests/` | Automated evidence scripts: security (incl. RLS), performance, DR, ETL, replica, emerging tech, replay, load/scale |
| `evidence/` | Test outputs (JSON), screenshots, defects log (`evidence/` MariaDB, `evidence/pg/` local PG, `evidence/supabase/` Supabase) |
| `render.yaml` | Render Blueprint for one-service Singapore deployment |

## Quick Start (PostgreSQL / Supabase — default when `.env` is configured)

1. Copy `.env.example` to `.env` and set `LOCAL_DB_URL` (or `SUPABASE_DB_URL`) and `SESSION_SECRET`.
2. Apply the PostgreSQL schema in order: `01_schema.sql`, `02_logic.sql`, `05_warehouse.sql`, `03_roles.sql`, `04_indexes.sql`, `07_storage_proofs.sql` (plus `06_supabase_hardening.sql` on Supabase).
3. Create least-privilege DB logins (`committee_app`, `committee_etl`, `committee_report`, `committee_backup`):
   ```powershell
   node database/pg/create-logins.mjs          # local PG
   node database/pg/create-logins.mjs supabase # Supabase
   ```
4. Install, seed (~49,650 rows), load the warehouse, build the app, and start the server:
   ```powershell
   npm ci
   node backend/seed.mjs
   node backend/etl.mjs
   npm run build
   node backend/server.mjs
   ```
   Open http://localhost:8101. To run against Supabase locally: `DB_TARGET=supabase PORT=8102 node backend/server.mjs`.

### Optional: Supabase Storage for proof photos
Set `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` in `.env` (or Render). The API creates the private `proofs` bucket on startup, stores only `task_proofs.image_path` in Postgres, and issues 12-hour signed URLs after role scoping. When unset, proof photos fall back to inline `task_proofs.image_data`.

## Deploy on Render (Singapore)
1. Push this repo to GitHub and create a new **Blueprint** on Render pointing to `render.yaml`.
2. Enter the `sync: false` secrets in the Render dashboard (`SUPABASE_APP_DB_URL`, `SUPABASE_ETL_DB_URL`, `SUPABASE_REPORT_DB_URL`, and optionally `SUPABASE_URL` + `SUPABASE_SERVICE_KEY`).
3. `ETL_EVERY_MINUTES=30` automatically refreshes the `dw` warehouse every 30 minutes.

## Legacy Local Setup (Windows + XAMPP MariaDB)
1. Start XAMPP MariaDB on port 3307 (`skip-grant-tables` off, `log-bin=mysql-bin` on).
2. Load `database/01_schema.sql`, `02_logic.sql`, `05_warehouse.sql`, `03_roles.sql`, `04_indexes.sql`.
3. Run with `DB_ENGINE=mariadb`:
   ```powershell
   $env:DB_ENGINE="mariadb"; node backend/seed.mjs; node backend/etl.mjs; node backend/server.mjs
   ```
4. Optional MariaDB replica on port 3308: `mysqld --defaults-file=replica/my-replica.ini --standalone`, then `node replica/setup-replica.mjs`.

## Demo accounts
All seeded accounts use password `demo123` (stored as salted `scrypt` hashes).

| Role | Institutional ID | Name |
| --- | --- | --- |
| Member | `2026-001` | Alex Rivera |
| Committee head | `FAC-001` | Jamie Santos |
| Committee head | `FAC-002` | Morgan Reyes |
| Administrator | `ADM-001` | Taylor Cruz |

## Tests & Evidence
- Unit tests (33 tests): `npm test`
- IM103 evidence suite: `im-tests/security-test.mjs`, `perf-test.mjs`, `dr-test.mjs` / `dr-test-pg.mjs`, `etl-test.mjs`, `replica-test.mjs`, `memory-engine-test.mjs` / `unlogged-test.mjs`, `replay-test.mjs`.

## Notes & Limits
- All seeded names, student IDs, tasks, and attendance records are synthetic. Do not enter real student records.
- Browser IndexedDB cache is not encrypted on disk; sign out on shared devices.
- Native Android `.apk` packaging is not included (runs in mobile/desktop browser).
