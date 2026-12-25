# Quillion — Feature Tracker & Change Log

**Spec Baseline:** Quillion PRD v2.1 (`https://quillion.lan`)  
**Last Updated:** 2026-12-26

This file tracks all baseline features, additions, and spec changes outside the original `.docx` / `.pptx` files so requirements stay synchronized across docs, Stitch UI, API, and Angular frontend.

---

## Status Legend

- `Planned (Phase N)` — Approved for build, not yet implemented
- `In Progress` — Currently being built
- `Done` — Implemented and verified
- `UI Needed` — Needs a Stitch screen update before/during build
- `Deferred` — Explicitly outside v1 (Phase 4+)

---

## Feature Registry

| ID | Feature | Phase | Stitch UI | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| F-01 | Auth: Login, Register, Logout, Refresh (`quillion_rt`, EdDSA JWT, Web Locks `quillion-auth-refresh`) | Phase 1 | `AuthLogin.html` | Done (Code & Build) | In-memory JWT Signal; rotating opaque refresh cookie with reuse detection. |
| F-02 | Public registration outside login + `max_users` limit (default `10`, admin-editable) | Phase 1 | `AuthLogin.html` / `AiSettings.html` | Done (Code & Build) | Atomic check using `SELECT ... FOR UPDATE` on `instance_ai_config` during `POST /api/auth/register`. |
| F-03 | Seeded single `admin` user (`npm run seed:admin` + DB index `004_single_admin.sql`) | Phase 1/5 | N/A (CLI / Installer) | Done (Code & Build) | `uq_users_single_admin` enforces strictly one admin; registration always forces `role = 'user'`. |
| F-04 | Admin AI Settings: endpoint allowlist, `num_ctx`, embedding model, optional encrypted API key (AES-256-GCM) | Phase 1/3 | `AiSettings.html` | Done (Code & Build) | API never returns raw key—only `has_api_key` flag + clear/replace actions. |
| F-05 | Admin per-user storage usage overview table | Phase 1 | `AiSettings.html` | Done (Code & Build) | `GET /api/admin/users/storage` (`role === 'admin'`, `403` otherwise): name, email, role, status, doc count, used/quota bytes, `%`. |
| F-06 | Document upload (50 MB cap, 5 GB quota lock, magic-byte validation) & durable `ingestion_jobs` worker | Phase 1 | `DocumentsLibrary.html` | Done (Code & Build) | PDF (text-layer only), DOCX, TXT, MD. Scanned PDFs fail cleanly (no OCR in v1). |
| F-07 | Filtered Hybrid RAG (iterative HNSW + GIN FTS + RRF) with cosine similarity no-evidence guard | Phase 1 | `RagChat.html` | Done (Code & Build) | Single PG transaction (`SET LOCAL hnsw.*` + RLS). Fixed "not found" reply skips LLM. |
| F-08 | Unbuffered `fetch` SSE chat streaming with citations, follow-up query rewriting (matched `num_ctx` + greeting bypass) & `h.mm AM/PM` timestamps | Phase 1/3 | `RagChat.html` | Done | Uses `AbortController` (ChatGPT/Gemini Stop button) + single `401` Web-Locks refresh retry. |
| F-09 | **Sidebar Chat History** (select/resume session, hover Pin/Rename/Delete, drag-and-drop reorder, marquee hover scroll, auto-hiding `4px` scrollbar) | Phase 1/3 | `RagChat.html` (`Recent Chats` sidebar) | Done | Replaced standalone `/history` page; pinned always stay on top, last-worked chats rise to top. |
| F-10 | Non-blocking document versioning (`v1` stays searchable while `v2` indexes) | Phase 2 | `DocumentDetail.html` | Done (Code & Build) | Version history, upload new version, retry failed version on `/documents/:id`. |
| F-11 | Inline document preview (PDF HTTP `Range`, sanitized MD/TXT/DOCX) + citation deep-linking | Phase 2 | `DocumentDetail.html` | Done (Code & Build) | `/preview` + `/chunks` endpoints, PDF `#page=N` + open in new tab, highlighted cited chunk tab, download button. |
| F-12 | Category CRUD + protected `General` + transactional chunk `category_id` sync | Phase 1 (basic) / Phase 2 (full) | `Categories.html` | Done (Code & Build) | Modal create dialog; case-insensitive unique index `(tenant_id, user_id, LOWER(name))`; move category dropdown on `/documents/:id`. |
| F-13 | Soft deactivate & transactional hard purge via `file_cleanup_outbox` | Phase 2 | `DocumentsLibrary.html` | Done (Code & Build) | Decrements `users.storage_used_bytes` atomically; background sweeper removes files. |
| F-14 | Profile, password change, active sessions revoke, chat history export | Phase 2 | `ProfileSecurity.html` | Done (Code & Build) | Parsed device rows, password eye toggles, export JSON/MD via `GET /api/conversations/export?format=json \| md`. |
| F-15 | 25–30 question retrieval `eval/` harness (Hit Rate@5, MRR) & p50/p95 benchmarks | Phase 3 | N/A | Done (Baseline Recorded) | 28-question suite (`eval/`). Baseline (`0.30`→`0.55`): **100% Hit@5 (23/23)**, **0.978 MRR**, **100% citation accuracy**, Neg FP **100% → 20% (1/5)**, retrieval **p50 71 ms / p95 93 ms**. |
| F-16 | Nightly backup (`pg_dump` + uploads sync), JWT key rotation & GitHub Actions CI | Phase 3 | N/A | Done | `backup.ps1`/`.sh`, `restore.sh`, `rotate-jwt-key.mjs`, and `ubuntu-latest` CI workflow. |
| F-17 | Organization / Team mode | Phase 4+ | — | Deferred | Post-v1 roadmap (Electron desktop shell moved to F-23). |
| F-18 | Configurable Session Auto-Logout (`002_auto_logout.sql`, admin slide toggle, user `5–240 min`, default `30 min`) | Phase 3 | `Settings` / `Profile` | Done | Cross-tab `IdleLogoutService` + `/login?reason=idle` banner. |
| F-19 | Background Chat Runs (`ChatRunService`) with sidebar status indicators | Phase 3 | `RagChat.html` | Done | Concurrent per-chat streams survive route switches; sidebar spinner / ready dot / error dot; restores `"Searching your documents..."` on return. |
| F-20 | Dark-mode UI Overhaul & Single-Source Theme Tokens (`_tokens.scss`) | Phase 3 | All screens | Done | `<app-select>`, redesigned `<app-confirm-dialog>`, directional tab & auth animations, modal upload/create dialogs, single-Q wordmark, smooth sidebar collapse animation. |
| F-21 | Chat greeting & broad summary fallback (`chat.service.ts`, `rag.ts`) | Phase 5 | `RagChat.html` | Done | Instant greeting reply; summary/overview prompts fall back to top scoped chunks while keeping strict `0.55` threshold for off-topic queries. |
| F-22 | Compact About dialog, sidebar footer `info` trigger, favicon & illustrated User Manual (PDF/DOCX) | Phase 5 | `AboutQuillionCompact.html` | Done | Served at `/assets/manual/` and bundled locally under `resources/manual/` + System Tray. |
| F-23 | Hardened Electron desktop shell & All-in-One Windows Server + Admin NSIS installer (`apps/desktop/`) | Phase 5 | N/A (NSIS) | Done | Root/issuer CA pinning, sandboxed shell, no menu strip, tray lifecycle, Server/Admin wizard, UID `1000` secrets, reset prompt, exact error dialog, safe Docker uninstall prompt. |
| F-24 | Client PWA installability (`manifest.webmanifest`, privacy-safe `sw.js`, PNG icons) | Phase 5 | N/A | Done | Zero caching of private API/doc responses; Chrome/Edge install icon once Caddy `root.crt` is trusted. |

