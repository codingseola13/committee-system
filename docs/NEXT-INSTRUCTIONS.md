# CommitTask — Next Instructions

This document is my official response to your three questions and authorization to proceed with the specified phases and third-party skill installations in `CommitTask_Dev`.

## 1. User and Defense-Panel Feedback

Make sure the following feedback items are included in `docs/FEEDBACK-TRACKER.md`. Merge them with existing entries and avoid duplicates.

- **Real-time updates:** Users should not have to manually refresh the application to see updated records. Provide immediate local UI feedback and automatic updates across connected devices.
- **Date restrictions:** Prevent users from selecting invalid past dates when creating new tasks and events. Preserve historical report filtering and valid delayed offline synchronization.
- **Search placeholders:** Standardize all search bar placeholders to simply `Search`. Retain accessible labels.
- **Committee isolation:** Heads and members must only have access to records within their authorized committees. For example, Creatives must not automatically see Documentation's tasks, attendance, members, or reports. Enforce this in the API, database access, offline cache, synchronization, search, exports, and real-time updates, not just the UI.
- **Multiple committee memberships:** Support users belonging to multiple committees, subject to explicit authorization. Confirm whether committee-specific head/member roles require a schema change before implementing one.
- **Inter-committee collaboration:** Allow committees to collaborate on specific tasks and events without exposing unrelated internal records. Use administrator authorization or mutual approval between authorized committee heads as the selected approval model. New offline requests may be queued, but must not grant access until server-approved. Resolve remaining permission details before changing the database.
- **QR interface:** Use MariBank's QR scanning experience as an interaction reference. Open the camera directly when scanning is selected and provide a dedicated event QR display for heads. Preserve CommitTask's visual identity and existing event-based attendance rules.
- **Offline QR scanning:** QR generation, local decoding, scanning, and provisional attendance recording must work without internet after initial authenticated setup.
- **Offline event creation:** Heads must be able to create completely new events offline, even when members have not previously downloaded those events. Handle members reconnecting before the event creator. Keep dependent attendance pending until server validation is possible; prevent duplicates and flag rejected records.
- **Offline navigation:** Fix buttons, routes, and pages that become inaccessible when internet connectivity is lost.
- **Offline startup:** The application must not require the Render backend to be awake before previously authenticated users can access offline-supported features.
- **Offline resource availability:** Users must not have to visit every page while online before those pages become accessible offline. Inspect the app shell, service worker, lazy-loaded bundles, route guards, and APK packaging.
- **Exception handling:** Fix misleading camera permission errors when the actual problem is network connectivity or another unrelated failure. Distinguish actual permission denial, unsupported camera environments, scanner errors, unavailable event data, and network or backend failures.
- **Cross-platform compatibility:** Maintain functional and responsive desktop browsers, mobile browsers, and Android APK experiences. Keep the Admin Web Dashboard online-only as specified in the proposal.
- **UI/UX quality:** Review the entire application for design inconsistencies, accessibility issues, unnecessary elements, poor visual hierarchy, and AI-generated UI slop.

Treat the reported demonstration issues as UAT findings. Distinguish them from additional engineering requirements and proposed improvements. Do not assume a root cause until verified.

## 2. Proceed with Phase 1 + Phase 2

Yes, proceed within `CommitTask_Dev`.

First, verify the existing phase definitions and align them with the following overall priorities:

1. Repository audit and baseline verification.
2. Security, role-based authorization, and committee isolation.
3. Genuine offline startup and navigation.
4. Offline QR scanning and event creation.
5. Synchronization reliability and data integrity.
6. Real-time updates and immediate UI feedback.
7. Multiple committee memberships and inter-committee collaboration.
8. Date validation and search improvements.
9. Architecture, code quality, and UI/UX improvements.
10. Comprehensive QA and regression testing.

Complete the initial audit before making significant application changes. Approval is for Phase 1 and Phase 2, not an unconditional authorization to implement all later phases.

Proceed independently with routine, reversible improvements and appropriate tests within the approved scope. Do not repeatedly ask for approval for minor changes.

Ask for approval when a decision involves major architectural changes, database migrations, authentication replacement, significant redesigns, destructive operations, Android packaging replacement, or changes to approved business requirements.

Preserve the existing application, visual identity, database architecture, warehouse, ETL, replication, and other academic deliverables. Inspect the current branch and Git status first, and preserve unrelated or uncommitted user changes.

## 3. Third-Party Skills

Yes, I want to install the relevant third-party skills rather than relying exclusively on local or previously installed skills.

Discover, inspect, and install the following where available and compatible:

### Code quality and anti-slop

