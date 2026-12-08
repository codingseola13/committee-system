# Phase 4 Design Brief (`DEC-02`) — Offline QR Scanning, MariBank-Style QR UX & Offline Event Creation

**Issues Covered:** `FB-07` (QR interface), `FB-08` (offline QR scanning & generation), `FB-09` (offline event creation + out-of-order sync)  
**Status:** Design prepared for user + Codex review. **No Phase 4 code implemented yet — awaiting `DEC-02` approval.**  
**Framework & Visual Constraints:** Ionic 9 + standalone Angular 21; preserve CommitTask brand greens (`#17665d`, `#16665e`, `#2e8a7e`, `#0f3b36`, `#9bbfa9`, `#eef3f0`) + lime accent (`#c5e063`); preserve single time-in per member per event and committee isolation (`FB-04`).

---

## 1. QR Interface (`FB-07`) — MariBank-Style Interaction in CommitTask Identity

### A. Member Scanner (`/app/scan`)
- **Direct camera start:** On entering `/app/scan`, auto-start the rear camera (`facingMode: "environment"`) immediately (loading prefetched `jsqr` first so offline load errors never trigger camera permission prompts).
- **Clean scan frame & controls:** Full-focus scanner viewfinder with CommitTask dark-teal framing + `#c5e063` corner brackets, explicit Stop/Retry toggle, clear status banner for offline provisional time-in vs. confirmed time-in, and collapsible manual/test token fallback drawer tucked below (not competing with the camera).
- **Lifecycle safety:** Stop all `MediaStreamTrack` instances and `cancelAnimationFrame` on route leave (`ngOnDestroy`) and when the tab hides (`visibilitychange`) so camera hardware never leaks.
- **Exception handling:** Preserve `classifyScanError()` (`src/app/core/scan-errors.ts`) distinguishing camera permission denial, missing/busy camera, insecure context, offline decoder failure, invalid QR format, unauthorized committee, and outside-window scans.

### B. Dedicated Event QR Display for Heads (`/app/events/:id`)
- Add a **"Present QR"** button on `EventDetail` (for Committee Heads) opening a dedicated full-screen high-contrast QR presentation modal (`ion-modal`):
  - White quiet-zone card with high-contrast dark-teal QR (`#153f3d` on `#ffffff`, generated locally via prefetched `qrcode` chunk — works 100% offline).
  - Event title, committee pill, Manila date/time window, live status badge (`Open now` / `Upcoming` / `Closed`), and an **"Offline event — pending sync"** badge when the event has not synced to the server yet.
  - Print / download PNG option optional; no external QR API calls.

---

## 2. Offline QR Scanning & Generation (`FB-08`)

- Phase 3's `ngsw-config.json` already prefetches `jsqr` and `qrcode` into the Service Worker `app` cache (`0` `/api/` responses cached).
- Phase 4 verifies both:
  1. **Offline QR generation:** Head creates or opens an event completely offline -> `qrcode.toDataURL(...)` renders the QR cleanly without network.
  2. **Offline QR scanning & decoding:** Member opens `/app/scan` offline -> `jsqr` decodes QR frames locally -> provisional attendance saves to IndexedDB `queue` (`validation: "accepted"` locally if inside window; marked `"Pending sync"` in UI until confirmed by server).

---

## 3. Offline Event Creation & Out-of-Order Sync (`FB-09`)

### A. Enabling Offline `event.create` for Heads
- Remove `"event.create"` from `onlineOnly` in `src/app/core/store.ts` (keeping `event.update`, `event.delete`, `membership`, `committee.*`, `user.*`, and all Admin actions `onlineOnly`).
- When a Head creates an event offline:
  1. `Events` validates title, `start < end`, and `start > Date.now()` locally (Manila -> UTC) and queues `{ type: "event.create", event }`.
  2. `domain.ts` updates `event.create` validation to compare `Date.parse(event.start) > Date.parse(op.time)` (the client creation timestamp, with sane clock-skew bounds) rather than server `Date.now()`, so a legitimate event created offline and synced after it already started is NOT falsely rejected as "in the past"!
  3. Immediately navigates to `/app/events/:id` where the Head can open the dedicated QR presentation modal offline.

### B. Backward-Compatible Structured Offline QR Payload (`committask:v1:...`)
- **Problem:** A Member offline on another device has never downloaded the Head's newly created offline event, so looking up `event` only in `store.events()` fails (`"Event not downloaded"`).
- **Solution:** Encode a compact, self-describing QR string while keeping 100% backward compatibility with existing plain `qrToken` strings:
  - Format: `committask:v1:<base64url(JSON)>` containing `{ v: 1, eventId, committeeId, qrToken, title, start, end }`.
  - **Parser (`src/app/core/qr-payload.ts`):**
    - If scanned text starts with `committask:v1:`, parse & validate all fields.
    - Otherwise, treat as a legacy raw `qrToken` and match against `store.events()` as before.
  - **Member offline validation when scanning an undownloaded `committask:v1:` QR:**
    1. Check that the signed-in Member actually belongs to `payload.committeeId` (`canCommittee(user, data, payload.committeeId)`). If not -> reject immediately (`"This event QR belongs to another committee."`).
    2. Check event window (`payload.start <= now <= payload.end`). If outside window -> reject locally (`"Attendance is only available during the event time window."`).
    3. Check local duplicate prevention: block if `data.attendance` or `state.queue` already contains an entry for `(payload.eventId, user.id)`.
    4. Queue `attendance.create` with `{ record, token: payload.qrToken, offlineEvent: { committeeId, title, start, end } }` and show provisional `"Pending sync (awaiting event upload)"` state in Attendance & Sync Center.