---

## Change Log

### 2026-12-26 — Phase 5 Complete (Desktop App, Single Admin, Manual, PWA & Server Installer)

- **`6cdf4f0`:** Added hardened thin Electron shell (`apps/desktop/`), no menu bar strip, tray lifecycle, root/issuer CA pinning, and instant greeting + broad summary fallback in `chat.service.ts` / `rag.ts`.
- **`2fee46d`:** Enforced strictly one admin at the PostgreSQL level (`004_single_admin.sql` + `seed-admin.ts` guard), allowed NSIS elevation (`allowElevation: true`), and aligned `:8443` `CORS_ORIGINS`/`APP_ORIGIN` defaults.
- **`220877d`:** Added compact Stitch-designed About dialog (`info` icon inside sidebar profile pill), Quillion `favicon.ico`, and illustrated `Quillion-User-Manual.pdf`/`.docx` served via Caddy and bundled into `resources/manual/` + System Tray.
- **`de6f0b3` + installer & UI fixes:** Added privacy-safe Client PWA (`manifest.webmanifest`, `sw.js`, `192`/`512`/maskable PNG icons, Caddy headers) and upgraded `Quillion-Setup-1.0.0.exe` into an All-in-One Server + Admin NSIS installer (`installer.nsh` + `bootstrap-server.ps1`) with Docker check, existing-stack reset prompt, UID `1000` secret ownership, register-based credential passing, exact error surfacing via `last-setup-error.txt`, Windows PowerShell 5.1 `Invoke-Native` stderr guard, and interactive PowerShell Docker uninstall cleanup. Fixed table row-border alignment on Documents Library and Settings → User Storage (moved `display: flex` off `<td>` into inner wrapper `<div>`s).

