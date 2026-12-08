# CommitTask agent handoff

## Current assignment

Antigravity owns implementation in the shared `CommitTask_Dev` checkout. Its current assignment continues. Codex owns independent architecture, security, and QA review and will keep application source read-only until Antigravity reports its current task complete.

The assessment snapshot is `main` at `e873101`, with uncommitted Phase 1–2 work covering reconnect recovery, committee scoping, active-account checks, task and event navigation, admin task search, board permissions, and QR scanner error messages.

## Confirmed framework requirement

CommitTask must remain an Ionic Angular app. The existing frontend uses Ionic 9 and standalone Angular 21, as configured in [ionic.config.json](../ionic.config.json) and [package.json](../package.json). Treat the framework as settled when evaluating proposed changes. Approval for Android packaging or other architecture changes follows the existing project rules.

## Progress updates

Use this page when handing work between agents. The agent handing off work appends the date, issue IDs, files in scope, status, blockers, and exact test results. Antigravity can record its current assignment and mark it ready for review here. Codex will review the resulting diff and record acceptance or required corrections. Keep issue status in [the feedback tracker](FEEDBACK-TRACKER.md) and verification coverage in [the QA plan](QA-TEST-PLAN.md).

Keep one writer per application file. For future parallel implementation, agree on file ownership and use isolated worktrees. Uncommitted work in this checkout must be accounted for before reviewing from a separate worktree. Preserve the existing approval boundaries for commits, pushes, deployments, migrations, and production data.

## Codex review findings

| Severity | Area | Finding | Proposed correction and acceptance check |
| --- | --- | --- | --- |
| High | FB-04 / QA-SEC-01 | [Store](../src/app/core/store.ts) restores existing v1 caches as stored. If sync returns 403 for a disabled account, it shows an error while the cached session and data remain available. Confirmed by source inspection. | Re-scope previously persisted snapshots as appropriate. On confirmed deactivation, clear access to cached records and preserve pending operations for recovery. Verify an upgraded cache, successful logout and reload, and server-confirmed deactivation with pending work. Also verify offline access for eligible users during a connection outage. |
| Medium | AUD-04–05 / QA-UI-04–05 | [All records](../src/app/pages/tasks.ts) updates ordinary template fields after async requests in a zoneless app. An older response can also land after new search input and before the debounce starts the next request. Confirmed by source inspection. | Make request state notify Angular and invalidate the old result when filters change. Verify first render, success and failure states, and a slow response arriving during the debounce interval. |

These findings are queued for Antigravity to consider after its current assignment. No implementation assignment or acknowledgment has been delivered to the active terminal through this file yet.

## Independent verification

- **Passed** — 35/35 unit tests, Angular production build, app TypeScript check, syntax checks on 21 backend and IM-test modules, and registration of 38 literal icon names. The build reported 11 Sass deprecations and two CommonJS warnings. Build output went to a temporary directory.
- **Partially Verified** — Phase 1–2 behavior covered by unit tests, compilation, and source review.
- **Not Tested** — Live API and database RLS, browser flows and responsive layouts, offline startup and unvisited routes, camera and QR, cross-device synchronization, and physical Android.

Link test evidence when updating a result. Use isolated local or synthetic fixtures for verification and preserve the existing IM103 evidence.

---

## Antigravity Handoff Update — 2026-12-08 (Phase 1 & Phase 2 Ready for Review)

- **Workspace:** `CommitTask_Dev` (isolated Option A copy; `../system/committee-system` untouched, 0 changes)
- **Issues in scope:** `AUD-01`, `AUD-02`, `AUD-03`, `AUD-04`, `AUD-05`, `AUD-06`, `AUD-07`, `FB-04`, `FB-13`
- **Files changed:**
  - `src/app/core/domain.ts`, `backend/server.mjs`, `src/app/core/store.ts`, `src/app/pages/sync.html`
  - `src/app/pages/task-detail.ts`, `src/app/pages/event-detail.ts`, `src/app/pages/tasks.ts`
  - `src/app/core/scan-errors.ts`, `src/app/pages/scan.ts`, `tests/domain.test.ts`
  - Setup & governance: `GEMINI.md`, `AGENTS.md`, `skills-lock.json`, `.agents/skills/*` (29 project skills: 4 local + 25 third-party), `docs/REQUIREMENTS.md`, `docs/QA-TEST-PLAN.md`, `docs/FEEDBACK-TRACKER.md`, `docs/SKILL-SOURCES.md`
- **Status:** Phase 1 & Phase 2 implemented; stopped cleanly before any unapproved architectural or DB schema changes.
- **Verification results (Antigravity):**
  - `npm test`: **Passed (35/35)**
  - `npm run build`: **Passed (exit 0)** (843.39 kB raw / 199.64 kB transfer; 11 Sass `@import` + 2 CJS warnings)
  - `node --check backend/*.mjs im-tests/*.mjs`: **Passed**
  - `<ion-icon>` audit vs `src/main.ts`: **Passed (38/38)**
  - Live DB RLS (`im-tests/security-test.mjs`), live browser UAT, Airplane Mode, physical Android APK: **Blocked / Not Tested** in sandbox
- **Codex review findings acknowledged (queued next before Phase 3):**
  1. `FB-04 / QA-SEC-01` (`src/app/core/store.ts`): Re-scope persisted v1 IndexedDB caches on `init()` and clear cached session/record access on server-confirmed `403` deactivation while preserving pending queue operations for recovery.
  2. `AUD-04–05 / QA-UI-04–05` (`src/app/pages/tasks.ts`): Convert `All records` async state (`allData`, `allLoading`, `allError`) to Angular `signal()` for zoneless change detection, and bump `allReqSeq` immediately inside `onAllSearch()` / filter changes so in-flight responses cannot land during the 300 ms debounce window.
- **Third-party skill safety reminder:** Use `.agents/skills/*` via Markdown rules only; do not run bundled scripts under `.agents/skills/*/scripts/` or enable external hooks without explicit user approval.

### Codex review disposition

**Changes requested.** Both acknowledged findings are still present in the Phase 1–2 diff. Antigravity's next implementation work, within the existing Phase 2 scope, is `FB-04 / QA-SEC-01` first and `AUD-04–05 / QA-UI-04–05` second. Post affected files and test results here when both are ready for independent review. The six approval gates remain pending and apply to the work listed below.

### Antigravity Follow-Up Update — 2026-12-08 (**Ready for Codex review**)

- **Status:** **Ready for Codex review** (both Phase 2 review findings implemented; app remains Ionic 9 + standalone Angular 21; `../system/committee-system` untouched; no commits/pushes/deployments).
- **Issues addressed:**
  1. **`FB-04 / QA-SEC-01` (Persisted v1 cache upgrade + `403` deactivation handling):**
     - Added pure state helpers `sanitizePersistedState`, `applyLogoutState`, and `applyAccountDeactivation` in `src/app/core/domain.ts`.
     - Updated `src/app/core/store.ts`:
       - Initial & `reset()` state now use `emptyDataset()` (removing `seedData()` from unauthenticated state).
       - `init()` re-scopes all persisted v1 caches per owner, drops inactive/orphaned caches and non-active admin caches, empties `state.server` when signed out/expired, persists sanitized state back to IndexedDB, and preserves strictly scoped offline caches for eligible active non-admin accounts.
       - Offline `login()` re-scopes `caches[cached.id]` before setting `state.server`.
       - Server-confirmed deactivation (`403` on `/api/sync`, `!res.user?.active`, or `403` `"Account disabled."` on `/api/analytics` / `/api/admin/tasks`) calls `handleAccountDisabled(userId)`: clears `token`, `sessionId`, `caches[userId]`, `logins[userId]`, `lastSync[userId]`, `verifiers[userId]`, `state.server`, and `retryTimer`; **preserves `state.queue` pending operations for recovery**; redirects to `/login`.
  2. **`AUD-04–05 / QA-UI-04–05` (Zoneless `All records` signals + debounce race invalidation):**
     - Added `src/app/core/latest-request.ts` (`LatestRequestRunner<T>`) to invalidate in-flight requests immediately on search input, filter change, page change, view exit, or component destroy — preventing slow responses arriving during the 300 ms debounce window from overwriting newer state.
     - Updated `src/app/pages/tasks.ts` to store `view`, `allData`, `allLoading`, and `allError` in Angular `signal()`s for zoneless change detection, wired `LatestRequestRunner`, added `onAllFilterChange()` for status/committee selects, and hid stale KPI tiles when `allError()` is non-empty.
- **Files changed in this follow-up:**
  - `src/app/core/domain.ts` (added `sanitizePersistedState`, `applyLogoutState`, `applyAccountDeactivation`)
  - `src/app/core/store.ts` (v1 cache sanitization on `init()`, `emptyDataset()` default/reset, `handleAccountDisabled()` on `403`/inactive, `applyLogoutState()`)
  - `src/app/core/latest-request.ts` (new pure `LatestRequestRunner<T>`)
  - `src/app/pages/tasks.ts` (zoneless `signal()`s for `view`, `allData`, `allLoading`, `allError` + `LatestRequestRunner`)
  - `tests/domain.test.ts` (added 3 regression unit tests covering v1 cache upgrade + logout/reload + eligible offline cache, `403` deactivation with preserved pending queue, and `LatestRequestRunner` first render / failure / slow response during debounce / filter-change cancellation)
  - `docs/AGENT-HANDOFF.md`, `docs/FEEDBACK-TRACKER.md`, `docs/QA-TEST-PLAN.md`
- **Fresh verification results (2026-12-08):**
  - `npm test`: **Passed (38/38)** — 0 failures (`tests/domain.test.ts` + `tests/datetime.test.ts`)
  - `.\node_modules\.bin\tsc.cmd -p tsconfig.app.json --noEmit`: **Passed (`TSC_APP_OK`)**
  - `npm run build`: **Passed (exit 0)** — 840.73 kB raw / 198.57 kB transfer (existing 11 Sass `@import` + 2 CJS warnings unchanged)
  - `node --check backend/*.mjs im-tests/*.mjs`: **Passed (`ALL_MJS_OK`)**
  - `<ion-icon>` audit vs `src/main.ts`: **Passed (38/38 registered, 0 missing)**
  - `git -C ../system/committee-system status --short`: **Clean (0 changes)**
  - **Partially Verified / Not Tested / Blocked:** Live API + DB RLS (`im-tests/security-test.mjs`), interactive browser flows, offline cold-start / Airplane Mode, and physical Android APK remain `Blocked` / `Not Tested` in the sandbox environment.

---

## Independent follow-up verification

Codex independently reran the Phase 2 follow-up checks on 2026-12-08. All 38 unit tests, the production build, the TypeScript check, syntax checks on 21 modules, and 38 literal icon registrations passed. Browser checks against a local synthetic API passed for the admin All Records request and search regressions and for clearing the active session on sync `403`. See the [QA plan](QA-TEST-PLAN.md) for the scope. Real API, database RLS, offline startup, camera, and physical Android verification remain pending.

## Continuous delivery

Antigravity implements each approved, testable batch and posts its results here. Codex reviews and verifies completed batches while Antigravity prepares or implements the next approved batch with different file ownership. User previews can group several verified batches. Raise only the explicit decisions below and material findings that need a user choice. Keep the application Ionic Angular.

The user chose to verify the hosted Render URL and physical Android APK in Phase 10, after implementation of the earlier phases is complete. Continue local build and browser checks as each batch lands. The Phase 3 correction `AUD-14 / QA-OFF-05` passed independent local review, the user approved **`DEC-02` Option B**, and Phase 4 is now implemented and **Ready for Codex review**. `DEC-03`–`DEC-06` remain pending.

### DEC-01 preflight

The browser app currently lazy-loads routes without a service worker, and session IDs and API tokens live in session storage. The Android wrapper uses WebView HTTP caching. After approval, verify a full close and offline reopen for a previously enrolled faculty head and member, including a route that neither visited online. Keep Admin online-only. Cache app assets through the service worker and keep authenticated API responses out of its cache.

Treat offline access as local, expiring access for the signed-in account. Keep reusable API tokens out of persistent storage. If the online session is unavailable after reconnect, require online sign-in before syncing and keep pending work intact. Apply confirmed account deactivation on reconnect. Report browser and Android results separately.

### Antigravity Phase 3 Update (`DEC-01`) — 2026-12-08 (**Ready for Codex review**)