### C. Handling Member Reconnecting BEFORE Event Creator (Head) — **Sub-Decision for `DEC-02`**

Because a Member may reconnect and sync before the Head uploads the offline-created event, we need an approved server strategy for `attendance.create` referencing a not-yet-synced `eventId`:

| Option | How Out-of-Order Sync Works | DB Schema Change? | Trade-offs |
|---|---|---|---|
| **Option A (Recommended — Zero Schema Migration)** | Server checks `events` for `record.eventId`. If missing **and** `op` carries `offlineEvent` metadata for a committee the Member belongs to, `/api/sync` returns `state: "waiting_event"` (without failing the rest of the queue!). The client keeps the operation in IndexedDB `queue` (`state: "pending"`, status label `"Waiting for head to upload event"`) and retries automatically on background sync / visibility / reconnect (up to a 7-day expiry, after which it flags for review). Once Head syncs `event.create`, Member's next sync validates `qrToken`, membership, time window, and uniqueness via `applyCommand` + `uq_attendance_event_user`. | **None** (preserves frozen IM103 schema) | Zero DB/RLS migration risk; works identically on PG, Supabase, and MariaDB. Requires the Member's device to reconnect once after the Head syncs (handled automatically by background sync / next app open). |
| **Option B (Server-Side Deferred Queue Table)** | Add an additive table `pending_offline_attendance` (in `database/01_schema.sql`, `database/pg/01_schema.sql`, `03_roles.sql` grants + RLS). When Member reconnects first, server persists the provisional scan in `pending_offline_attendance` (unique on `(event_id, user_id)`), and returns `state: "pending_event"`. The moment Head syncs `event.create`, server resolves all matching pending rows inside the same transaction, validating `qrToken` + membership + window, inserting confirmed `attendance` or creating `flags` on mismatch/out-of-window. | **Yes — 1 new table + RLS policy** (both PG & MariaDB) | Member does not need to reconnect a second time after Head syncs; server holds the provisional scan centrally. Requires schema update on local PG, Supabase, and MariaDB. |

### D. Security & Integrity Guarantees (Both Options)
1. **No spoofed offline events:** A Member scanning a forged QR can NEVER create an event or confirm attendance. Server-side confirmation ONLY succeeds if an authorized **Head** of `committeeId` genuinely syncs an `event.create` with the exact matching `(event_id, qr_token)`.
2. **Duplicate prevention:** Client checks local cache + pending queue for `(eventId, userId)`; server enforces `uq_attendance_event_user` + `processed_operations` idempotency.
3. **Invalid / out-of-window flagging:** If the Head's synced event has a different `qr_token`, or the Member's `timeIn` falls outside the Head's actual `[starts_at, ends_at]` window, server records `validation: "review"` + an unacknowledged row in `flags` (never silently counted in confirmed attendance rates).
4. **Committee isolation (`FB-04`):** Both client and server verify Member belongs to `event.committeeId` (plus PostgreSQL RLS on `events` and `attendance`).

---

## 4. Planned Verification Matrix (Upon `DEC-02` Approval)

- **Unit tests (`tests/domain.test.ts`):**
  - `committask:v1:` QR payload encode/decode + legacy raw token compatibility + tampered/malformed payload rejection.
  - Cross-committee QR rejection, local duplicate scan prevention, delayed offline `event.create` sync past `start` time using `op.time`.
  - Out-of-order sync: Member syncs before Head -> stays pending/waiting -> Head syncs `event.create` -> Member attendance validates once, duplicate replay ignored, mismatched `qrToken` or outside-window scan flagged.
- **Local Headless Edge E2E (synthetic API):**
  - Head creates event completely offline -> opens full-screen QR modal -> `qrcode` renders valid data URL offline.
  - Member scans/submits QR completely offline (without ever downloading the event) -> provisional attendance recorded -> Member reconnects BEFORE Head -> attendance stays pending (not failed, not confirmed) -> Head reconnects & syncs event -> attendance confirms cleanly with 0 duplicates.
- **Deferred to Phase 10:** Live Render HTTPS deployment and physical Android phone camera QR test (`QA-APK-01`).

---

## 5. Approval Needed (`DEC-02`)

Please reply to approve **DEC-02** and choose:
- **DEC-02 Option A** (zero DB schema change — client holds `"waiting_event"` until Head uploads event), **or**
- **DEC-02 Option B** (1 additive `pending_offline_attendance` table + RLS for server-side resolution the instant Head syncs).
