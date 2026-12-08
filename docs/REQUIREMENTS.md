# CommitTask Requirements Baseline

**System:** CommitTask — Committee Task Monitoring and Attendance System  
**Program / Course:** PLV BSIT 3-11 · IM103 (IT EL 5 – Advanced Information Management)  
**Workspace:** `CommitTask_Dev` (isolated copy of `system/committee-system`)

---

## 1. Functional Requirements

| ID | Area | Requirement | Current Implementation |
|---|---|---|---|
| FR-01 | Authentication & Roles | Support three roles (`member`, `head`, `admin`) using institutional ID + password (`scrypt` salted hashes, stateless HMAC tokens). | `backend/auth.mjs`, `backend/server.mjs`, `src/app/pages/login.*` |
| FR-02 | Task Lifecycle | Keep progress (`Pending`, `Ongoing`, `Done`) separate from review (`Not submitted`, `Awaiting review`, `Returned`, `Approved`). Return requires feedback (>= 3 chars). Proof photo required to submit. | `src/app/core/domain.ts`, `src/app/pages/tasks.ts`, `task-detail.*`, `task-form.ts` |
| FR-03 | Role Boundaries | Members work on and submit own assigned tasks; Heads create/edit/delete unsubmitted tasks, manage events, and approve/return submissions for their own committees; Admins manage accounts/committees, view audit/analytics/all-records, and cannot assume head-only task mutations. | `src/app/core/domain.ts`, `src/app/routes.ts`, `database/pg/03_roles.sql` |
| FR-04 | Attendance & QR | Support QR scanning (camera via `jsqr` + fallback test token) and head-recorded manual attendance with attribution. Enforce event time window (Asia/Manila -> UTC) and single time-in per member per event. | `src/app/pages/scan.*`, `events.*`, `event-detail.*`, `attendance.ts` |
| FR-05 | Offline-First Sync | Queue task and attendance mutations in IndexedDB (`@ionic/storage`), auto-retry with exponential backoff (5s-60s), handle replay idempotency via `processed_operations`, and flag revision conflicts without losing data. | `src/app/core/store.ts`, `backend/server.mjs`, `src/app/pages/sync.*` |
| FR-06 | Reports & Exports | Export CSV (formula-injection safe) and PDF reports for tasks and attendance scoped to accessible committees and Manila date ranges. | `src/app/pages/reports.*`, `attendance.ts`, `src/app/core/export.ts` |
| FR-07 | Admin All-Records Explorer | Provide paginated, filterable server-backed search across all 15,000+ historical and current tasks with live status KPI tiles. | `GET /api/admin/tasks`, `src/app/pages/tasks.ts` |
| FR-08 | BI Analytics Dashboard | Serve star-schema warehouse analytics (`BI-V01` status, `BI-V02` monthly attendance, `BI-V03` backlog per committee) using a read-only warehouse DB account. | `GET /api/analytics`, `backend/etl.mjs`, `src/app/pages/dashboard.ts` |
| FR-09 | Android Mobile Client | Provide an offline-capable Android WebView wrapper (`CommitTask`) built via GitHub Actions with camera/file-picker permissions and adaptive `C` launcher icon. | `android-client/`, `.github/workflows/build-apk.yml` |

## 2. Non-Functional & Architecture Requirements

| ID | Category | Requirement |
|---|---|---|
| NFR-01 | Dual-Engine DB | Preserve compatibility with PostgreSQL 16/17 (local + Supabase Session Pooler) and MariaDB 10.4 (XAMPP) via `backend/db.mjs`. |
| NFR-02 | Security & RLS | Maintain 4 least-privilege DB roles (`role_app`, `role_etl`, `role_report`, `role_backup`), PostgreSQL RLS (`app.user_id`), and Supabase `anon`/`authenticated` hardening. |
| NFR-03 | Data Integrity | Maintain UTC storage with Asia/Manila boundary conversion, optimistic concurrency (`revision`), audit triggers, and atomic transactional ETL refresh. |
| NFR-04 | Proof Storage | Store proof images in private Supabase Storage `proofs` bucket (<= 1 MB, JPEG/PNG/WebP, 12-hour signed URLs) when configured; keep inline fallback for local/MariaDB. |
| NFR-05 | Visual Identity | Preserve brand greens (`#17665d`, `#16665e`, `#2e8a7e`, `#0f3b36`) + lime accent (`#c5e063`), Geist/Geist Mono typography, light & dark modes, and desktop + mobile responsiveness. |
| NFR-06 | Academic Integrity | Preserve synthetic-data boundaries, verified IM103 evidence outputs, and untouched baseline deliverables (`../system/committee-system`, `../Final_Package`). |