### 2026-12-24 — Phase 3 Complete (PRD Gaps G-1–G-7, Tests, Eval Harness, Ops Scripts & CI)

- **G-1:** Added embedding drift stats (`active_chunks`, `mismatched_chunks`, `active_documents`) and `POST /api/admin/reindex` + Admin Settings UI button.
- **G-2:** Added **Documents scope** pill selector in `/chat` wired to backend `document_ids` (simplified to single-select per user preference).
- **G-3:** Added `chunk_size` and `chunk_overlap` controls in Workspace Settings.
- **G-4:** Switched DOCX chunking to `mammoth.convertToHtml()` preserving `<h1>`–`<h3>` headings in `metadata_json`.
- **G-5:** Added tighter per-route rate limits (`auth` `15/min`, `upload` `20/min`, `chat` `30/min`).
- **G-6:** Added `core/auth/error.interceptor.ts` registered alongside `authInterceptor`.
- **G-7:** Added optional `JWT_PREV_PUBLIC_KEY_PATH` fallback in `jwt.ts` for zero-downtime key rotation.
- **Tests:** Added `node:test` suites for `ssrf`, `crypto`, `jwt`, `chunker`, and `SafeMarkdownPipe`.
- **Eval:** Added `eval/` corpus (`.md`, `.txt`, text-layer `.pdf`), 28 curated questions (incl. 2 follow-ups & 5 negative cases), and `npm run eval:retrieval`.
- **Ops & CI:** Added `backup.ps1`, `backup.sh`, `restore.sh`, `rotate-jwt-key.mjs`, and public-repo safe `.github/workflows/ci.yml` (`ubuntu-latest` only).

### 2026-12-24 — Module Symmetry, Docs Cleanup & API Reference

- Extracted `apps/api/src/modules/chat/chat.service.ts` so all 7 backend modules follow `<domain>.{routes,schemas,service}.ts`.
- Removed duplicate `Docs/assets/` folder; `README.md` now references the Angular app's brand SVGs directly under `apps/web/public/assets/brand/`.
- Added inline helper note under Admin Settings API key clarifying it sends `Authorization: Bearer <key>` to an allowlisted Ollama-compatible endpoint.
- Added [Docs/ARCHITECTURE.md](./ARCHITECTURE.md) and [Docs/API.md](./API.md) for GitHub-readable technical documentation.

### 2026-12-24 — Architecture Refactor, Dark-Mode Only & Status Pill Removal

- **Backend (`apps/api/src/`):** Refactored flat `routes/` into domain modules (`modules/<domain>/<domain>.{routes,schemas,service}.ts`), moved `env.ts` → `config/env.ts`, and removed redundant `services/crypto-bridge.ts`.
- **Frontend (`apps/web/src/app/`):**
  - Split every Angular component (`shell`, `auth`, `chat`, `history`, `documents`, `document-detail`, `categories`, `settings`, `profile`) into separate `.ts`, `.html`, and `.scss` files (`templateUrl`, `styleUrl`).
  - Added dedicated feature `data/` API services (`DocumentsApiService`, `CategoriesApiService`, `SettingsApiService`, `ProfileApiService`) so page components stay thin with zero direct `HttpClient` calls.
  - **Removed light mode** (`ThemeService`, `[data-theme='light']` tokens, theme toggles) — Quillion UI is **dark-mode only** for now.
  - **Removed sidebar `HTTPS LAN · Ollama Online` status pill** and its `/api/health` fetch from the shell.