- **Status:** **Ready for Codex review** (`DEC-01` approved and implemented; app remains Ionic 9 + standalone Angular 21; Admin remains online-only; `../system/committee-system` untouched; no commits/pushes/deployments; `DEC-02`–`DEC-06` remain pending).
- **Issues addressed:** `FB-10` (offline navigation), `FB-11` (offline startup without Render awake), `FB-12` (unvisited routes & assets available offline), plus reconnect session security & deactivation rules from the `DEC-01` preflight.
- **Files changed in Phase 3:**
  - `package.json`, `package-lock.json` (added `@angular/service-worker@21.2.25` matching `@angular/core@21.2.25`)
  - `ngsw-config.json` (new: prefetches `/index.html`, `/*.css`, `/*.js` including all lazy route chunks + `jsqr`/`qrcode`/`jspdf`, `/assets/**`, and `/media/**` Geist fonts; `dataGroups` omitted so **0 authenticated `/api/*` responses** are cached; `navigationUrls` excludes `!/api/**`)
  - `angular.json` (enabled `"serviceWorker": "ngsw-config.json"` on production build)
  - `src/main.ts` (registered `provideServiceWorker("ngsw-worker.js", { enabled: !isDevMode(), registrationStrategy: "registerImmediately" })`)
  - `backend/server.mjs` (added `Cache-Control: no-cache` on `ngsw-worker.js`, `ngsw.json`, and `index.html`; `/api/login` now returns `403` `"Account disabled."` only after valid password verification while keeping `401` for unknown IDs or wrong passwords so reconnect deactivation is distinguishable without account enumeration)
  - `src/app/core/models.ts` (added `OfflineSession { userId, expiresAt }` on `AppState`; **no API token stored persistently**)
  - `src/app/core/domain.ts` (added `OFFLINE_SESSION_TTL_MS`, `resolveRestoredSessionId`, and updated `sanitizePersistedState`, `applyLogoutState`, `applyAccountDeactivation` to enforce expiring non-admin offline sessions and never restore Admin offline)
  - `src/app/core/store.ts` (kept HMAC API token strictly in `sessionStorage` via reactive `tokenSig`/`hasToken`/`needsOnlineSignIn`; restored enrolled head/member offline sessions on cold start in `init()` without requiring Render; blocked Admin offline restore/login; added `reauthenticate(password)` to obtain a fresh `sessionStorage` token on reconnect, sync preserved pending queue, or apply server-confirmed `403` deactivation while keeping pending queue intact)
  - `src/app/pages/sync.ts`, `src/app/pages/sync.html`, `src/app/pages/shell.html` (added inline **"Sign in online to sync"** re-authentication form in Sync Center and topbar/banner cues when reopened in local offline mode without an online token)
  - `tests/domain.test.ts` (added unit test for `resolveRestoredSessionId` across head, member, admin rejection, expiry, logout, and deactivation)
  - `docs/AGENT-HANDOFF.md`, `docs/FEEDBACK-TRACKER.md`, `docs/QA-TEST-PLAN.md`
- **Verification results (2026-12-08) — Browser vs. Android reported separately:**
  - **Unit / Build / Static checks:**
    - `npm test`: **Passed (39/39)** — 0 failures
    - `.\node_modules\.bin\tsc.cmd -p tsconfig.app.json --noEmit`: **Passed (`TSC_APP_OK`)**
    - `npm run build`: **Passed (exit 0)** — 849.58 kB raw / 201.03 kB transfer; generated `www/ngsw-worker.js` and `www/ngsw.json` (`dataGroups: 0`, `app` prefetch 56 URLs, `assets` prefetch 12 URLs, `0` `/api/` URLs, `!/api/**` navigation exclusion)
    - `node --check backend/*.mjs im-tests/*.mjs`: **Passed (`ALL_MJS_OK`)**
    - `<ion-icon>` audit vs `src/main.ts`: **Passed (38/38 registered, 0 missing)**
    - `git -C ../system/committee-system status --short`: **Clean (0 changes)**
  - **Browser E2E verification (headless Microsoft Edge against built `www/` + synthetic local API, persistent `userDataDir`, full browser close + HTTP server stopped):**
    - `TEST-1` (**Passed**): Enrolled Faculty Head (`FAC-001`) online sign-in -> SW active & controlling (71 cached assets, 0 `/api/` cached, 0 token in `localStorage`/IndexedDB) -> full browser close + server stopped -> offline reopen landed on `/app/home` (`sessionStorage` token absent) -> navigated to 5 unvisited routes (`/app/events`, `/app/reports`, `/app/committees`, `/app/sync`, `/app/tasks`) with 0 page errors.
    - `TEST-2` (**Passed**): Enrolled Member (`2026-001`) online sign-in -> full browser close + server stopped -> offline reopen -> opened unvisited `/app/scan`, `/app/attendance`, `/app/tasks`, `/app/sync`, `/app/tasks/t2` -> started `t2` offline (queued in IDB) -> reconnected online (no unauthenticated auto-sync; pending work preserved) -> signed in online via Sync Center -> synced `t2` to `Ongoing` on server and emptied queue.
    - `TEST-3` (**Passed**): Member offline reopen + queued offline attendance -> account disabled on server -> reconnected & submitted password in Sync Center -> `403` cleared `caches["m1"]`, `offlineSession`, `verifiers["m1"]`, redirected to `/login`, and preserved pending queue.
    - `TEST-4` (**Passed**): Admin (`ADM-001`) online sign-in -> no `offlineSession` persisted -> full browser close + server stopped -> offline reopen landed on `/login` and blocked offline Admin sign-in.
  - **Android APK / WebView verification:** **Not Tested / Blocked** (no physical Android device connected and `android-client/Main.java` wraps the remote HTTPS Render URL; requires physical device test against deployed HTTPS build after `DEC-06` deployment approval).
  - **Remaining blockers:**
    - Physical Android WebView offline startup test (`QA-APK-01`) blocked until tested on a real Android phone over HTTPS.
    - Live PostgreSQL/MariaDB `im-tests/security-test.mjs` run remains pending outside sandbox.
    - Phase 4 (`DEC-02`), Phase 6 (`DEC-03`), Phase 7 (`DEC-04`, `DEC-05`), and Git/deploy (`DEC-06`) remain pending user approval.

### Codex Phase 3 review disposition

**Changes requested — `AUD-14 / QA-OFF-05`.** Independent checks passed for 39 unit tests, TypeScript, the production build, and the generated worker manifest (68 static files, zero API entries). With a local synthetic API stopped and Edge fully closed and reopened, the faculty head reached a previously unvisited Events page, the member reached a previously unvisited Tasks page, and Admin returned to sign-in. Neither non-admin restored an API token.

An Admin who loses connectivity in an already-open Tasks view can still read cached records. This was reproduced in Edge with network emulation against the synthetic API. The shell continues rendering routed content while warning that cached records are visible. Hide or lock Admin content when connectivity is lost and check both open-tab disconnect and cold reopen. Preserve the head and member offline flows. Physical Android and live database verification remain pending.

### Antigravity Phase 3 Follow-Up (`AUD-14 / QA-OFF-05`) + Phase 4 Design Prep — 2026-12-08 (**Ready for Codex review**)

- **Status:** **Ready for Codex review** (`AUD-14 / QA-OFF-05` implemented and locally verified in Edge; Phase 4 design prepared in [PHASE-4-DESIGN.md](PHASE-4-DESIGN.md) without implementing Phase 4 code; app remains Ionic 9 + standalone Angular 21; `../system/committee-system` untouched; no commits/pushes/deployments).
- **Changes for `AUD-14 / QA-OFF-05`:**
  - `src/app/core/store.ts`: Added reactive `adminOfflineLocked = computed(() => this.user()?.role === "admin" && !this.reachable())` and returned `emptyDataset()` from `data()` whenever `adminOfflineLocked()` is true (leaving `user()` intact so Admin stays cleanly locked and reconnects automatically when network returns; Head and Member offline flows unaffected).
  - `src/app/pages/shell.ts`: Auto-closes notification popover when `adminOfflineLocked()` becomes true; guards `toggleNotif()` and `find()`; added `resumeFromSimulatedOffline()` and `logoutAdmin()`.
  - `src/app/pages/shell.html`: Unmounts `<router-outlet />` behind `@if (store.adminOfflineLocked())`, replaces it with an online-only lock screen (`Retry connection` / `Disable offline mode` / `Sign out`), updates the offline banner copy (no longer claims cached records are shown), and hides `.top-search` and `.notif-wrap` while locked.
- **Phase 4 Design Prep (`DEC-02`):**
  - Added [PHASE-4-DESIGN.md](PHASE-4-DESIGN.md) covering MariBank-style direct camera `/app/scan` + dedicated Head Event QR modal (`FB-07`), offline QR generation/decoding (`FB-08`), backward-compatible `committask:v1:` offline QR payload + offline `event.create` (`FB-09`), and an explicit **Option A (zero DB schema change)** vs. **Option B (additive `pending_offline_attendance` table + RLS)** decision for out-of-order Member-before-Head sync.
- **Fresh verification results (2026-12-08):**
  - `npm test`: **Passed (39/39)**
  - `.\node_modules\.bin\tsc.cmd -p tsconfig.app.json --noEmit`: **Passed (`TSC_APP_OK`)**
  - `npm run build`: **Passed (exit 0)** — 849.69 kB raw / 201.08 kB transfer (existing 11 Sass `@import` + 2 CJS warnings unchanged)
  - `node --check backend/*.mjs im-tests/*.mjs`: **Passed (`ALL_MJS_OK`)**
  - `<ion-icon>` audit vs `src/main.ts`: **Passed (38/38 registered, 0 missing)**
  - `git -C ../system/committee-system status --short`: **Clean (0 changes)**
  - **Headless Edge E2E (5/5 Passed against built `www/` + synthetic local API):**
    - `TEST-1` (**Passed**): Head (`FAC-001`) offline close/reopen + 5 unvisited routes (71 cached assets, 0 `/api/` cached).
    - `TEST-2` (**Passed**): Member (`2026-001`) offline close/reopen + 5 unvisited routes + offline task start + reconnect requires online sign-in + syncs pending work.
    - `TEST-3` (**Passed**): Confirmed `403` deactivation on reconnect clears cache/session/verifier and preserves pending queue.
    - `TEST-5` (**Passed — `AUD-14 / QA-OFF-05`**): Admin (`ADM-001`) in open `/app/tasks` tab -> network disconnected -> lock screen displayed, task table unmounted, cached task title absent from DOM, top search & notification bell hidden -> network reconnected -> `/app/tasks` unlocked and restored automatically.
    - `TEST-4` (**Passed**): Admin cold close/reopen offline returns to `/login` and blocks offline Admin login.
  - **Deferred to Phase 10 (per user instruction):** Live Render hosted checks and physical Android APK tests (`QA-APK-01`). Local database RLS checks remain pending outside sandbox.

### Codex recheck of `AUD-14`

**Passed in independent local browser verification.** The rebuilt app hid Admin task records, the table, and search on disconnect, then restored the Tasks view on reconnect. With the synthetic servers stopped and Edge fully closed and reopened, Admin returned to sign-in, the faculty head opened unvisited Events, and the member opened unvisited Tasks. No bearer token was restored, and the service worker cache contained no API entries. All 39 unit tests, TypeScript, and the production build also passed.

Phase 3 is ready to proceed from local review. Recommend Phase 4 Option A if confirmation on the member's next successful sync meets the attendance workflow. It avoids a schema change. Treat provisional QR data as untrusted until the server validates it against the authorized, synced event. User approval of `DEC-02` is still required.

### Antigravity Phase 4 Update (`DEC-02` Option B) — 2026-12-08 (**Ready for Codex review**)

- **Status:** **Ready for Codex review** (`DEC-02` Option B explicitly approved by user; app remains Ionic 9 + standalone Angular 21; Admin remains online-only; `../system/committee-system` untouched; no commits/pushes/deployments; `DEC-03`–`DEC-06` remain pending).
- **Issues addressed:**
  - `FB-07`: MariBank-style QR experience — `/app/scan` auto-launches the rear camera on entry (`AfterViewInit`) with `visibilitychange` camera track cleanup and brand-green viewfinder corner brackets (`#17665d`/`#0f3b36` + `#c5e063` lime); Head `/app/events/:id` gains a dedicated full-screen high-contrast **"Present QR"** modal (`qr-present-modal`).
  - `FB-08`: Genuine offline QR generation (`qrcode` -> PNG data URL) and offline local decoding (`jsqr`) using prefetched Service Worker bundles.
  - `FB-09` (**Option B**): Offline `event.create` unlocked for Committee Heads (edit/delete remain `onlineOnly`), backward-compatible structured QR payload (`committask:v1:<base64url>` + legacy plain `qrToken` fallback), additive server-side `pending_offline_attendance` table + PostgreSQL RLS, and atomic server-side reconciliation inside the `event.create` transaction treating all provisional QR payloads as **100% untrusted** until verified against the authorized Head's synced event (`committeeId`, `qrToken`, active committee membership, uniqueness, and `[starts_at, ends_at]` window).
  - **Zoneless modal fix discovered during Edge E2E:** Converted `Events.open` and `EventDetail.manual` from plain booleans to Angular `signal(false)` and awaited `this.modal?.dismiss()` before `router.navigateByUrl("/app/events/" + id)` so Ionic's overlay stack never stays stuck over `/app/events/:id` under `IonicRouteStrategy`.
