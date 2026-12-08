# CommitTask QA Test Plan

**Workspace:** `CommitTask_Dev`  
**Verification States:** `Passed` | `Failed` | `Partially Verified` | `Blocked` | `Not Tested`

---

## 1. Automated Verification Suite

| Test ID | Scope | Command | Pass Criteria | Latest Status |
|---|---|---|---|---|
| QA-AUTO-01 | Domain, datetime & Phase 1–9 (`DEC-01`–`DEC-05`, `AUD-10`–`AUD-16`) unit tests | `npm test` | All tests pass, 0 failures | **Passed (54/54)** |
| QA-AUTO-02 | Angular 21 production build + SW manifest + `tsc --noEmit` | `tsc -p tsconfig.app.json --noEmit` & `npm run build` | Exit code 0, `www/ngsw-worker.js` & `www/ngsw.json` generated with 0 `/api/` entries | **Passed** (0 errors; 69 prefetched URLs, `0` `/api/` entries; 11 Sass `@import` + 2 CJS warnings deferred) |
| QA-AUTO-03 | Backend & IM-test JS syntax | `node --check backend/*.mjs im-tests/*.mjs` | Exit code 0 across all `.mjs` files | **Passed (23/23)** |
| QA-AUTO-04 | Ionicons registration audit | Static scan `<ion-icon name="...">` vs `src/main.ts` | 0 unregistered icons | **Passed (38/38)** |

## 2. Security, Authorization & Isolation Checks (Priority #2 / Phase 2)

Independent browser verification on 2026-12-08 used the production build with a loopback-only synthetic API. **Passed** for `QA-SEC-01` client response to an injected sync `403`: Sync now redirected to login and cleared the session ID and token. The 38 unit tests also passed, including legacy cache and pending queue coverage. Full `QA-SEC-01` remains **Partially Verified** pending the real API and database RLS checks.

| Test ID | Area | Scenario | Status |
|---|---|---|---|
| QA-SEC-01 | Client & API Isolation | `scopeDataset()` & `sanitizePersistedState()` re-scope legacy v1 caches, clear `state.server` on logout/reload, preserve eligible offline caches, clear cached records/verifiers on `403` deactivation while preserving pending `queue`; deactivated accounts get `403` on `/api/data`, `/api/sync`, `/api/analytics`, `/api/admin/tasks`. | **Partially Verified** (Unit tests `Passed` 38/38, `tsc` & `ng build` `Passed`; live API/browser logout & deactivation check `Blocked`/`Not Tested` in sandbox) |
| QA-SEC-02 | API Rate Limiting & Health | Login brute-force protection (`429` + `Retry-After` on failed attempts, reset on success); `/api/health` retains 200/503 DR behavior without disclosing DB version/account/counts. | **Partially Verified** (Unit tests `Passed` 46/46 + synthetic HTTP 429 & 200/503 check `Passed`; live DB `dr-test*.mjs` pending outside sandbox) |
| QA-SEC-03 | AUD-17 | A live read completed after sign-out or account switch leaves the signed-out cache cleared and the new session and its pending work intact. | **Passed independently for sign-out in Edge.** Releasing the held response left the session and IndexedDB cleared. Session-switch and pending-write guards passed in unit coverage. |
| QA-DB-01 | DB Roles & PostgreSQL RLS | Least-privilege role matrix (`role_app`, `role_etl`, `role_report`, `role_backup`) + PostgreSQL RLS isolation + idempotent migrations (`08`, `09`, `10`) against isolated local PG 16. | **Isolated PostgreSQL 16: Passed** (`6/6` DB role checks, fresh + idempotent migration apply, RLS isolation; MariaDB runtime & full `im-tests/security-test.mjs` evidence run pending) |

## 3. Phase 1 & Phase 2 Functional Matrix

Independent browser verification on 2026-12-08 **Passed** for the tested `QA-UI-04` and `QA-UI-05` admin scenarios against the synthetic API. All Records loaded and restored after navigation, rendered a simulated request error, recovered on the next request, and ignored a delayed response that arrived during the next search's debounce window. The non-admin fallback and real API integration remain untested in this run.

Follow-up role smoke check with synthetic data **Passed** for faculty head and member sign-in and the Tasks page. The head saw three committee tasks and Assign task. The member saw two assigned tasks, with the teammate's task and Assign task absent. Neither role saw Admin All Records. Switching from a previously saved admin view and real API authorization remain untested.