### 2026-12-24 — Phase 2 Complete (Preview, Versioning, Chat History Page, Safe Markdown & Export)

- Added `GET /api/documents/:id/versions/:versionId/preview` (PDF/MD/TXT/DOCX), `GET /api/documents/:id/versions/:versionId/chunks`, and `?download=1` on `/file`.
- Added `GET /api/conversations/export?format=json|md` (RLS-scoped personal export).
- Added `/documents/:id` (`DocumentDetailPage`) matching Stitch `DocumentDetail.html` with inline preview, citation deep-linking (`?version=&page=&heading=&chunk=`), non-blocking version history, Upload New Version, retry, category move (chunk sync), deactivate, and hard purge.
- Added `/history` (`HistoryPage`) matching Stitch `ChatHistory.html` with live search, pin/unpin, rename, and delete.
- Added `SafeMarkdownPipe` (escapes HTML first, defense-in-depth with Angular sanitization) + Pin/Unpin + Regenerate in `/chat`, plus Export JSON/MD in `/profile`.
- Upgraded `/documents` with category filter, sort selector, and links to `/documents/:id`.

### 2026-12-24 — Sidebar Chat History (Select, Hover Rename & Delete)

- **Source:** User update + Stitch `RagChat.html` / `ChatHistory.html`.
- **Change:** Promoted interactive sidebar chat history into **Phase 1**:
  - Clicking any past session in the left sidebar (`Recent Chats`) loads and resumes that thread (`GET /api/conversations/:id`).
  - Hovering (or keyboard focus via `focus-within`) over a session row reveals **Rename** (`edit` icon → inline input, `Enter`/blur saves via `PATCH /api/conversations/:id`, `Escape` cancels) and **Delete** (`delete` icon → removes thread via `DELETE /api/conversations/:id` with confirmation if active).
  - Dedicated `ChatHistory.html` screen in Stitch can also be used for searching/managing all sessions when the list grows beyond the sidebar preview.
- **Database Impact:** None—existing `conversations` (`id, tenant_id, user_id, title, scope_json, is_pinned, created_at, updated_at`) and `messages` (`ON DELETE CASCADE`) tables already support this cleanly.

### 2026-12-24 — Registration Limit, Seeded Admin & Admin Storage/API Key Controls

- **Source:** User update.
- **Changes:**
  - Public registration accessible outside `/login` (with link/toggle to `/register`).
  - Added `max_users INTEGER NOT NULL DEFAULT 10` to `instance_ai_config`, editable by `admin` in AI Settings. Enforced atomically on `POST /api/auth/register`.
  - Admin account bootstrapped via env-driven CLI script (`npm run seed:admin`).
  - Admin AI Settings extended with optional AES-256-GCM encrypted API key input (write-only; never exposed raw) and a **User Storage Usage** table (`GET /api/admin/users/storage`).
- **Database Impact:** Add `max_users INTEGER NOT NULL DEFAULT 10 CHECK (max_users >= 1)` to `instance_ai_config`.

### 2026-12-24 — Spec Alignment (v2.0 → v2.1 Quillion) & Dev Environment Notes

- Locked branding & identifiers to **Quillion v2.1** (`https://quillion.lan`, `quillion_rt`, `quillion-auth-refresh`), superseding `Private RAG Application` / `VaultRAG LAN` / `ai.lan` / `rag_rt` from the v2.0 PDF.
- **Minor Stitch vs. Brand Token Note:** Stitch `DESIGN.md` currently uses `--primary: #2ea078` (muted emerald), whereas the brand tokens snippet uses `--q-accent: #34d399` (dark) / `#047857` (light). Standardize on `--q-accent: #34d399` / `#047857` in Angular `styles.scss` (or update Stitch `DESIGN.md` to match).
- **Local Dev Hardware Note:** Docker host has 8 CPUs, ~11.5 GB RAM, Intel UHD integrated graphics (CPU-only Ollama), `C:` 11.4 GB free vs `D:` 65 GB free. Recommended dev models: `nomic-embed-text` (768d) + `qwen2.5:3b` (Q4_K_M).
