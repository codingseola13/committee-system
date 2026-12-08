# Skill Sources & Installation Inventory

**Workspace:** `CommitTask_Dev`  
**Discovery Root:** `.agents/skills/` (Antigravity native project-level discovery)  
**Lockfile:** `skills-lock.json`  
**CLI Used:** `npx.cmd skills@latest` (`skills@1.10.1`, target `-a antigravity --copy -y`)  
**Security Policy:** Installed as local copied files only; zero external hooks enabled; zero `package.json` application dependencies changed; bundled scripts under `.agents/skills/*/scripts/` must NOT be executed without explicit user approval.

---

## 1. Installed Project-Local Custom Skills (4)

| Skill Name | Path | Purpose |
|---|---|---|
| `committask-ui-guard` | `.agents/skills/committask-ui-guard/SKILL.md` | CommitTask brand green + `#c5e063` palette, Geist typography, Angular 21 signals, Ionicons registration, dark mode. |
| `committask-db-rls` | `.agents/skills/committask-db-rls/SKILL.md` | Dual-engine PG/Supabase + MariaDB, RLS `app.user_id`, 4 DB roles, atomic ETL, Supabase Storage proofs. |
| `committask-offline-sync` | `.agents/skills/committask-offline-sync/SKILL.md` | IndexedDB queue, backoff retry, Render cold-start recovery, HMAC sessions, replay idempotency. |
| `committask-qa-audit` | `.agents/skills/committask-qa-audit/SKILL.md` | Audit commands, defect reproduction, honest verification states, tracker updates. |

---

## 2. Installed Third-Party Skills (25)

| Category | Skill Name | Source Repository | Security Audit & Usage Notes |
|---|---|---|---|
| **Code Quality & Anti-Slop** | `deslop` | `github.com/cursor/plugins` (`--full-depth`) | Safe / Low Risk. Pure Markdown. |
| | `thermo-nuclear-code-quality-review` | `github.com/cursor/plugins` (`--full-depth`) | Safe / Low Risk. Pure Markdown. |
| | `thermo-nuclear-review` | `github.com/cursor/plugins` (`--full-depth`) | Safe / Low Risk. Pure Markdown. |
| | `typescript-best-practices` | `github.com/cursor/plugins` (`--full-depth`) | Safe / Low Risk. Pure Markdown. |
| **Verification** | `create-verification-skill` | `github.com/cursor/plugins` (Lauren Tan) | Gen Safe, 0 Socket alerts, Snyk Med (automation guidance). Markdown only. |
| **Architecture & Debugging** | `improve-codebase-architecture` | `github.com/mattpocock/skills` | Gen Safe, 0 Socket alerts, Snyk Critical (HTML report template uses CDN scripts). Note: frontmatter has `disable-model-invocation: true`; invoke on demand; do not run external scripts. |
| | `grill-me` | `github.com/mattpocock/skills` | Safe / Low Risk. Pure Markdown. |
| | `diagnosing-bugs` | `github.com/mattpocock/skills` | Safe / Low Risk. Contains `scripts/hitl-loop.template.sh` — do NOT execute without approval. |
| | `codebase-design` | `github.com/mattpocock/skills` | Safe / Low Risk. Pure Markdown. |
| **UI/UX & Design** | `impeccable` | `github.com/pbakaus/impeccable` (`https://impeccable.style/`) | Gen Safe; Socket/Snyk flagged binary launcher (`scripts/impeccable.cmd`) & hooks reference. **Policy:** Use Markdown playbooks & `reference/craft-floor.md` only; never execute `scripts/impeccable*` or enable hooks without explicit approval. |
| | `better-interface` | `github.com/jakubkrehel/skills` | Safe / Low Risk. |
| | `better-accessibility` | `github.com/jakubkrehel/skills` | Safe / Low Risk. |
| | `better-ui` | `github.com/jakubkrehel/skills` | Safe / Low Risk. |
| | `better-layout` | `github.com/jakubkrehel/skills` | Safe / Low Risk. |
| | `better-writing` | `github.com/jakubkrehel/skills` | Safe / Low Risk. |
| | `interface-review` | `github.com/jakubkrehel/skills` | Gen Safe, 0 Socket alerts, Snyk Med (review instructions). |
| **Design Engineering & Motion** | `emil-design-eng` | `github.com/emilkowalski/skills` | Gen Safe, 0 Socket alerts, Snyk Med. Adapt to Angular/Ionic (ignore React-specific examples). |
| | `mobile-native` | `github.com/emilkowalski/skills` | Safe / Low Risk. Directly useful for mobile browser + Android WebView polish. |
| | `review-animations` | `github.com/emilkowalski/skills` | Safe / Low Risk. |
| | `fix-layout-shift` | `github.com/emilkowalski/skills` | Gen Safe, 0 Socket alerts, Snyk Med. Contains `scripts/shifts.cjs` — do NOT execute without approval. |
| **Frameworks & DB** | `angular-developer` | `github.com/angular/skills` | Official Angular team skill. Gen Safe, 0 Socket alerts, Snyk Med. |
| | `supabase-postgres-best-practices` | `github.com/supabase/agent-skills` | Official Supabase Postgres skill. Safe / Low Risk. |
| | `ionic-angular` | `github.com/capawesome-team/skills` | Safe / Low Risk. Matches `@ionic/angular` 9 + Angular 21 stack. |
| | `capacitor-angular` | `github.com/capawesome-team/skills` | Safe / Low Risk. Note: `package.json` uses `@capacitor/camera`, while APK build uses custom Java WebView (`android-client/Main.java`). |
| | `capacitor-offline-first` | `github.com/cap-go/capgo-skills` | Safe / Low Risk. Adapt guidance to CommitTask's IndexedDB (`@ionic/storage`) + WebView architecture. |

---

## 3. Skipped, Duplicate, or Incompatible Skills

| Candidate | Source | Status | Reason |
|---|---|---|---|
| `migrate-oxlint-config` / Oxlint Config | `github.com/cloudflare/oxlint-config` | **Skipped (Incompatible)** | CommitTask uses Angular 21 + Prettier with no ESLint/Oxlint setup; adding Cloudflare's Oxlint preset would introduce a competing lint tool without justification. |
| `tdd`, `code-review` | `github.com/mattpocock/skills` | **Skipped (Duplicate)** | Antigravity already provides global `superpowers/test-driven-development` and `coderabbit/code-review`. |
| `angular-new-app` | `github.com/angular/skills` | **Skipped (Out of Scope)** | Greenfield scaffolding only; CommitTask is an existing codebase. |
| `supabase` (general) | `github.com/supabase/agent-skills` | **Skipped (Stack Mismatch)** | Targets `supabase-js` / Next.js / React SSR; CommitTask uses direct `pg` Session Pooler + Storage REST API. |
| `animate-expo`, `ask-sonner`, `write-swift` | `github.com/emilkowalski/skills` | **Skipped (Incompatible Stack)** | React Native/Expo, React Sonner, and Swift/iOS only. |
| `check-agent-compatibility` | `github.com/cursor/plugins` | **Skipped (Upstream Parse Error)** | `skills` CLI skipped upstream due to malformed YAML frontmatter. |

---

## 4. Already-Installed Global / Plugin Skills (Active Automatically)

- **Process & QA:** `brainstorming`, `writing-plans`, `systematic-debugging`, `test-driven-development`, `verification-before-completion`, `requesting-code-review`, `code-review`
- **Browser & A11y:** `chrome-devtools`, `a11y-debugging`, `debug-optimize-lcp`, `memory-leak-debugging`, `cookie-debugging`
- **Docs & Prose:** `sepia`, `context7-mcp`