| Test ID | Issue ID | Role | Scenario | Status |
|---|---|---|---|---|
| QA-UI-01 | AUD-01 / FB-11 | All | Login retries `/api/login` when `online()` after a prior cold-start timeout without page reload. | **Partially Verified** (build `Passed`; live cold-start browser test `Not Tested`) |
| QA-UI-02 | AUD-02 / FB-10 | Member / Head | Sync Center "Sync now" button stays enabled whenever `online()` even if `serverUnavailable()` is true. | **Partially Verified** (build `Passed`; live browser test `Not Tested`) |
| QA-UI-03 | AUD-03 | All | Navigating `/app/tasks/:id1` -> `/app/tasks/:id2` (or events) updates view reactively and resets transient form state. | **Partially Verified** (build `Passed`; live browser test `Not Tested`) |
| QA-UI-04 | AUD-04 | Admin / All | Persisted `All records` view auto-fetches on init; non-admin falls back to `list`; no `ngDoCheck` `localStorage` spam; zoneless `signal()` updates render first load, success, and error states. | **Partially Verified** (`npm test` 38/38, `tsc`, `ng build` `Passed`; live browser test `Not Tested`) |
| QA-UI-05 | AUD-05 | Admin | Typing in `All records` search debounces requests and invalidates slow in-flight responses immediately on search/filter change (including during debounce window). | **Partially Verified** (`LatestRequestRunner` unit test `Passed`, `tsc` & `ng build` `Passed`; live browser test `Not Tested`) |
| QA-UI-06 | AUD-06 | All | Board drag-and-drop only highlights & permits role-authorized transitions (Admin read-only). | **Partially Verified** (build `Passed`; live browser test `Not Tested`) |
| QA-UI-07 | AUD-07 | All | Notification bell "View all in Tasks" (`?review=...`) and top-bar search update `/app/tasks` live while already on the page. | **Partially Verified** (build `Passed`; live browser test `Not Tested`) |
| QA-ERR-01 | FB-13 | Member | `Scan` distinguishes camera permission denial, no-camera/unsupported context, offline `jsqr` chunk failure, and uncached QR errors. | **Partially Verified** (unit test `Passed`, build `Passed`; live browser/camera test `Not Tested`) |

## 4. Later-Phase Offline, Real-Time, Collaboration & Cross-Platform Matrix

| Test ID | Issue ID | Scenario | Status |
|---|---|---|---|
| QA-OFF-01 | FB-11 | Cold-start offline with previously authenticated Head & Member (server stopped), Admin online-only, reconnect re-auth & `403` deactivation | **Browser: Passed** (Headless Edge 4/4 E2E against synthetic API); **Android: Not Tested / Blocked** |
| QA-OFF-02 | FB-10, FB-12 | Visit previously unvisited routes offline via Service Worker prefetch (0 `/api/` cached) | **Browser: Passed** (Headless Edge verified 5 Head + 5 Member unvisited routes + 71 cached assets, 0 `/api/`); **Android: Not Tested / Blocked** |
| QA-QR-01 | FB-07 | Auto-open camera on `/app/scan` with `visibilitychange` cleanup + Head full-screen Event QR modal | **Browser: Passed** (Headless Edge live fake media stream auto-launch + full-screen `qr-present-modal`); **Android: Deferred to Phase 10** |
| QA-OFF-03 | FB-08 | Offline QR generation (`qrcode`) & local camera decoding (`jsqr`) via SW prefetch | **Browser: Passed** (Headless Edge offline PNG generation & live `jsqr` auto-launch); **Android: Deferred to Phase 10** |
| QA-OFF-04 | FB-09, AUD-15 | Offline event creation, both overlapping sync orders, reconciliation, duplicate and invalid scan handling | **Isolated PostgreSQL 16: Passed independently.** Both overlapping sync orders and retry produced one confirmed row and zero pending rows under `role_app` RLS. AGY also reported passing invalid-scan cases. MariaDB runtime remains untested. |
| QA-OFF-05 | AUD-14 | An already-signed-in Admin loses connectivity and can no longer read Admin task records; reconnect unlocks cleanly; cold reopen returns to sign-in; Head/Member offline flows preserved. | **Browser: Passed independently** (Codex rebuilt and checked Admin disconnect, reconnect, and cold reopen plus faculty head and member unvisited pages in Edge with a synthetic API) |
| QA-RT-01 | FB-01 (DEC-03) | Cross-device real-time updates without manual refresh (committee-scoped SSE + bounded fallback polling, zero URL tokens, revocation) | **Local PG16 + Multi-Tab Edge: Passed** (Unit 54/54, isolated PG16 SSE isolation + URL-token `401` + deactivation `revoked`, and 3-profile Edge live update without reload `Passed`; hosted Render proxy pending `DEC-06`) |
| QA-RT-02 | AUD-18 | Owner changes to an approved shared task or event invalidate the partner's open stream. An unrelated committee receives no invalidation. A brief stream reconnect catches any missed changes. | **Passed independently for task update and revocation against isolated PostgreSQL and Express.** The owner and authorized partner received invalidations, the unrelated committee did not, and revocation removed the record. Event and reconnect scenarios passed in unit coverage. |
| QA-MULTI-01 | FB-05 (DEC-04A) | Multi-committee memberships & per-committee `memberships.role` (`member` \| `head`) authorization + Admin online-only | **Local PG16 + Unit: Passed** (Unit 54/54, isolated PG16 idempotent migration + head backfill + `v_event_attendance.expected` + hybrid user `h1`/co-head `m1` RLS & API `Passed`; MariaDB runtime pending) |
| QA-COLLAB-01 | FB-06 (DEC-05) | Inter-committee collaboration approval workflow (Admin or mutual head), strict scoping, concurrency, revocation, zero write expansion | **Local PG16 + Multi-Tab Edge: Passed** (Unit 54/54, isolated PG16 RLS write-denial `0 rows`/concurrency/revocation, and 3-profile Edge UI request->approve->read-only->revoke SSE E2E `Passed`; MariaDB runtime pending) |
| QA-DATE-01 | FB-02, AUD-16 | Past date blocked on task/event creation or due-date change. Eligible edits can keep an unchanged overdue deadline. Delayed offline sync and historical report filters remain usable. | **Passed independently in unit tests and local Edge.** All 54 unit tests, TypeScript, and the build passed. Edge saved an overdue task title edit with the original deadline preserved through milliseconds in the outgoing sync payload and blocked a newly selected past date. Historical report date fields had no minimum in prior independent Edge verification. |
| QA-UI-08..10 | FB-14, FB-15, AUD-10, AUD-11 | Dark mode, proof 1 MB/MIME check, Admin sidebar total (`49,650`), and 390px mobile responsive audit | **Browser: Passed** (Headless Edge verified Admin/Head/Member routes at `1366×900` & `390×844` with 0px horizontal overflow, 0 runtime errors, dark-mode Analytics track, `49,650` sidebar badge, and `validateProofDataUrl` unit tests; physical Android `nativePhoto()` requires device) |
| QA-UI-11 | FB-03 | Empty search inputs show `Search`, typed text replaces the placeholder, and clearing restores it. Verify that each field has a descriptive accessible name before and after typing. | **Browser: Passed independently** (Codex verified all 7/7 native inputs in local Edge before, during, and after typing and clearing) |
| QA-UI-12 | AUD-12 | In All Records, one task-page search and filter group is visible. Typing in its search updates results without Enter. Reset clears the visible filters and reloads the first result page. | **Browser: Passed** (Headless Edge verified 1 filter group & 0 segments in All Records, live typing without Enter, Reset clearing visible controls & reloading page 1 `49,650 total`, top-bar search sync, and Head/Member isolation) |
| QA-UI-13 | AUD-13 | Reset filters meets 4.5:1 text contrast in light and dark themes. | **Browser: Passed** (Measured in Headless Edge: **5.43:1** in Light mode `rgb(20, 90, 82)` on `rgb(200, 216, 208)` and **12.48:1** in Dark mode `rgb(142, 224, 197)` on `rgb(8, 16, 15)`) |
| QA-REPORT-04 | AUD-20 | Absences and member standing for upcoming, open, and closed events agree across Reports, PDF, and CSV. Only closed events contribute to finalized absences and standings. | **Passed independently.** Admin online and Head offline agreed across Reports, actual CSV, and rendered PDF. Upcoming and open events contributed no finalized absences or standing entries. The closed workshop showed three absences and one expected event per member. Exact boundaries and pending or flagged scans passed the unit test. |
| QA-APK-01 | GAP-01, FB-14 | Physical Android phone install & live camera QR scan | `Blocked` (No physical Android device connected) |

