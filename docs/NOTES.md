# Development notes

CommitTask keeps the member, committee head, and administrator interfaces in one standalone Angular 21 + Ionic 9 workspace backed by an Express API (`backend/server.mjs`) and a dual-engine database adapter (`backend/db.mjs`) supporting PostgreSQL 16 / Supabase (`public` + `dw` schemas with Row Level Security) and MariaDB (`committee_db` + `committee_dw`).

## Core Domain Rules

- Task progress (`Pending`, `Ongoing`, `Done`) is tracked separately from review state (`Not submitted`, `Awaiting review`, `Returned`, `Approved`). Returning a task requires feedback. Records with submission or attendance history cannot be permanently deleted.
- All timestamps are stored in UTC and converted to/from `Asia/Manila` (`+08:00`) at UI and ETL boundaries (`src/app/core/datetime.ts`). New task and event deadlines require future dates (while eligible edits to an overdue task may preserve its unchanged original deadline, and historical report date filters remain unrestricted).
- Attendance windows include both start and end timestamps. One confirmed time-in per member and event is enforced (`uq_attendance_event_user`). A static QR scan records a time-in but does not prove physical presence at the venue.

## Security, Isolation, and Offline Sync

- Authentication uses salted `scrypt` password hashes and HMAC-signed session tokens (`backend/auth.mjs`) kept strictly in `sessionStorage`, with failed-login rate limiting (`backend/rate-limit.mjs`). PostgreSQL enforces Row Level Security (`database/pg/03_roles.sql`) scoped per transaction via `asUser(pool, userId, ...)` and four least-privilege roles (`role_app`, `role_etl`, `role_report`, `role_backup`).
- Enrolled non-admin accounts (members and committee heads) keep committee-scoped offline caches in IndexedDB plus an expiring local offline session and Angular Service Worker (`ngsw-config.json`) asset prefetching (zero `/api/*` responses cached). Administrators remain online-only.
- Offline task transitions, event creation, and QR scanning queue locally and replay in order with idempotent `processed_operations`, optimistic revision checks, conflict review flags, and serialized per-event server-side reconciliation for out-of-order offline attendance (`pending_offline_attendance`).

## Proof Media and Remaining Verification

- Proof photos are validated for JPEG/PNG/WebP MIME types and a 1 MB compressed limit (`src/app/core/proof.ts`) to align with `domain.ts` and Supabase Storage (`backend/storage.mjs`).
- Physical Android APK camera/permission testing, MariaDB runtime verification, and hosted Render + Supabase end-to-end checks remain scheduled for Phase 10 once pending feature approvals (`DEC-03`–`DEC-06`) and device/deployment availability are settled.