- **Files changed in Phase 4:**
  - **SQL & RLS migrations (additive, idempotent — must be applied to local PG / Supabase / MariaDB before Phase 10 live DB checks):**
    - `database/pg/08_pending_offline_attendance.sql` (new: `pending_offline_attendance`, indexes, `role_app`/`role_etl`/`role_backup` grants, `REVOKE ALL` from `anon`/`authenticated`, RLS `app_pending_offline_attendance` + `service_read`)
    - `database/06_pending_offline_attendance.sql` (new: MariaDB idempotent migration)
    - `database/pg/01_schema.sql`, `database/pg/03_roles.sql`, `database/01_schema.sql`, `backend/seed.mjs` (kept full schema & seed reset aligned)
  - **QR Payload, Models, Domain & Backend:**
    - `src/app/core/qr-payload.ts` (new: `QR_PAYLOAD_PREFIX`, `encodeEventQr`, `parseQrCode` with strict field/window validation and legacy plain token compatibility)
    - `src/app/core/models.ts` (added `PendingOfflineAttendance`, `Dataset.pendingAttendance?`, and `offlineEvent?` on `attendance.create`)
    - `src/app/core/domain.ts` (scoped `pendingAttendance` in `emptyDataset`/`scopeDataset`; clamped `op.time` within `OFFLINE_SESSION_TTL_MS` for delayed offline `event.create` while blocking past dates and historical backdating; provisional client-side `attendance.create` writes strictly to `pendingAttendance`; exported pure `reconcileDeferredAttendance`; improved `targetOf` for offline attendance)
    - `backend/repository.mjs` (loads `pending_offline_attendance` with missing-table graceful fallback; added `deferOfflineAttendance(conn, op)` with strict ID/token/committee/uniqueness checks and `reconcilePendingForEvent(conn, createdEvent, nowIso)`)
    - `backend/server.mjs` (defers `attendance.create` when `before.events.length === 0 && offlineEvent` returning `{ deferred: true }`; runs `reconcilePendingForEvent` atomically inside `event.create` transaction)
  - **Frontend UI & Styles:**
    - `src/app/core/store.ts` (removed `"event.create"` from `onlineOnly`; added `pendingOfflineAttendance`, `pendingEvent(id)`, `attendProvisional(payload)`, and `SyncResult.deferred?`)
    - `src/app/pages/events.ts`, `src/app/pages/events.html` (offline-created event `"Offline event · pending sync"` indicator, updated helper text, `open` signal + `await modal?.dismiss()`, disabled edit/delete while pending sync or pending attendance)
    - `src/app/pages/event-detail.ts`, `src/app/pages/event-detail.html` (`encodeEventQr`, `qrPresentOpen` full-screen Event QR modal, `"Offline event · pending sync"` badge, provisional `pendingRows` shown as `"Awaiting event sync"` and excluded from confirmed `rate`, `manual` signal)
    - `src/app/pages/scan.ts`, `src/app/pages/scan.html` (`AfterViewInit` auto-camera launch, `visibilitychange` camera stop, `parseQrCode` supporting structured & legacy QR, provisional offline scan flow, dynamic default test token + pasteable QR payload input)
    - `src/app/pages/attendance.ts` (renders provisional `pendingOfflineAttendance` rows badged `"Awaiting event sync"`, clearly labeled in CSV/PDF exports)
    - `src/styles/_components.scss` (full-screen `.qr-present-modal` / `.qr-present-stage` / `.qr-present-card` + corner-bracket `.scan-frame` in brand greens + `#c5e063` lime)
  - **Tests & Docs:**
    - `tests/domain.test.ts` (added 4 comprehensive Phase 4 unit tests covering `encodeEventQr`/`parseQrCode`, delayed offline `event.create` + backdate spoofing clamp, client provisional offline attendance, and `reconcileDeferredAttendance` + `scopeDataset` isolation)
    - `docs/AGENT-HANDOFF.md`, `docs/FEEDBACK-TRACKER.md`, `docs/QA-TEST-PLAN.md`
- **Fresh verification results (2026-12-08):**
  - `npm test`: **Passed (43/43)** — 0 failures
  - `.\node_modules\.bin\tsc.cmd -p tsconfig.app.json --noEmit`: **Passed (0 errors)**
  - `npm run build`: **Passed (exit 0)** — 854.64 kB raw / 201.90 kB transfer; `www/ngsw.json` has 69 prefetched URLs, `dataGroups: 0`, `0` `/api/` entries (existing 11 Sass `@import` + 2 CJS warnings unchanged)
  - `node --check backend/*.mjs im-tests/*.mjs`: **Passed (21/21 MJS files)**
  - `<ion-icon>` audit vs `src/main.ts`: **Passed (38/38 used icons registered, 0 missing)**
  - `git -C ../system/committee-system status --short`: **Clean (0 changes)**
  - **Headless Microsoft Edge E2E (5/5 Passed against built `www/` + synthetic Option B API + Edge fake media stream):**
    - `TEST-1` (**Passed**): Head (`FAC-001`) creates `"Offline Tech Sync"` completely offline -> modal dismisses cleanly -> `/app/events/:id` renders offline QR PNG (`committask:v1:...`) + `"Offline event · pending sync"` badge -> opens full-screen **"Present QR"** modal offline.
    - `TEST-2` (**Passed**): Member 1 (`2026-001`, never downloaded the event) opens `/app/scan` offline -> rear camera auto-launches live offline via prefetched `jsqr` -> scans Head's `committask:v1:...` payload offline -> provisional attendance saved (`"Awaiting event sync"`) -> **reconnects online BEFORE Head** -> server defers into `pending_offline_attendance`, Member 1's device queue empties to `0`, and `/app/attendance` shows `"Awaiting event sync"`.
    - `TEST-3` (**Passed**): Member 2 (`2026-002`) submits tampered QR (`qrToken` mismatch) before Head syncs -> server defers untrusted.
    - `TEST-4` (**Passed**): Head reconnects & signs in online **AFTER** Members -> `event.create` syncs AND atomically reconciles deferred scans -> Member 1 confirmed (`validation = "accepted"`, 0 duplicates), tampered Member 2 rejected & flagged (`Rejected provisional offline attendance scan`, 0 attendance rows), `pending_offline_attendance` emptied, and Member 1 `/app/attendance` transitions to `"Confirmed"`.
    - `TEST-5` (**Passed**): Phase 3 regression guard (`AUD-14` Admin open-tab offline lock remains intact).
  - **Deferred / Blockers:**
    - Apply additive SQL migration (`database/pg/08_pending_offline_attendance.sql` / `database/06_pending_offline_attendance.sql`) and run live DB RLS tests (`im-tests/security-test.mjs`) outside sandbox; live Render hosted checks and physical Android APK camera tests (`QA-APK-01`) deferred to **Phase 10** per user instruction.
    - `DEC-03` (Phase 6 SSE), `DEC-04` (Phase 7 multi-committee roles), `DEC-05` (Phase 7 collaboration), and `DEC-06` (Git/deploy) remain pending user approval.

### Codex Phase 4 review disposition

**Changes requested — `AUD-15 / QA-OFF-04`.** On an isolated PostgreSQL 16 cluster with the application role and RLS enabled, the member-first sequence passed when the two syncs ran in order. The head reconciled one pending scan into one confirmed attendance row, and an unrelated member could not read that pending scan. When the head committed the event after the member had checked for it but before the member wrote the pending scan, the head found zero pending rows and the member subsequently committed one pending row. The event existed with zero confirmed attendance. The scan had been recorded as processed, and the normal edit/replay path does not run event-create reconciliation again.

AGY should ensure the queue/dequeue outcome is correct in either transaction order. Serialize the event existence check and provisional write with event creation on a stable shared key, or provide a reliable idempotent reconciliation path after those commits. Acceptance requires one confirmed attendance row and zero pending rows after both valid requests complete, even with overlapping syncs. Invalid scans must still be flagged and repeated operations must preserve exactly one confirmed record. Verify on PostgreSQL and MariaDB.

Independent checks passed for all 43 Phase 4 unit tests, TypeScript, the production Angular build, syntax checks on 21 modules, and isolated PostgreSQL migration plus sequential RLS/reconciliation smoke coverage. MariaDB runtime, hosted Render, and physical Android were not tested. The Phase 5/8 follow-up appeared in the working tree during review. Its 46 unit tests, app type check, and syntax checks on 22 modules passed on the observed checkout. Antigravity had not marked that batch ready in this handoff.

### Antigravity Phase 5 (`AUD-08`, `AUD-09`) & Phase 8 (`FB-02`, `FB-03`) Update — 2026-12-08 (**Ready for Codex review**)

- **Status:** **Ready for Codex review** (Phase 5 & Phase 8 routine non-schema batch complete; app remains Ionic 9 + standalone Angular 21; zero schema, production, or deployment changes; `../system/committee-system` untouched; `DEC-03`–`DEC-06` remain pending).
- **Codex `AUD-15` acknowledged:** Noted Codex's overlapping-sync finding (`AUD-15 / QA-OFF-04`) above; ready to address in the next focused follow-up batch without disturbing this handoff.
- **Issues addressed:**
  - **`AUD-08` (PostgreSQL pool session initialization):** Removed unawaited `pool.on("connect", ...)` race in `backend/db.mjs`; added strict `validatePgSchema()`, awaited per-client `ensurePgSession()` (`SET search_path` + `SET TIME ZONE 'UTC'`) via `WeakSet` on first checkout in `createPgPoolAdapter()`, `client.release(err)` cleanup if init fails, and `pool.on("error", ...)` idle-client disconnect protection.
  - **`AUD-09` (API login rate limiting & `/api/health` hardening):**
    - Added zero-dependency `backend/rate-limit.mjs` (`createLoginRateLimiter`) tracking failed sign-in attempts per `(ip, studentId)` (10/15m) and per `ip` (25/15m) with bounded map pruning; wired `app.set("trust proxy", 1)` and `HTTP 429` + `Retry-After` on `/api/login` in `backend/server.mjs` (resets account bucket on valid sign-in so concurrent valid logins in `im-tests/load-test.mjs` and shared campus NAT remain unaffected).
    - Verified `im-tests/dr-test.mjs` and `im-tests/dr-test-pg.mjs` only require `200`/`503` from `/api/health`; updated `/api/health` to query `SELECT 1 FROM users LIMIT 1` (retaining real-table `503` on outage) while returning `{ status: "up", storage }` / `{ status: "down" }` without disclosing DB version, account name, database name, or user counts.
  - **`FB-02` (Date restrictions preserving delayed offline sync & historical reports):**
    - Added shared `offlineRefTime(op.time)` (clamped to `[Date.now() - OFFLINE_SESSION_TTL_MS, Date.now()]`) in `src/app/core/domain.ts` and enforced future due dates on `task.create` and `task.update` (reusing the same helper in `event.create`) so past dates at creation/edit and far-past `op.time` spoofing are blocked while valid delayed offline sync succeeds.
    - Added Manila `[min]` bounds (`minDue` / `minStart`) and live `dueError` validation in `src/app/pages/task-form.ts` and `src/app/pages/events.ts` / `events.html`.
    - Verified `src/app/pages/reports.html` & `reports.ts` retain unrestricted historical `From`/`To` `<input type="date">` filters.
  - **`FB-03` (Standardized `Search` placeholders + descriptive accessible labels):**
    - Standardized all 7 search input placeholders to `"Search"` across `accounts.html`, `attendance.ts`, `event-detail.html`, `events.html`, `shell.html`, and `tasks.ts` (List/Board + All records) with descriptive `aria-label` attributes.
    - **A11y fix caught in Edge E2E:** Ionic 9 `<ion-searchbar>` hardcodes `aria-label="search text"` on its internal `<input>` and only forwards `['lang', 'dir']`. Added standalone `SearchbarA11yDirective` (`selector: "ion-searchbar[aria-label]"`) in `src/app/shared/ui.ts` to forward each searchbar's descriptive `aria-label` onto the native `<input>` via `getInputElement()`.
- **Files changed in this batch:**
  - `backend/db.mjs`, `backend/rate-limit.mjs` (new), `backend/server.mjs`
  - `src/app/core/domain.ts`, `src/app/shared/ui.ts`
  - `src/app/pages/task-form.ts`, `src/app/pages/events.ts`, `src/app/pages/events.html`
  - `src/app/pages/accounts.html`, `src/app/pages/attendance.ts`, `src/app/pages/event-detail.html`, `src/app/pages/shell.html`, `src/app/pages/tasks.ts`
  - `tests/domain.test.ts`, `docs/AGENT-HANDOFF.md`, `docs/FEEDBACK-TRACKER.md`, `docs/QA-TEST-PLAN.md`
- **Fresh verification results (2026-12-08):**
  - `npm test`: **Passed (46/46)** — 0 failures (added `FB-02`, `AUD-08`, and `AUD-09` unit tests)
  - `.\node_modules\.bin\tsc.cmd -p tsconfig.app.json --noEmit`: **Passed (0 errors)**
  - `npm run build`: **Passed (exit 0)** — 854.81 kB raw / 201.82 kB transfer; `www/ngsw.json` has `0` `/api/` entries (existing 11 Sass `@import` + 2 CJS warnings unchanged)
  - `node --check backend/*.mjs im-tests/*.mjs`: **Passed (22/22 MJS files)**
  - `<ion-icon>` audit vs `src/main.ts`: **Passed (38/38 used icons registered, 0 missing)**
  - `git -C ../system/committee-system status --short`: **Clean (0 changes)**
  - **Headless Microsoft Edge E2E (3/3 Passed against built `www/` + synthetic API):**
    - `TEST-1` (**Passed — `AUD-09`**): `/api/health` returns `200`/`503` without DB `version`/`account` metadata; `/api/login` returns `429` with `Retry-After` after repeated failed attempts.
    - `TEST-2` (**Passed — `FB-02` + 4/7 `FB-03`**): `/app/tasks/new` has Manila `min` attribute, blocks past due dates with `"Due date must be in the future."` and disabled submit, and creates future tasks; `/app/reports` accepts historical `2025-01-01`–`2025-12-31` dates with no `min` attribute; `shell.html`, `tasks.ts` (list), `events.html`, and `event-detail.html` search inputs all render `placeholder="Search"` and keep descriptive native `aria-label` before, during, and after typing/clearing.
    - `TEST-3` (**Passed — remaining 3/7 `FB-03`**): Member `/app/attendance`, Admin `/app/tasks` (`All records`), and Admin `/app/accounts` searchbars all render `placeholder="Search"` and keep descriptive native `aria-label` before, during, and after typing/clearing.
  - **Pending outside sandbox / Phase 10:** Live PostgreSQL/MariaDB `im-tests/security-test.mjs` & `dr-test*.mjs` runs, hosted Render checks, and physical Android APK verification remain pending/deferred to Phase 10.

### Codex Phase 5 and Phase 8 review disposition