- Deslop
- Thermo-Nuclear Code Quality Review
- TypeScript Best Practices

Source: https://github.com/cursor/plugins

- Oxlint Config, only if compatible with the existing Angular linting infrastructure. The original Cloudflare link was truncated; verify the canonical source and actual skill name before installation. Do not replace Angular template linting or install competing lint tools without justification.

### Architecture, critical thinking, and testing

- Improve Codebase Architecture
- Grill Me
- Relevant TDD, debugging, architecture, and QA skills

Source: https://github.com/mattpocock/skills

### Verification

- Create Verification Skill by Lauren Tan

Source: https://github.com/cursor/plugins

### UI/UX and design

- Impeccable by Paul Bakaus — https://impeccable.style/
- Relevant interface design skills by Jakub Krehel — https://github.com/jakubkrehel/skills
- Relevant design engineering, interaction, motion, and animation skills by Emil Kowalski — https://github.com/emilkowalski/skills

### Framework-specific skills

- Official Angular skills — https://github.com/angular/skills
- Supabase PostgreSQL best practices — https://github.com/supabase/agent-skills
- Relevant Capacitor and Android development skills, subject to compatibility with the actual APK implementation.

Use `docs/SKILL-SOURCES.md` as the installation reference. Verify actual repository names, available skill names, installation commands, and compatibility with the installed Antigravity CLI version before installing. Do not assume outdated skill names are still available.

Discover available skills using the package manager's supported listing command, and verify the supported Antigravity installation target. On Windows, use `npx.cmd` when needed to avoid PowerShell script restrictions. Install relevant skills at the project level. Avoid duplicate or incompatible skills.

Inspect third-party source instructions and request terminal approval where required. Do not run untrusted scripts, enable external hooks, expose credentials, or change application dependencies merely to install agent skills. Record installed, skipped, unavailable, and incompatible skills and their sources. If a skill cannot be installed, continue with the appropriate local project skill and disclose the limitation.

## 4. Automatic Skill Activation

I do not want to manually invoke slash commands every time I request a task.

Configure persistent rules and skill descriptions using the installed Antigravity version's supported discovery and activation conventions so that relevant skills are automatically discovered and applied depending on the task.

For every substantial implementation:

- Analyze requirements and edge cases.
- Review architectural implications.
- Implement focused changes.
- Review code quality and remove unnecessary complexity.
- Review UI/UX when applicable.
- Verify security, authorization, and data integrity.
- Test online and offline behavior when applicable.
- Perform regression testing.
- Update the feedback tracker and relevant documentation.

Do not load every skill unnecessarily. Apply the appropriate combination of skills based on the task. Adapt guidance to the existing Ionic, Angular, TypeScript, Express, PostgreSQL/Supabase, IndexedDB, and Android implementation. Do not blindly apply React or Next.js conventions.

Keep essential standards persistently active. Use relevant specialized skills on demand without requiring manual slash commands. Confirm that the agent can discover the installed skills and project rules.

## 5. Verification and Progress Tracking

Maintain the feedback tracker as the single source of truth for reported issues and their resolution.

Record:

- Feedback ID and reported behavior
- Verified root cause and affected files
- Proposed solution and implementation status
- Acceptance criteria and test case IDs
- Actual verification results and remaining limitations

Do not mark an issue as resolved merely because the code compiles.

Run actual verification and distinguish Passed, Failed, Partially Verified, Blocked, and Not Tested functionality. Do not fabricate browser, Android, database, or offline testing results.

Use the existing test infrastructure where suitable. Run relevant unit tests, production builds, type/lint checks, API authorization checks, and browser regression tests. Review database and evidence scripts before executing them; use isolated development environments and synthetic test data only.

For offline verification, test startup after initial authenticated setup, unvisited offline routes, airplane mode, camera and QR decoding, persistence after app restart, reconnection, duplicate prevention, and cross-device event dependencies. Physical Android tests must be reported separately from browser tests. If a device or environment is unavailable, mark the relevant tests as blocked or not tested.

You may now proceed with the setup, skill installation, baseline audit, and approved Phase 1 and Phase 2 work.

Do not commit, push, deploy, or modify production data without my explicit approval.

## 6. Expected Handoff

After the approved work, provide:

1. Installed, missing, and incompatible skill inventory.
2. Persistent rule and skill configuration summary.
3. Evidence-based audit findings and baseline test results.
4. Reproduced UAT issues and verified root causes.
5. Focused Phase 1 and Phase 2 changes, affected files, and verification results.
6. Remaining blockers, decisions requiring approval, and prioritized next steps.

Stop before unapproved major migrations or later-phase implementation. Keep the existing system working and make each change reviewable.
