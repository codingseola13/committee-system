# Development notes

We kept the member, committee head and administrator screens in one Angular project so the class demonstration runs locally with one command. The accepted demo data and each user's cached data are separate inside Ionic Storage. This is a simulation, not a network service.

A task keeps progress (Pending, Ongoing, Done) separate from review (Not submitted, Awaiting review, Returned, Approved). A return requires feedback. We retain submission and attendance history rather than allowing deletion of records that someone has already used.

Changes to tasks and attendance can wait in a local queue. Account, committee, membership and event setup need the simulated server to be reachable. The queue replays in order; a repeated operation ID has no second effect. Revisions identify stale task, event and committee edits. Rejected actions stay visible in Sync center.

Manila-time inputs convert to UTC before storage. Event attendance includes both endpoints of the configured window. The QR is stable across edits to an upcoming event, but a static code does not prove that someone is physically present. Only one time-in per person and event is allowed.

The login screen uses demo accounts and `demo123`. A local session age check models expiration; it is not a JWT or authentication backend. We would need server-side authorization, safe credential handling, audit retention rules, attendance corrections, and a historical roster policy before using actual records.

The browser implementation can compress photos, decode QR video frames and download CSV/PDF files. Android camera permissions, scanning, export sharing, native builds and device layouts still need physical testing. We also need a working dependency installation and full Angular/browser checks before treating this revision as release-tested.