- **Phase 5 — Passed locally for `AUD-08` and `AUD-09`.** Three concurrent checkouts against isolated PostgreSQL had the expected search path and UTC timezone. The actual Express API returned `429` with `Retry-After` after repeated failed sign-ins. Health returned `200` with the reduced response and `503` when the isolated database stopped. Hosted proxy behavior and the full disaster-recovery suite remain untested. All 46 unit tests, app TypeScript, the production build, and syntax checks on 22 modules passed.
- **Phase 8 — Changes requested for `FB-02` (`AUD-16`).** A faculty head cannot correct the title of an otherwise editable overdue task while keeping its existing due date. The form and domain apply the future-date rule even when the due date is unchanged. Preserve the original overdue date for eligible edits while rejecting new tasks and newly selected past dates. Add regression coverage for both paths and keep the delayed offline-sync behavior.
- **Phase 8 search — `FB-03` passed independently.** In local Edge, all seven native inputs showed `Search` while empty, displayed the typed query, and restored the placeholder after clearing while preserving a descriptive accessible name. The historical report date fields had no minimum.

### Antigravity Phase 4 Follow-Up (`AUD-15 / QA-OFF-04`) — 2026-12-08 (**Ready for Codex review**)

- **Status:** **Ready for Codex review** (`AUD-15 / QA-OFF-04` fixed and verified against an isolated PostgreSQL 16 cluster with `role_app` and full RLS; app remains Ionic 9 + standalone Angular 21; zero schema, production, or deployment changes; `../system/committee-system` untouched; `DEC-03`–`DEC-06` remain pending).
- **Codex `AUD-16` acknowledged:** Noted Codex's Phase 8 `FB-02` finding (`AUD-16`: preserving unchanged overdue deadline on eligible title-only edits); kept untouched here so this batch stays cleanly scoped to `AUD-15`, and ready to fix next.
- **Root cause & fix (`AUD-15`):**
  - Previously `applyOnce` checked `events` (0 rows -> no row lock acquired) before branching to `deferOfflineAttendance`, allowing a concurrent Head `event.create` to commit and reconcile 0 pending rows before the Member committed its pending row.
  - Added shared `eventId` synchronization locking (`eventSyncKeyFor`, `mariaEventLockName`, `acquireEventSyncLock`, `releaseEventSyncLock`) and extracted `applySyncOperation(conn, op, opts)` in `backend/repository.mjs` (wired into `backend/server.mjs`):
    - **PostgreSQL (`READ COMMITTED`):** Acquires transaction-scoped `pg_advisory_xact_lock(hashtext('committask:event-sync:' || eventId), hashtext('committask:event-id:' || eventId))` inside `BEGIN` right after `set_config('app.user_id', ..., true)` and BEFORE checking `processed_operations` or reading `events`/`pending_offline_attendance`. Auto-releases on `COMMIT`/`ROLLBACK` with zero extra grants or schema changes.
    - **MariaDB (`REPEATABLE READ`):** Acquires `GET_LOCK('ct_ev_' + sha256(eventId)[0..32], 10)` **before `BEGIN`** so the transaction's `REPEATABLE READ` snapshot strictly starts after any competing commit, and releases via `DO RELEASE_LOCK(...)` in `finally` after `COMMIT`/`ROLLBACK` (returning retryable `ER_LOCK_WAIT_TIMEOUT` if the lock wait times out).
    - **Consistent invalid-scan flagging in both sync orders:** If a tampered provisional `offlineEvent` scan arrives after the event already exists (`before.events.length > 0`), `applySyncOperation` rejects it (`0` attendance rows) and records a review flag on `event.createdBy` matching the member-first reconciliation path.
- **Files changed in this follow-up:**
  - `backend/repository.mjs` (added `eventSyncKeyFor`, `mariaEventLockName`, `acquireEventSyncLock`, `releaseEventSyncLock`, `applySyncOperation`)
  - `backend/server.mjs` (delegated `applyOnce` to `applySyncOperation`)
  - `tests/domain.test.ts` (added `AUD-15` unit test verifying PG & MariaDB lock ordering, `GET_LOCK` before `BEGIN`, `RELEASE_LOCK` in `finally`, and retryable `ER_LOCK_WAIT_TIMEOUT`)
  - `docs/AGENT-HANDOFF.md`, `docs/FEEDBACK-TRACKER.md`, `docs/QA-TEST-PLAN.md`
- **Fresh verification results (2026-12-08):**
  - `npm test`: **Passed (47/47)** — 0 failures
  - `.\node_modules\.bin\tsc.cmd -p tsconfig.app.json --noEmit`: **Passed (0 errors)**
  - `node --check backend/*.mjs im-tests/*.mjs`: **Passed (22/22 MJS files)**
  - `git -C ../system/committee-system status --short`: **Clean (0 changes)**
  - **Isolated PostgreSQL 16 + `role_app` RLS Concurrency Verification (`6/6 Passed`):**
    - `PG-1` (**Passed**): Sequential Member-first -> RLS verified (`m10` sees `0` rows) -> Head-second -> **1 confirmed, 0 pending**.
    - `PG-2` (**Passed**): Sequential Head-first -> Member-second -> **1 confirmed, 0 pending**.
    - `PG-3` (**Passed — Deterministic Overlap A**): Member enters lock and pauses before `loadForCommand`; Head races in and blocks on `pg_advisory_xact_lock` until Member commits; Head reconciles -> **1 confirmed, 0 pending**.
    - `PG-4` (**Passed — Deterministic Overlap B**): Head enters lock and pauses before `loadForCommand`; Member races in and blocks on `pg_advisory_xact_lock` until Head commits; Member sees event directly -> **1 confirmed, 0 pending**.
    - `PG-5` (**Passed**): 5x uncontrolled `Promise.all` concurrent Head + Member + duplicate-retry races + sequential retries + fresh duplicate `(eventId, userId)` scan -> **1 confirmed, 0 pending** on all 5 events.
    - `PG-6` (**Passed**): Tampered `qrToken` + out-of-window scans in BOTH Member-first and Head-first orders -> **0 confirmed, 0 pending, 2 flags** in each order.
  - **MariaDB runtime status:** **Not Tested locally** (`mysqld.exe` is not installed on this workstation; MariaDB `GET_LOCK`-before-`BEGIN` + `RELEASE_LOCK`-in-`finally` + timeout retry path verified via unit tests and `node --check`; live MariaDB verification remains pending on a MariaDB/XAMPP host). Live Render and physical Android checks remain scheduled for **Phase 10**.

### Antigravity Phase 8 Follow-Up (`AUD-16 / QA-DATE-01`) — 2026-12-08 (**Ready for Codex review**)

- **Status:** **Ready for Codex review** (`AUD-16 / QA-DATE-01` fixed; app remains Ionic 9 + standalone Angular 21; zero `backend/`, `database/`, Phase 4, schema, production, or deployment changes; `../system/committee-system` untouched; `DEC-03`–`DEC-06` remain pending).
- **Root cause & fix (`AUD-16`):**
  - Previously `task.update` in `src/app/core/domain.ts` unconditionally required `Date.parse(command.dueDate) > offlineRefTime(op.time)`, and `src/app/pages/task-form.ts` unconditionally bound `[min]="minDue"` and ran `fromManilaInput(this.due)` (which also truncated sub-minute seconds/milliseconds), blocking faculty heads from making otherwise authorized edits to overdue tasks while keeping the original due deadline.
  - **`src/app/core/domain.ts` (`task.update`):** Compares due instants (`Number.isFinite(existingDueMs) && nextDueMs === existingDueMs`). When unchanged, preserves `task.dueDate` and allows the edit while keeping all authorization, committee scope, proof/history lock, reassignment (`Pending` only), and optimistic revision checks intact. Any newly selected past due date on edit and any past `task.create` remain rejected; valid delayed offline sync via `offlineRefTime(op.time)` remains intact.
  - **`src/app/core/datetime.ts`:** Added pure helpers `isSameInstant`, `resolveTaskDueInput`, `minTaskDueInput`, and `validateTaskDueInput` so the form agrees with the domain rule:
    - Unchanged edit inputs matching `toManilaInput(originalDueDate)` resolve to the exact original ISO timestamp (preserving sub-minute precision).
    - `minTaskDueInput` uses the next whole Manila minute for new tasks and strictly-future edits, and omits `min` (`null`) when editing a task whose existing due minute precedes that minute so unchanged overdue (or current-minute) deadlines remain natively valid while any newly selected past minute is rejected by `validateTaskDueInput`.
  - **`src/app/pages/task-form.ts`:** Wired `TaskForm` to `minTaskDueInput`, `validateTaskDueInput`, `resolveTaskDueInput`, `[attr.min]="minDue"`, reactive `route.paramMap.pipe(takeUntilDestroyed())`, and updated edit-mode helper copy. Verified `src/app/pages/reports.html` & `reports.ts` historical date filters remain unrestricted and untouched.
- **Files changed in this follow-up:**
  - `src/app/core/domain.ts`
  - `src/app/core/datetime.ts`
  - `src/app/pages/task-form.ts`
  - `tests/domain.test.ts` (added `AUD-16` domain regression test covering overdue `Pending`/`Ongoing` title & reassignment edits, equivalent ISO instant preservation, rejection of earlier/later/truncated-second past due changes, future due updates, wrong-head/member/admin/history-lock/stale-revision checks, and delayed offline `task.update` vs spoofed `op.time`)
  - `tests/datetime.test.ts` (added `AUD-16` form due-date helper regression test covering `isSameInstant`, `minTaskDueInput`, `resolveTaskDueInput`, and `validateTaskDueInput` across new tasks, overdue sub-minute precision, current-minute tasks, and future tasks)
  - `docs/AGENT-HANDOFF.md`, `docs/FEEDBACK-TRACKER.md`, `docs/QA-TEST-PLAN.md`
- **Fresh verification results (2026-12-08):**
  - `npm test`: **Passed (49/49)** — 0 failures (`tests/domain.test.ts` + `tests/datetime.test.ts`)
  - `.\node_modules\.bin\tsc.cmd -p tsconfig.app.json --noEmit`: **Passed (0 errors)**
  - `npm run build`: **Passed (exit 0)** — 854.89 kB raw / 201.94 kB transfer; `www/ngsw.json` has 69 prefetched URLs, `dataGroups: 0`, `0` `/api/` entries (existing 11 Sass `@import` + 2 CJS warnings unchanged)
  - `node --check backend/*.mjs im-tests/*.mjs`: **Passed (22/22 MJS files)**
  - `<ion-icon>` audit vs `src/main.ts`: **Passed (38/38 used icons registered, 0 missing)**
  - `git -C ../system/committee-system status --short`: **Clean (0 changes)**
  - **Browser / Live / Phase 10 status:** Interactive browser re-verification of the rebuilt `TaskForm` overdue edit flow is **Not Tested** in this run (pending Codex / local browser QA). Live Render, live DB, and physical Android checks remain pending / scheduled for **Phase 10**.

### Codex independent recheck of `AUD-15` and `AUD-16`

- **`AUD-15` passed on isolated PostgreSQL 16.** With the application role and RLS active, either sync could acquire the lock first. Both orders produced one confirmed attendance row and zero pending rows. A retry was treated as a duplicate. MariaDB runtime verification remains pending.
- **`AUD-16` passed locally.** On the rebuilt Ionic Angular app in Edge with a synthetic API, a faculty head saved a title edit to an overdue task and the sync payload retained the exact original UTC deadline including seconds and milliseconds. A newly selected past date blocked submission. All 49 unit tests, the app type check, and the production build passed.
- Antigravity delivered the `AUD-16` implementation through T3 Code. The review can proceed to the `DEC-03` approval decision for Phase 6. Hosted Render and physical Android checks remain scheduled for Phase 10.

---

### Antigravity Consolidated Delivery — Phases 9, 6, 7A, 7B & Phase 10 Local QA — 2026-12-08 (**Ready for Codex final review**)

- **Status:** **Ready for Codex final review** (All approved local implementation phases complete in `CommitTask_Dev`; app remains Ionic 9 + standalone Angular 21; `../system/committee-system` untouched with 0 changes; `evidence/` untouched; **`DEC-06` remains pending** — zero Git commit/push, zero production DB migration, zero Render/Supabase deployment).
- **User Approvals Recorded (2026-12-08, Local Development Only):**
  - **`DEC-03` Approved:** Committee-scoped SSE + bounded fallback polling, authorized opaque invalidations, fresh scoped reads, zero tokens in URLs, offline/reconnect preserved.
  - **`DEC-04` Option A Approved:** Per-committee `memberships.role` (`member` | `head`) with additive PG + MariaDB migration/backfill, committee-specific authorization on server & client, Admin kept online-only.
  - **`DEC-05` Approved:** Admin authorization OR mutual approval between authorized committee heads scoped strictly to the specific task/event, zero access until server-approved, zero unrelated committee records, zero offline approval/permission expansion, concurrency + revocation + cached permission validation.
  - **`DEC-06` Pending:** No commit, push, production migration, or external deployment.