## Local user acceptance testing

Open [the CommitTask local QA website](http://localhost:8191/login) (running against real PostgreSQL 16 + RLS + DW ETL + Express API serving `CommitTask_Dev/www`; demo password `demo123`; Codex's earlier port `8190` used `preview-only`). All 8 automated live E2E role, collaboration, offline QR, offline PDF, and reconnect-reconciliation simulations (`SIM-1` through `SIM-8`) plus the 37-view Light/Dark visual & WCAG audit passed on 2026-12-09.

| Account | What to review |
|---|---|
| `ADM-001` | All Records search and Reset filters, Accounts, Analytics, and the Admin lock when offline |
| `FAC-001` | Events & Logistics and Creatives & Media tasks, assignment, event QR display, and reports |
| `FAC-002` | Community Outreach, including approving a shared task or event from another committee |
| `2026-001` | Assigned tasks, proof submission, attendance, and the Sync center |
| `2026-010` | Head actions in Events & Logistics and member actions in Community Outreach |

1. **Desktop and mobile layout.** Try a narrow window and switch themes. All Records should have one page-level search and filter group. Reset filters should clear the visible filters and restore all records.
2. **Tasks and live updates.** In separate browser profiles, open the member's Tasks page and have `FAC-001` assign a task to `2026-001` in Events & Logistics. It should appear without refreshing. The member should see only eligible records.
3. **Collaboration.** As `FAC-001`, request to share one task with Community Outreach. As `FAC-002`, approve it. Confirm that only the shared task becomes available to that committee. Edit the task while its partner view is open, then revoke sharing and confirm it disappears.
4. **Offline and recovery.** With a head or member already signed in and the app cached, disconnect and open another supported page. Make a supported change, check Sync center, then reconnect. Admin should lock when disconnected. Signing out should keep cleared records inaccessible.
5. **Attendance and reporting.** As a head, create an event and open its QR display. Check the member scanner screen and attendance states. Open Reports with a historical date range and try exports. Physical Android camera and WebView checks are part of release verification.

Report the account, page, action, and actual outcome for any issue. Render/Supabase deployment and physical Android verification remain pending release approval and device availability. MariaDB runtime remains untested.