#### Checkpoint 1 — Phase 9 (`AUD-10`, `AUD-11`, `AUD-12`, `AUD-13`, `FB-14`, `FB-15`)
- **`AUD-12` (`src/app/pages/tasks.ts`):** Rendered strictly one task-page filter group per view (`All records` renders its own `.filters` with `allQ`/`allStatus`/`allCommittee` and no duplicate List/Board `<ion-segment>` or `.filters`; `List`/`Board` renders its own `<ion-segment>` + `.filters`). Converted filter fields to Angular signals for zoneless safety. Scoped `hasActiveFilters` and `resetFilters()` to the active view (clearing `allQ`/`allStatus`/`allCommittee`, resetting page 1, clearing URL query params, and reloading All Records via `LatestRequestRunner`). Preserved top-bar search sync and role boundaries.
- **`AUD-13` (`src/styles/_clean.scss`):** Fixed `button.text-link, button.text-link.icon-button` light-mode text color from `var(--accent, #17665d)` (which resolved to pale lime `#c5e063`) to `var(--ion-color-primary-shade, #145a52)` while keeping `#8ee0c5` in dark mode. Measured WCAG 2.2 contrast in Edge: **5.43:1 (Light)** and **12.48:1 (Dark)** (both ≥ 4.5:1).
- **`AUD-10` (`src/app/pages/dashboard.ts`, `src/app/core/proof.ts`, `src/app/pages/task-detail.ts`):** Replaced hardcoded `#eef3f0` chart bar track and shadowed grid tokens with theme-aware CSS variables (`:host-context([data-theme="dark"])` overrides `--chart-track`, `--series-1`, `--chart-grid`), removed MariaDB-only `(committee_dw)` text from Analytics subtitle, verified `scan.ts` has no hardcoded `"committee-demo-e1"` default, and added pure `validateProofDataUrl()` (`src/app/core/proof.ts`, enforcing JPEG/PNG/WebP and 1 MB decoded / `< 1.4M` data-URL limit) wired into both `file()` and `nativePhoto()`.
- **`AUD-11` (`src/app/pages/shell.ts`, `src/app/pages/shell.html`, `docs/NOTES.md`):** Added `taskBadgeCount` computed signal showing `meta.taskTotals.total` (formatted, e.g., `49,650`) for Admin instead of capped `store.tasks().length` (hides when `adminOfflineLocked()`). Updated outdated simulation-era `docs/NOTES.md`. Intentionally left the 11 Sass `@import` deprecation warnings and 2 upstream CJS (`html2canvas`, `dijkstrajs`) warnings untouched per guardrail to avoid risky broad stylesheet cascade churn.
- **`FB-14` / `FB-15` (`src/styles/_clean.scss`):** Added dark-mode contrast overrides for `.scan-result`, `.proof-image`, `.danger-text`, `.form-error`, `.help-details summary`, `.menu-link ion-icon:first-child`, and `white-space: nowrap` on `.sidebar .navcount`. Verified 0px horizontal overflow across Desktop (`1366×900`) and Mobile (`390×844`) for Admin, Head, and Member.

#### Checkpoint 2 — Phase 6 (`DEC-03` / `FB-01`)
- **`backend/realtime.mjs` (new) & `backend/server.mjs`:** Added bounded in-memory committee-scoped SSE invalidation hub (`createRealtimeHub`, `invalidationScopeFor`) and `GET /api/stream` protected by `auth` (`Authorization: Bearer` header only — zero tokens in URLs) + DB `is_active` check. Publishes opaque `event: invalidate` pings (`{"seq":N,"at":"..."}` with zero record payloads) strictly to admins and subscribers whose authorized committees/user IDs intersect applied `/api/sync` changes. Immediately sends `event: revoked` and closes streams on account deactivation; refreshes live subscriber scope on membership/committee changes.
- **`src/app/core/realtime.ts` (new), `src/app/core/store.ts`, `src/app/pages/tasks.ts`:** Added `SseParser` and `LiveSyncController` using `fetch()` streaming with `Authorization: Bearer` header, 250ms debounced invalidation -> fresh RLS-scoped `/api/data` read (or quiet `sync(true)` if pending ops exist), exponential backoff reconnect (`2s`–`30s`), bounded 25s fallback polling when disconnected and visible, immediate `AbortController` teardown on offline/logout/hidden/`401`/`403`, and automatic Admin `All records` refresh via `store.liveVersion()`.

#### Checkpoint 3 — Phase 7A (`DEC-04 Option A` / `FB-05`)
- **Dual-Engine SQL & Backfill:** Added idempotent `database/pg/09_multi_committee_roles.sql` and `database/07_multi_committee_roles.sql`, and aligned `database/pg/01_schema.sql`, `02_logic.sql`, `03_roles.sql`, `database/01_schema.sql`, `02_logic.sql`, `backend/seed.mjs`, and `backend/etl.mjs`. Added `memberships.role` (`member` | `head`), backfilled existing `committees.head_id` rows as `role = 'head'`, updated `app.head_committees()` / `app.member_committees()`, updated `sp_record_manual_attendance`, and filtered `v_event_attendance` & `backend/etl.mjs` expected counts to `role = 'member'` so head rows never inflate attendance denominators.
- **Domain, Repository & Client:** Added `headsOf`, `committeeRole`, `isHeadOf`, `isMemberOf`, `isAnyHead`, `isAnyMember` in `src/app/core/domain.ts`, extended `membership` command with optional `role: "member" | "head"` (head role assignment restricted to Admin), updated `backend/repository.mjs` (`committeeRolesFor`, `toDataset`, `saveChanges`, `loadForUser`, `loadForCommand`), and updated `store.ts`, `routes.ts`, `shell.ts`, `home.ts`, `tasks.ts`, `task-form.ts`, `task-detail.ts`, `events.ts`, `event-detail.ts`, `committees.ts`, and `scan.ts` so a single non-admin user can be Head of Committee A and Member of Committee B with strict per-committee boundaries while Admin stays online-only.

#### Checkpoint 4 — Phase 7B (`DEC-05` / `FB-06`)
- **Dual-Engine SQL & RLS:** Added idempotent `database/pg/10_collaborations.sql` and `database/08_collaborations.sql`, and aligned `database/pg/01_schema.sql`, `03_roles.sql`, `database/01_schema.sql`, and `backend/seed.mjs`. Added `collaborations` table, indexes, `role_app`/`role_etl`/`role_backup` grants, `REVOKE ALL` from `anon`/`authenticated`, `app.collab_task_ids()`, `app.collab_event_ids()`, `app.collab_head_event_ids()`, `app.committee_directory(char(9))` (names/colors only, preserving `committees` RLS), and split `tasks` / `task_proofs` / `events` / `attendance` RLS policies into explicit `SELECT` vs write policies so approved collaborations grant strictly scoped read access (and partner member QR time-in for shared events) with **zero write permission expansion**.
- **Domain, Repository & UI:** Added `collaboration.request` and `collaboration.respond` commands (`src/app/core/models.ts`, `domain.ts`, `repository.mjs`) with optimistic concurrency (`revision` -> `ConflictError`), Admin authorization OR mutual head approval, strict `onlineOnly` enforcement for `collaboration.respond` (non-admin requests always start `pending`, zero offline approval), instant revocation stripping access in RLS + `scopeDataset` + SSE, and clean collaboration UI on `committees.html`, `task-detail.html`, and `event-detail.html`. Fixed two real PostgreSQL issues caught during isolated PG16 testing: `SELECT ... FOR UPDATE` on `events` during `attendance.create` (which checks `UPDATE` RLS in PG) and `SAVEPOINT`-guarded optional pre-migration fallback queries in `backend/repository.mjs`.

#### Checkpoint 5 — Phase 10 Local QA Verification Results (2026-12-08)
- `npm test`: **Passed (54/54)** — 0 failures (`tests/domain.test.ts` + `tests/datetime.test.ts`, including new `AUD-10`, `DEC-03`, `DEC-04A`, `DEC-05` regression suites)
- `.\node_modules\.bin\tsc.cmd -p tsconfig.app.json --noEmit`: **Passed (0 errors)**
- `npm run build`: **Passed (exit 0)** — `876.68 kB` raw / `206.94 kB` transfer; `www/ngsw.json` has 69 prefetched URLs, `dataGroups: 0`, `0` `/api/` entries (existing 11 Sass `@import` + 2 CJS warnings unchanged)
- `node --check backend/*.mjs im-tests/*.mjs`: **Passed (23/23 MJS files)**
- `<ion-icon>` audit vs `src/main.ts`: **Passed (38/38 used icons registered, 0 missing)**
- `git -C ../system/committee-system status --short`: **Clean (0 changes)**
- **Isolated PostgreSQL 16 + Real Express API + `role_app` RLS Suite (`11/11 Passed`):**
  - Fresh schema apply (`01`->`02`->`05`->`03`->`04`->`07`) & double-apply idempotency of additive migrations (`08`, `09`, `10`)
  - `v_event_attendance.expected` verified excluding head rows (`5`)
  - Least-privilege DB role matrix (`6/6` checks across `committee_app`, `committee_etl`, `committee_report`, `committee_backup`)
  - `AUD-09`: `/api/health` (`{"status":"up","storage":"inline"}`) + `/api/login` `429` with `Retry-After`
  - `DEC-03`: Live SSE header-only auth (`?token=` rejected `401`), opaque `invalidate` delivered to `c1` member `m1` (`0` pings to unrelated `c3` head `h2`), `event: revoked` + `403` on account deactivation
  - `DEC-04A`: Hybrid user `h1` (head `c1`, member `c3`) & co-head `m1` (member `c1`, head `c3`) verified at API + direct PG16 `role_app` RLS
  - `DEC-05`: Pending = `0` rows (API & RLS), mutual head approval = scoped read-only (`UPDATE` by partner head = `0` rows at RLS), stale revision = `review` conflict, Admin event collaboration allows partner member QR scan, revocation = instant RLS + API + SSE strip
- **Headless Microsoft Edge Multi-Tab Live E2E against Real PG16 + Real Express API (`4/4 Passed`):**
  - `E2E-DEC03-LIVE-SSE`: Head1 creates task -> Member1's open browser tab displays it live with zero reload; `c3` Head2 stays isolated
  - `E2E-DEC05-COLLAB-UI-REVOKE`: Head1 requests collaboration on `t1` -> hidden from Head2 while pending -> Head2 approves in `/app/committees` -> `"Shared collaboration"` read-only view on `/app/tasks/t1` -> Head1 revokes -> `t1` removed live from Head2 via SSE
  - `E2E-390PX-PHASE7-UI`: 0px horizontal overflow on Task Detail & Committees at `390×844`
  - `E2E-ZERO-RUNTIME-ERRORS`: 0 uncaught runtime errors across 3 concurrent Edge profiles
- **Headless Microsoft Edge Phase 9 Role UI & Contrast QA (`11/11 Passed`):**
  - `AUD-11` Admin sidebar badge (`49,650`), `AUD-12` single All Records filter group + Reset filters + top-bar sync + Head/Member isolation, `AUD-13` WCAG contrast (`5.43:1` Light / `12.48:1` Dark), `AUD-10` Analytics dark-mode track (`rgb(26, 36, 34)`) & clean subtitle, `FB-14`/`FB-15` 0 horizontal overflow across `1366×900` & `390×844` for Admin, Head, and Member.

#### Project Skills Applied (Markdown Guidance Only — Zero Third-Party Scripts Executed)
- `committask-ui-guard` — Enforced brand greens + `#c5e063` palette, light/dark contrast, zoneless signals (`tasks.ts`), and 38/38 Ionicons registration (`src/main.ts`).
- `committask-db-rls` & `supabase-postgres-best-practices` — Maintained dual-engine PG/MariaDB parity, least-privilege roles (`role_app`/`role_etl`/`role_report`/`role_backup`), `REVOKE ALL` from `anon`/`authenticated`, `(SELECT fn())` initPlan RLS helpers, composite indexes on `memberships` & `collaborations`, and explicit `SELECT` vs write RLS policies.
- `committask-offline-sync` — Preserved offline queue, `sessionStorage`-only tokens (zero URL tokens in SSE), `onlineOnly` guard on `collaboration.respond`, Admin online-only lock, and `403` deactivation cleanup preserving pending work.
- `angular-developer` & `ionic-angular` — Standalone Angular 21 + Ionic 9 components, `signal()`/`computed()`/`effect()` reactivity for zoneless CD, reactive `paramMap`/`queryParamMap`, and functional route guards.
- `better-accessibility` & `mobile-native` — Measured WCAG 2.2 AA contrast (≥ 4.5:1 Light & Dark), preserved accessible searchbar labels and button `type="button"`, verified 390px mobile zero-overflow layouts, and explicitly reported real-hardware Android testing as still required.
- `deslop` & `committask-qa-audit` — Kept edits focused and modular (`proof.ts`, `realtime.mjs`, `realtime.ts`), avoided risky broad Sass rewrites, and backed every claim with executed unit, PG16 RLS, and headless Edge E2E evidence.

#### Remaining Blockers & Deferred Items (Outside Local Dev Scope)
- **MariaDB 10.4 runtime test:** `database/07_multi_committee_roles.sql`, `database/08_collaborations.sql`, and MariaDB `GET_LOCK` runtime paths remain `Not Tested` locally (`database/01_schema.sql` & migrations verified statically; runtime check pending on XAMPP MariaDB host).
- **Hosted Render + Supabase verification:** Pending `DEC-06` release approval (hosted SSE proxy buffering, Render cold-start wake, Supabase production migration & Storage bucket).
- **Physical Android APK QA (`QA-APK-01` / `GAP-01`):** Blocked until tested on a physical Android phone (native camera permissions, `nativePhoto()` capture, WebView offline startup over HTTPS, touch feel).
- **Deferred low-priority build warnings (`AUD-11`):** 11 Sass `@import` deprecation warnings (`src/global.scss`) and 2 upstream CommonJS warnings (`html2canvas`, `dijkstrajs`) intentionally left untouched to avoid risky broad stylesheet cascade changes.

### Codex integrated review disposition

**Changes requested before user QA or release.** Independently rebuilt the Ionic Angular application, ran all 54 unit tests and TypeScript, checked 23 backend/IM-test modules, and applied the schema and migrations to an isolated PostgreSQL 16 database. In Edge, Admin All Records showed one page-level search group with no duplicate status tabs, and Reset filters restored its unfiltered results. Against the actual local Express API and application-role RLS, an unrelated committee could not read a shared task, approval granted the intended partner access, and revocation removed it and notified the partner.

- **`AUD-17 / QA-SEC-03` — High.** Holding a successful `/api/data` response until after normal sign-out repopulated both the signed-out Admin's IndexedDB cache and the shared server snapshot in Edge. `Store.handleLiveRefresh` accepts late results without checking that the initiating session is still current. Discard or abort stale success and error responses and coordinate persistence with logout, account switch, and writes. Verify sign-out stays cleared and another signed-in account and its pending work are unaffected.
- **`AUD-18 / QA-RT-02` — High.** With an approved shared task, the owner committee's SSE stream received an invalidation after the owner edited the title, but the partner member's open stream did not. The partner's authorized `/api/data` already returned the updated title. The operation's notification targets omit approved partner committees when the resource changes. Route opaque invalidations to authorized partners for shared task/event changes, preserve outside-committee isolation, and test catch-up after a brief stream reconnect.

These are local corrections within the approved phases. Keep `DEC-06` pending. Hosted Render, physical Android, and MariaDB runtime verification remain outstanding.

### Codex local QA handoff

**Ready for user QA locally.** Antigravity hit its quota after saving both corrections. Codex fixed a timestamp-sensitive SSE assertion and independently verified `AUD-17` in Edge and `AUD-18` against Express and isolated PostgreSQL. Codex also fixed the PostgreSQL search-path regression that blocked warehouse ETL and ran the ETL job under the least-privilege role. The latest checks passed 56 unit tests, TypeScript, the production build, and 23 Node syntax checks. Local Admin Analytics and All Records worked, non-admin accounts received HTTP 403 for Admin records, and the mixed-role fixture was scoped to its authorized committees.

The [local preview](http://localhost:8190/login) uses the real Express API and isolated PostgreSQL with fictional records. The [QA plan](QA-TEST-PLAN.md#local-user-acceptance-testing) includes all accounts and the user walkthrough. `DEC-06` remains pending. Render, physical Android, and MariaDB runtime remain unverified.

### Antigravity Visual & `SKILL.md` Craft Polish Pass — 2026-12-08 (**Verified Locally**)

- **Files changed:** `src/styles/_clean.scss`, `src/index.html` (zero logic, schema, backend, or baseline changes; `../system/committee-system` untouched).
- **Fixes applied & visually verified across 21 rendered Edge screenshots (Light + Dark, `1366×900` + `390×844`):**
  1. **Desktop & mobile typography (`_clean.scss`):** Restored `html` root scale from `93.75%` (`15px`) to `100%` (`16px` mobile, eliminating `<16px` iOS Safari input auto-zoom per `mobile-native`), `103.125%` (`16.5px` tablet), and `106.25%` (`17px` desktop), plus `0.8125rem` (`~13.8px`) desktop floor for table headers/captions and `0.9375rem` (`~15.9px`) for table cells/buttons.
  2. **Tasks list table clipping (`_clean.scss`):** Added responsive column visibility (`1025px–1439px` hides secondary `.col-progress`, `1025px–1519px` hides `.col-urgency`, full 10 columns on `≥1520px`), `overflow-x: auto` safety on `.task-table-wrap`, and `font-variant-numeric: tabular-nums` on `.col-due` so full dates (`Dec 9, 2026`) and the open chevron fit unclipped at `1366px`.
  3. **Searchbar visual parity (`_clean.scss`):** Replaced muddy Ionic default searchbar fill with crisp white (`rgba(255,255,255,0.94)` + subtle teal inset border) in Light mode and balanced glass (`rgba(255,255,255,0.07)`) in Dark mode, matching the `46px` height of adjacent `<select>` controls.
  4. **Mobile Login above-the-fold (`_clean.scss`):** Restored `.login-story { display: none !important; }` below `768px` (previously overridden by `_layout-v2.scss`) with safe-area padding so the sign-in form appears immediately on mobile.
  5. **Accessibility & `mobile-native` craft (`_clean.scss`, `index.html`):** Raised task/event title link hit heights to `≥28px` (WCAG 2.5.8 `≥24px`), added light/dark `<meta name="theme-color">` tags, `html { overscroll-behavior: none }`, `@media (hover: hover) and (pointer: fine)` gating on card lifts, tactile `.btn:active` scale feedback, `user-select: none` on controls, and brand-themed `::selection` / `caret-color`.
- **Verification:** `npm test` **56/56 Passed**, `tsc --noEmit` **Passed (0 errors)**, `npm run build` **Passed (exit 0)**, and 21/21 headless Edge views measured **0px overflow, 0 WCAG contrast failures, 0 `<24px` targets, 0 `<16px` inputs, and 0 runtime errors**.

### Antigravity Visual Polish Round 2 (Light & Dark Cohesion) — 2026-12-08 (**Verified Locally**)

- **Files changed:** `src/styles/_clean.scss`, `src/app/pages/event-detail.html`, `src/app/pages/login.html`, `src/app/pages/shell.html`, `src/app/pages/tasks.ts`, `src/app/pages/events.html`, `src/app/pages/attendance.ts`, `src/app/pages/accounts.html` (zero logic, schema, backend, or baseline changes; `../system/committee-system` untouched).
- **Upgrades applied & visually verified across 24 rendered Edge views (Light + Dark, `1366×900` + `390×844`):**
  1. **Calm alabaster-sage Light canvas + crisp grounded depth (`_clean.scss`):** Softened Light-mode canvas from saturated sage mesh to alabaster-sage mist (`#edf3f0` / `#eff4f1 -> #e7f0eb`) with crisp white surfaces (`rgba(255,255,255,0.92)`), subtle teal hairline borders (`rgba(15,59,54,0.09)`), and soft grounded elevation (`0 6px 24px rgba(15,59,54,0.055)`), matching Dark mode's visual refinement while leaving Dark mode's deep forest glass untouched.
  2. **Event Detail cleanup (`event-detail.html`):** Removed the redundant `EVENT ATTENDANCE` eyebrow kicker and deduplicated the second inline `Open full-screen QR` button while retaining the primary header `Present QR` action (`[data-testid="present-qr-btn"]`).
  3. **Intentional disabled Sign-In button (`_clean.scss`):** Replaced muddy `opacity: 0.5` wash on disabled login submit buttons with calm, high-contrast disabled surfaces (`#dde7e2` / `#3f5953` in Light; `rgba(255,255,255,0.08)` / `#a6bcb4` in Dark) that transition cleanly to brand teal / `#c5e063` lime once credentials are entered.
  4. **Signature deep-forest `Task progress` card (`_clean.scss`):** Replaced the loud full-lime Light block and olive Dark block with CommitTask's cohesive deep forest teal card (`#133e39` fallback + `#164741 -> #0f3430` gradient), white title, `#c5e063` lime accent bars and percentage pills, and `≥4.5:1` contrast labels across both Light and Dark mode.
  5. **Mobile keyboard & motion polish (`login.html`, `shell.html`, `tasks.ts`, `events.html`, `event-detail.html`, `attendance.ts`, `accounts.html`, `_clean.scss`):** Added `enterkeyhint="next"` / `"go"` on Login inputs and `enterkeyhint="search"` on all 7 search controls, plus a subtle `180ms` entrance transition wrapped in `@media (prefers-reduced-motion: no-preference)`.
- **Verification:** `tsc --noEmit` **0 errors**, `npm run build` **Passed (exit 0)**, `npm test` **56/56 Passed**, `www/ngsw.json` `/api/` count **0**, protected baseline `../system/committee-system` **Clean**, and **24/24** headless Edge views measured **0 runtime errors, 0px overflow, 0 WCAG contrast failures, 0 `<24px` targets, 0 `<16px` inputs, 0 missing accessible names, and 0 missing `alt` attributes**.

### Antigravity Visual Craft Round 3 (`impeccable` `bolder` + `colorize` + `typeset` + `distill`) — 2026-12-08 (**Verified Locally**)

- **Files changed:** `src/app/pages/login.html`, `src/app/pages/home.html`, `src/app/pages/tasks.ts`, `src/app/pages/events.html`, `src/app/pages/committees.html`, `src/app/pages/accounts.html`, `src/app/pages/event-detail.html`, `src/app/pages/dashboard.ts`, `src/styles/_clean.scss` (zero logic, schema, backend, or baseline changes; `../system/committee-system` untouched).
- **Upgrades applied & visually verified across 24 rendered Edge views (Light + Dark, `1366×900` + `390×844`):**
  1. **Unique architectural Login hero (`login.html`, `_clean.scss`):** Removed the generic tilted `.story-stack` / `.float-card` collage and its `5px` colored left stripe (`border-left: 5px solid`); replaced with a flat, precision-aligned 3-step workflow ledger (`01 Assign & track`, `02 Photo proof`, `03 One-scan QR`) with semantic color-coded status pills (`Live sync`, `Head review`, `Works offline`) and a compact capability footer (`Role-scoped access`, `Offline queue`).
  2. **Bolder desktop typography (`_clean.scss`):** Raised desktop root scale to `112.5%` (`18px` at `≥1100px`) and `115.625%` (`18.5px` at `≥1440px`), raising desktop table cells/buttons to `~17px`, table headers/badges/pills to `~15px`, `h1` to `~43px`, KPI numbers to `~40.5px` (`tabular-nums`), plus `text-wrap: balance` on headings, `text-wrap: pretty` on body copy, and dark-mode tracking/leading compensation.
  3. **Purposeful on-brand color hierarchy (`_clean.scss`):** Composed distinct, WCAG-verified Light and Dark tinted KPI surfaces for Home (`Not started` warm stone, `In progress` crisp teal, `Awaiting review` warm amber, `Approved` signature forest-lime), a softly tinted sidebar for clearer nav-vs-content separation, committee-accented `.cc-icon` badges, and crisp deep-teal calendar date badges.
  4. **Trimmed redundant descriptions (`home.html`, `tasks.ts`, `events.html`, `committees.html`, `accounts.html`, `event-detail.html`, `dashboard.ts`):** Cut repetitive page subtitles and KPI filler copy so numbers, titles, and color-coded status cues scan immediately.
- **Verification:** `tsc --noEmit` **0 errors**, `npm run build` **Passed (exit 0)**, `npm test` **56/56 Passed**, and **24/24** headless Edge views measured **0 runtime errors, 0px overflow, 0 WCAG contrast failures, 0 `<24px` targets, 0 `<16px` inputs, 0 missing accessible names, and 0 missing `alt` attributes**. Fresh local preview running on **`http://localhost:8191/login`** against isolated PostgreSQL 16 (49,669 seeded rows + DW ETL).

### Antigravity Visual Polish Round 4 (Component Craft + Unified 8px Spacing & 4-Breakpoint Responsive System) — 2026-12-08 (**Verified Locally**)

- **Files changed:** `src/styles/_clean.scss`, `src/app/shared/task-card.ts`, `src/app/pages/task-detail.html`, `src/app/pages/home.html`, `src/app/pages/accounts.ts`, `src/app/pages/accounts.html`, `src/app/pages/login.html`, `src/app/pages/shell.html`, `src/app/pages/event-detail.html`, `src/app/pages/scan.html` (zero backend/schema/baseline changes; `../system/committee-system` untouched).
- **Upgrades applied & visually verified across 32 Edge renders (Phone `390px`, Tablet `820px`, Laptop `1366px`, Wide Desktop `1680px`, Light + Dark):**
  1. **Login frosted glass + centered password toggle + humanized copy (`login.html`, `shell.html`, `_clean.scss`):** Luminous frosted-emerald glass cards with distinct step accents, vertically centered transparent password visibility button, zero em dashes, and plain factual headlines (`Track committee tasks and event attendance.`, `CommitTask · Tasks & attendance`).
  2. **Accounts sortable headers & membership clarity (`accounts.ts`, `accounts.html`, `_clean.scss`):** Clickable `aria-sort` headers on `Account state` and `Memberships`, plus committee counts and names in each row.
  3. **Redesigned TaskCard, Progress Stepper, Calendar tiles, & Kanban Board (`task-card.ts`, `task-detail.html`, `home.html`, `_clean.scss`):** 3-column semantic status TaskCards (and fixed desktop `.task-cards` duplicate display + unclipped `.task-list` corners), true progress-aware "Where things stand" stepper (only reached steps light up with distinct status colors), spacious `72px` calendar date badges, borderless single-card empty & calendar stacks, spacious `Task progress` bar chart, and full solid-colored Kanban column headers.
  4. **Unified 8px spacing scale & 4-breakpoint responsiveness (`_clean.scss`):** Standardized `--sp-1..--sp-8` scale, centered `max-width: 1360px` `.content-pad`, uniform `20px`/`24px` card padding, equal section rhythm, balanced `auto-fit` card grids, clean `84px` icon-rail tablet sidebar (`768px–1023px`), 2×2 tablet Board/KPIs, and 1-column mobile shell (`<=767px`).
- **Verification:** `npm run build` **Passed (exit 0)**, `npm test` **56/56 Passed**, and **32/32** views measured **0 runtime errors, 0px overflow, 0 WCAG contrast failures, 0 `<24px` targets, 0 `<16px` inputs, 0 missing names, and 0 missing `alt` attributes**. Live local preview active at **`http://localhost:8191/login`**.

### Antigravity Visual Polish Round 5 (Accounts Create Polish, Semantic Distinctions, Events Timeline + Month Calendar, Reports Studio & Executive PDF Engine) - 2026-12-08 (**Verified Locally**)

- **Files changed:** `src/app/core/export.ts`, `src/app/pages/reports.ts`, `src/app/pages/reports.html`, `src/app/pages/events.ts`, `src/app/pages/events.html`, `src/app/pages/event-detail.ts`, `src/app/pages/event-detail.html`, `src/app/pages/committees.ts`, `src/app/pages/committees.html`, `src/app/pages/accounts.ts`, `src/app/pages/accounts.html`, `src/app/pages/tasks.ts`, `src/app/pages/attendance.ts`, `src/styles/_clean.scss` (zero backend, schema, or baseline changes; `../system/committee-system` untouched; `DEC-06` still pending).
- **Upgrades applied & visually verified across 37 Edge renders (`390px` Mobile, `820px` Tablet, `1366px` Laptop, `1920px` Wide Desktop, Light + Dark):**
  1. **Balanced full-width layout (`_clean.scss`):** Removed the `1360px` container cap on `.content-pad` so desktop padding (`24px`) stays aligned 1:1 with `.topbar` across wide monitors.
  2. **Create Account polish (`accounts.ts`, `accounts.html`, `_clean.scss`):** Live duplicate Institutional ID warning (`takenBy`), role-aware unused ID suggestion chips + auto-fill on open (`2026-NNN` / `FAC-NNN` / `ADM-NNN`), soft duplicate full-name notice, optional starting committee picker, default password callout, and post-creation credential handoff banner with **Copy info**.
  3. **Semantic color & icon distinctions (`event-detail.*`, `committees.*`, `tasks.ts`, `events.html`, `attendance.ts`, `accounts.html`, `_clean.scss`):** Semantic `Expected` / `Confirmed` / dynamic-threshold `Attendance` (`>=75%` lime, `40-74%` amber, `<40%` coral) stat cards; stateful `.filter-active` dropdown highlights; distinct per-committee icons (`iconFor(name)`), accent glows, and aligned progress bars; dot-free status pills across tables and badges.
  4. **Events Chronological Timeline + Interactive Month Calendar (`events.ts`, `events.html`, `_clean.scss`):** Grouped vertical timeline (**Happening now**, **Upcoming**, **Past events**) with `72px` date tiles, turnout bars, and quick actions paired with a `Trackit`-inspired interactive Month Calendar with `Prev`/`Today`/`Next`, committee-colored day dots, `#c5e063` lime active selection, and click-to-filter date selection.
  5. **Reports Studio + Branded Executive PDF Export Engine (`export.ts`, `reports.ts`, `reports.html`, `_clean.scss`):** Rewrote `downloadPdf` with pure `jsPDF` vector layout (deep-forest `#0f3b36` header banner + `#c5e063` accent stripe + vector emblem, 2-col metadata card, 4-tile colored KPI strip, multi-column zebra table with semantic rate/status colors, repeating multi-page headers, disclaimer box, and `Page X of Y` footer); redesigned Reports around 4 quick-generate preset cards (`Committee Summary`, `Task Progress`, `Event Attendance`, `Overdue & Review Backlog`), unified Manila filter bar, and "Generated this session" history table with 1-click **Download again**.
- **Verification:** `tsc -p tsconfig.app.json --noEmit` **0 errors**, `npm run build` **Passed (exit 0)**, `npm test` **56/56 Passed**, `../system/committee-system` **Clean**, and **37/37** views measured **0 runtime errors, 0px overflow, 0 WCAG contrast failures, 0 `<24px` targets, 0 `<16px` inputs, 0 missing accessible names, and 0 missing `alt` attributes**. Live local preview active at **`http://localhost:8191/login`**.

### Antigravity Final Pre-Release Polish & Full 8-Scenario Integrated Simulation Handoff to Codex - 2026-12-09 (**Ready for Codex full end-to-end QA before `DEC-06` GitHub / Render / APK release**)

- **Status:** **Ready for Codex full end-to-end verification.** All changes remain strictly local in `CommitTask_Dev` (`../system/committee-system` untouched/clean, `../Final_Package` untouched, `evidence/` untouched, **`DEC-06` remains PENDING** until Codex completes final review and the user approves GitHub push, Render deployment, and Android APK build).
- **Codex Backend & QA Fixes Preserved & Connected (100% Intact):**
  - Verified Codex's PostgreSQL warehouse `search_path` fix in `backend/etl.mjs`, timestamp-safe SSE assertion in `tests/domain.test.ts`, plus `AUD-15` (event sync advisory/`GET_LOCK` serialization), `AUD-16` (overdue task edit deadline preservation), `AUD-17` (session/logout cache isolation), and `AUD-18` (partner SSE invalidation & catch-up) are all intact and wired end-to-end against real PostgreSQL 16 + `role_app`/`role_etl`/`role_report` + Express API.
  - Zero mock/synthetic frontend data paths: the Angular app communicates directly with `/api/login`, `/api/data`, `/api/sync`, `/api/stream`, `/api/admin/tasks`, `/api/analytics`, and `/api/health`.
- **Additional Final Polish Completed Since Round 5:**
  1. **Events page cleanup (`events.html`, `_clean.scss`):** Removed the left vertical rail line and floating dots; committee color accents now live directly on each event card's `DEC` date tile header and attendance bar in both Light and Dark modes alongside the `Trackit`-inspired interactive Month Calendar.
  2. **Exact Website Logo + Absent Member Tracking in PDF & Reports (`export.ts`, `reports.ts`, `reports.html`):**
     - `export.ts` renders the exact website logo (`src/assets/mark.svg`) at `192x192` into the PDF header banner and supports multi-section tables.
     - Aligned with Section 8(e) of the Final Proposal (`fact_attendance`: one row per expected member per event so absence is explicitly represented), **Event Attendance & Absence Report PDF** now exports 3 sections: **Event Attendance Overview**, **Members Who Did Not Time In (Absent by Event)**, and **Member Attendance Standing** (sorted by most absences first). The `/app/reports` table also shows an **Absent** count pill and inline absent member names per event.
  3. **Accounts Clickable Rows + Strict Numbers-Only IDs + Live-Rotating Lowest IDs (`accounts.ts`, `accounts.html`, `_clean.scss`):**
     - Removed the `Action` column and repeated `Edit` buttons; rows are keyboard/click accessible (`role="button"`, `tabindex="0"`) with smooth horizontal hover glide (`translateX(6px)`) and an `Edit ›` cue.
     - Split Institutional ID into a locked role prefix (`2026-`, `FAC-`, `ADM-`) + strictly numeric 3-to-4-digit input (`001`-`9999`), blocking non-digits on keydown and paste and disabling Save on invalid/taken IDs.
     - Converted ID suggestions to reactive `signal()`/`computed()` scanning upward from `001` so the lowest unused IDs (`2026-013`, `2026-014`, `2026-015`) always appear first and rotate live whenever one is selected, typed, or saved.
  4. **Tasks Sorting & Balanced Column Spacing (`tasks.ts`, `_clean.scss`):**
     - Added clickable `aria-sort` sorting on **`Due ↕`** and **`Urgency ↕`** (`Overdue` -> `Due soon` -> `On schedule` -> `Finished`) with live toolbar summary.
     - Replaced brittle `:nth-child` pixel widths with semantic class-based percentages (`.main-task-table`, separate from `.all-records-table`) so Member, Head, and Admin views stay evenly spaced with zero clipping across `1366px` and `1920px` displays.
  5. **Notifications Popover & Stepper Geometry (`_clean.scss`):**
     - Widened `.notif-popover` to `min(440px, calc(100vw - 24px))` with clean single-line desktop subtitle truncation so committee names do not awkwardly break mid-phrase.
     - Rebuilt "Where things stand" (`.timeline-row`) on an exact `8px` shared track center (`14px` dot at `left: 1px; top: 5px`, `2px` connector at `left: 7px; top: 19px; bottom: -5px`), eliminating top/bottom line overhang in Light and Dark mode.
  6. **Android WebView Offline Readiness (`android-client/src/edu/plv/committee/Main.java`):**
     - Added `web.getSettings().setMediaPlaybackRequiresUserGesture(false)` so the `<video autoplay muted playsinline>` offline QR scanner auto-opens cleanly on Android WebView, and updated the unreachable dialog title from `"Committee"` to `"CommitTask"`.
     - **Deployment note for `DEC-06`:** When deploying to Render + building the APK, verify `HOME` / `trusted()` in `Main.java` matches the target Render HTTPS URL and ensure Supabase production has additive migrations `07`, `08`, `09`, `10` + `03_roles.sql` applied.
- **Full Verification Matrix (All Freshly Executed 2026-12-09):**
  - `.\node_modules\.bin\tsc.cmd -p tsconfig.app.json --noEmit`: **Passed (0 errors)**
  - `npm run build`: **Passed (exit 0)** — `www/ngsw.json` prefetches **69** assets (including `jsqr`, `qrcode`, `jspdf`, and all lazy routes), **`0` `/api/` entries**, **`0` `dataGroups`**.
  - `npm test`: **Passed (56/56)**
  - `node --check backend/*.mjs im-tests/*.mjs`: **Passed (23/23 MJS files)**
  - 37-view Light/Dark Visual & Accessibility Audit (`390px`, `820px`, `1366px`, `1920px`): **37 views, 0 runtime errors, 0px overflow, 0 WCAG contrast failures, 0 `<16px` inputs, 0 missing accessible names, 0 `<24px` targets, 0 missing `alt` attributes**.
  - Protected baseline `git -C ../system/committee-system status --short`: **Clean (0 changes)**.
  - **Full 8-Scenario End-to-End Live Simulation against Isolated PostgreSQL 16 + RLS + Real Express API + Real Microsoft Edge (`8/8 Passed`):**
    - **`SIM-1` (Member `2026-001` isolation):** Strictly 4 own tasks (0 teammates' tasks), committees `[c1, c2]`, own attendance only, `/api/admin/tasks` returns `403`.
    - **`SIM-2` (Single-committee Head `FAC-002` isolation):** Strictly `[c3]` (`Community Outreach`), 2 `c3` tasks only, 0 `c1`/`c2` leaks.
    - **`SIM-3` (Two-committee Head `FAC-001` isolation):** Strictly `[c1, c2]`, 10 tasks across `c1+c2` only, 0 `c3` leaks.
    - **`SIM-4` (Hybrid Head+Member `2026-010`):** Sees all 5 `c1` tasks as Head, 0 teammates' `c3` tasks as Member, 0 `c2` leaks, and `task.create` in `c3` rejected (`state: "failed"`).
    - **`SIM-5` (Inter-committee collaboration `FAC-001` <-> `FAC-002`):** Hidden while pending (`0` `c1` tasks visible to `FAC-002`) -> approved -> exactly 1 shared task (`t1`) visible read-only -> partner edit rejected -> immediately stripped on revoke.
    - **`SIM-6` (Head OFFLINE-to-the-Max):** Created `"Offline Field Briefing"` offline -> rendered real offline QR PNG optically verified via `jsQR` (`committask:v1:...`) -> opened full-screen Present QR modal offline -> generated branded Event Attendance PDF offline (`0` runtime errors).
    - **`SIM-7` (Member OFFLINE-to-the-Max + Hardest Reconnect Order):** Auto-camera video launched offline on `/app/scan` -> scanned Head's offline-created QR payload offline -> provisional `"Awaiting event sync"` saved in `/app/attendance` -> started task `t2` offline (`Ongoing` + queued in Sync Center) -> **Member reconnected FIRST, Head reconnected SECOND** -> server reconciled to **1 Confirmed QR attendance (`method: "QR"`, `validation: "accepted"`), `t2` Ongoing, 0 pending, 0 duplicates, 0 errors**.
    - **`SIM-8` (Admin Online-Only + Accounts + Tasks Sort):** Confirmed Admin workspace locks immediately when offline and unlocks on reconnect; verified clickable Accounts rows (`0` Edit buttons), strict numbers-only IDs (non-digits stripped, `<3` digits blocked), live-rotating lowest available IDs (`013`/`014`/`015`/`016`), and live `Due` sorting on `/app/tasks` (`0` errors).
- **Recommended Codex Walkthrough Checklist (Next Step Before `DEC-06`):**
  1. Run independent `npm test`, `tsc --noEmit`, `npm run build`, and `node --check backend/*.mjs im-tests/*.mjs`.
  2. Exercise the live system (running at `http://localhost:8191/login`, password `demo123`, or a fresh isolated PG16 cluster) across all 5 personas:
     - **Admin (`ADM-001`):** Online-only lock on disconnect/reconnect, All Records (`49,650`), Analytics (DW ETL), Accounts (clickable row edit, strict numeric IDs, live-rotating lowest IDs), Audit Log, and Reports PDF/CSV (logo + absent members).
     - **Two-Committee Head (`FAC-001`):** Scoped strictly to `c1+c2`, Tasks List/Board + `Due`/`Urgency` sort, Events calendar + cards, offline event creation + offline QR + offline PDF export, collaboration request & revoke.
     - **Single-Committee Head (`FAC-002`):** Scoped strictly to `c3`, approving/viewing shared task read-only, verifying zero unrelated `c1`/`c2` leakage.
     - **Committee Member (`2026-001`):** Sees only own tasks & attendance, offline task start/proof upload, offline QR auto-camera scan + provisional `"Awaiting event sync"` -> reconnect reconciliation.
     - **Hybrid Head+Member (`2026-010`):** Head actions in `c1`, member-only scope in `c3`, zero `c2` access.
  3. Inspect `android-client/src/edu/plv/committee/Main.java` and `www/ngsw.json` (`0` `/api/` cached) to confirm offline-on-phone readiness for Head & Member while keeping Admin online-only.
  4. Post Codex review disposition below so the user can approve **`DEC-06`** (GitHub commit/push, Render deployment, Supabase migrations, and Android APK build).

### Codex independent DEC-06 release QA (2026-12-09)

- **Release status: changes required (`AUD-20`).** Reports marked five members absent for Campus showcase preparation on December 9 at 1:17 AM Manila time. The event starts December 10 at 9:00 AM. Both the PDF and CSV repeat the five false absences, and the standing calculation includes events before their close. See `QA-REPORT-04`.
- **Passed on the isolated local production build and PostgreSQL 16:** All five accounts signed in with their assigned scopes. Both Heads, Member, and Hybrid could open scoped routes offline without a prior visit. Admin locked on disconnect and recovered on reconnect. Accounts validated numeric IDs and supported creation and row editing. Real API checks covered task assignment through photo proof approval, committee-specific Hybrid permissions, collaboration approval/revocation, scoped SSE, and Admin-only analytics.
- **Passed in Edge with simulated camera frames:** `FAC-001` created an event and presented its QR while offline. `2026-001` scanned that image offline and received a provisional time-in. With the Member reconnected first, PostgreSQL confirmed one QR time-in after the Head reconnected. A separate API replay check left one confirmed time-in and zero pending rows. The offline PDF and CSV downloads passed; their attendance values failed `QA-REPORT-04`.
- **Passed in a separate Edge run:** A newly assigned task appeared on the open Member Tasks screen without a refresh. The Member started it offline, reloaded the task detail, and synced the `Ongoing` status on reconnect. Unit tests passed 56/56, TypeScript and backend syntax passed, and the production build prefetched 69 URLs with zero `/api/` entries or service-worker data groups.
- **Next assignment for Antigravity:** Correct `AUD-20` and add a regression covering upcoming, open, and closed events across the screen, CSV, PDF, and standing. Codex will independently rerun those checks. Hosted Render/Supabase and the physical Android test remain pending. MariaDB runtime was not tested in this pass.

### Antigravity `AUD-20 / QA-REPORT-04` Follow-Up Fix - 2026-12-09 (**Ready for Codex retest**)

- **Status:** **Ready for Codex independent retest of Reports, PDF, and CSV.** Zero schema, backend, or baseline changes; `../system/committee-system` untouched; `DEC-06` remains pending.
- **Root cause & fix (`AUD-20`):**
  - Previously `src/app/pages/reports.ts` calculated `absentMembers`, `absentByEventRows`, and `memberStandingRows` across every event in the filtered range regardless of whether the event's attendance window had closed.
  - Added a single canonical closed-window reporting layer in `src/app/core/domain.ts` (`eventAttendancePhase`, `acceptedEventAttendance`, `summarizeEventAttendance`, `buildAttendanceReportData`) using the exact `openEvent(event, nowMs)` inclusive boundary (`start <= now <= end` is `"open"`, `now < start` is `"upcoming"`, `now > end` is `"closed"`):
    - **Closed events only (`phase === "closed"`):** Finalize `absentMembers`, `absentCount`, `absentByEventRows`, and `memberStandingRows` denominators (`Expected`, `Present`, `Absent`, `Rate`). Confirmed accepted non-pending records count as `Present`; pending local scans and review-flagged scans are excluded from confirmed `Present`.
    - **Upcoming & open events:** Display live `Expected`, `Present`, `QR / Manual`, and `Rate`, while excluding them from finalized absence totals, named absence rows, and member standing denominators (`Absent` renders `"Upcoming"` / `"Open"` on screen, CSV, and PDF; CSV `Absent Members` renders `"Pending (upcoming event)"` / `"Pending (event open)"`; screen renders zero `Absent:` name lists below unfinished events).
  - Wired `src/app/pages/reports.ts` and `src/app/pages/reports.html` to consume `buildAttendanceReportData` directly so screen, CSV, and PDF share one source of truth; slightly widened the PDF `Absent` column weight in `src/app/core/export.ts` (`1.05`) so labels stay single-line.
- **Files changed:** `src/app/core/domain.ts`, `src/app/pages/reports.ts`, `src/app/pages/reports.html`, `src/app/core/export.ts`, `tests/domain.test.ts`, `docs/AGENT-HANDOFF.md`, `docs/FEEDBACK-TRACKER.md`, `docs/QA-TEST-PLAN.md`.
- **Fresh verification results (2026-12-09):**
  - `.\node_modules\.bin\tsc.cmd -p tsconfig.app.json --noEmit`: **Passed (0 errors)**
  - `npm run build`: **Passed (exit 0)** (live on `http://localhost:8191/login`)
  - `npm test`: **Passed (57/57)** (added `AUD-20 / QA-REPORT-04` unit test covering upcoming, open, exact start/end inclusive boundaries, and closed events with confirmed QR/manual, pending local, and review-flagged scans across screen summary, CSV rows, PDF overview, absent-by-event table, standing denominators, and unfinished-only ranges)
  - **Headless Microsoft Edge live download check (`verify-aud20-browser.mjs`):** Confirmed `Campus showcase preparation` renders `Upcoming` (0 named absences), `Committee coordination session` renders `Open` (0 named absences), `Media planning workshop` renders `3` finalized absences; verified downloaded `committask-event-attendance.csv` and `committask-event-attendance.pdf` (`178,478` bytes) streams exclude upcoming and open events from `Members Who Did Not Time In (Closed Events)` and `Member Attendance Standing (Closed Events)`.
  - **37-view visual & accessibility audit:** **0 runtime errors, 0px overflow, 0 WCAG contrast failures, 0 `<16px` inputs, 0 missing names, 0 `<24px` targets**.

### Codex independent AUD-20 retest (2026-12-09)

- **Passed on the fresh local production build with isolated PostgreSQL 16.** `ADM-001` online and `FAC-001` offline agreed across Reports and the generated PDF and CSV. Campus showcase preparation showed `Upcoming` with no named absences. Committee coordination session showed `Open` with two confirmed check-ins and no named absences. The closed Media planning workshop showed three finalized absences. The PDF standing included only the five members from that closed event, each with one expected event.
- Widened the PDF Absent and QR / Manual columns and verified the rendered PDF shows the complete `Upcoming` label on one line. Unit tests passed 57/57, including exact boundary and pending/flagged coverage. TypeScript and the production build passed.
- **Local release QA is ready for DEC-06 approval.** Hosted Render/Supabase, MariaDB runtime and physical Android remain unverified. This retest did not execute release actions.

## Pending Approval Gates (DEC-01 – DEC-06)

Do **not** implement gated items below until the user approves the specific decision:

| Gate ID | Phase | Issues | Decision Required From User | Proposed Direction |
|---|---|---|---|---|
| **DEC-01** | Phase 3 | `FB-10`, `FB-11`, `FB-12` | **Approved (2026-12-08) — Implemented and reviewed locally.** Added `@angular/service-worker` (`ngsw-config.json`), persistent expiring non-admin `offlineSession` (no API tokens persisted), Admin online-only enforcement, and Sync Center online re-authentication. | Browser E2E `Passed locally`, including independent `AUD-14` verification. Hosted Render and physical Android checks are deferred to Phase 10. |
| **DEC-02** | Phase 4 | `FB-07`, `FB-08`, `FB-09` | **Approved (Option B) — `AUD-15` independently verified on PostgreSQL.** Implemented offline QR and event creation, the provisional queue, and shared event locking. | Both overlapping sync orders and retry passed with `role_app` RLS. MariaDB runtime remains untested. Hosted and Android checks are scheduled for Phase 10. |
| **DEC-03** | Phase 6 | `FB-01` | **Approved for local development (2026-12-08) — Implemented & locally verified.** Committee-scoped SSE (`GET /api/stream`, `Authorization: Bearer` header only — zero tokens in URLs) + bounded fallback polling + opaque invalidation pings triggering fresh RLS-scoped reads (`backend/realtime.mjs`, `src/app/core/realtime.ts`, `store.ts`). | Unit tests, isolated PG16 + real Express API SSE checks, and 3-profile multi-tab Edge live E2E `Passed locally`. Hosted Render proxy & physical Android checks deferred to Phase 10 release QA. |
| **DEC-04** | Phase 7 | `FB-05` | **Approved Option A for local development (2026-12-08) — Implemented & locally verified.** Added per-committee `memberships.role` (`member` \| `head`) with idempotent additive migration & head backfill for PG (`09_multi_committee_roles.sql`) and MariaDB (`07_multi_committee_roles.sql`), updated RLS helpers, views/ETL (`role = 'member'` filter), `domain.ts`, `repository.mjs`, `store.ts`, `routes.ts`, and UI pages. Admin remains online-only. | Unit tests + isolated PG16 RLS + real Express API hybrid-user checks `Passed locally`. MariaDB runtime and hosted DB migration remain pending (`DEC-06`). |
| **DEC-05** | Phase 7 | `FB-06` | **Approved for local development (2026-12-08) — Implemented & locally verified.** Added scoped `collaborations` table + PG RLS (`10_collaborations.sql`, `03_roles.sql`) & MariaDB schema (`08_collaborations.sql`) supporting Admin authorization OR mutual head approval limited to the specific task or event, zero access while pending/rejected/revoked, zero write expansion at RLS level, optimistic concurrency (`revision`), and instant SSE + cache eviction on revocation. | Unit tests, isolated PG16 RLS write-denial/revocation checks, and 3-profile Edge UI E2E `Passed locally`. MariaDB runtime and hosted DB migration remain pending (`DEC-06`). |
| **DEC-06** | Release | All | **Approved (2026-12-09).** User approved GitHub `main` commit/push, Render deployment, Android APK build, and production Supabase migrations. | Production Supabase backed up (`supabase-pre-dec06-2026-12-09.json`), migrations `08`/`09`/`10` applied (`07` already present; `30` RLS policies active; `role_app` smoke test passed), and clean release commit pushed to `origin/main`. |

---

## Prioritized Tracklist (Phases 1–10, Aligned to `docs/NEXT-INSTRUCTIONS.md §2`)

1. **Priority 1 & 2 (Phase 1–2 — Follow-Up Fixes + Live Verification):**
   - Fix Codex's 2 review findings (`store.ts` v1 cache re-scope + `403` deactivation handling; `tasks.ts` zoneless signals + immediate `allReqSeq` invalidation on filter/search change).
   - Run live verification once approved: `node im-tests/security-test.mjs` against isolated local PG/MariaDB + browser QA (`QA-SEC-01`, `QA-UI-01..07`, `QA-ERR-01`).
2. **Priority 3 (Phase 3 — Genuine Offline Startup & Navigation) — *Gated by DEC-01*:**
   - `FB-10`, `FB-11`, `FB-12`: Service Worker precaching of app shell + unvisited lazy routes, offline cold-start without Render awake, Android WebView offline fallback review.
3. **Priority 4 (Phase 4 — Offline QR & Offline Event Creation) — *Gated by DEC-02*:**
   - `FB-07`, `FB-08`, `FB-09`: Auto-open camera UI, Head QR modal, offline `jsqr`/`qrcode`, offline `event.create` + deferred attendance validation + duplicate/rejection handling.
4. **Priority 5 (Phase 5 — Sync Reliability & Backend Hardening) — *Routine / No Schema Change*:**
   - `AUD-08` (await/harden PG pool `search_path` & `UTC` init in `backend/db.mjs:79`), `AUD-09` (`/api/login` rate limiting; verify `im-tests/dr-test*.mjs` before trimming `/api/health`).
5. **Priority 6 (Phase 6 — Real-Time Updates) — *Gated by DEC-03*:**
   - `FB-01`: Immediate local UI feedback + committee-scoped cross-device updates.
6. **Priority 7 (Phase 7 — Multi-Committee Roles & Collaboration) — *Gated by DEC-04 & DEC-05*:**
   - `FB-05`, `FB-06`: Dual-engine PG + MariaDB schema migrations, RLS policy updates, domain tests, UI flows.
7. **Priority 8 (Phase 8 — Date Validation & Search) — *Quick Routine Wins / No Schema Change*:**
   - `FB-02`: Block past due dates on task creation/update (`task-form.ts`, `domain.ts`) against `op.time` while preserving delayed offline sync and historical report filtering.
   - `FB-03`: Standardize all 7 search placeholders (`accounts.html`, `attendance.ts`, `event-detail.html`, `events.html`, `shell.html`, `tasks.ts`) to `Search` while keeping `aria-label`.
8. **Priority 9 (Phase 9 — Architecture, Code Quality & UI/UX) — *Routine Polish*:**
   - `AUD-10` (dark-mode analytics bar tracks in `dashboard.ts`, dynamic default QR token in `scan.ts`, 1 MB/MIME check on `task-detail.ts:nativePhoto()`), `AUD-11` (Sass `@import` -> `@use`, update `docs/NOTES.md`, sidebar admin total badge), `FB-14` & `FB-15` (UI/UX, a11y, and 390px mobile pass using `impeccable`/`better-interface`/`better-accessibility`/`mobile-native` Markdown rules).
9. **Priority 10 (Phase 10 — Comprehensive QA & Regression):**
   - Full automated test suite, live browser/offline/airplane-mode E2E verification, and physical Android APK test (`GAP-01`, `QA-APK-01`) when a device is available.
