<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./apps/web/public/assets/brand/quillion-logo-dark-bg.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./apps/web/public/assets/brand/quillion-logo-light-bg.svg" />
  <img alt="Quillion" src="./apps/web/public/assets/brand/quillion-logo-light-bg.svg" width="220" />
</picture>

[![License: MIT](https://img.shields.io/badge/License-MIT-2ea078.svg)](./LICENSE)
[![CI](https://img.shields.io/badge/CI-GitHub%20Actions-1f1f1e.svg)](./.github/workflows/ci.yml)

Self-hosted, privacy-first RAG (Retrieval-Augmented Generation) knowledge assistant deployed on a private LAN over mandatory local HTTPS (`https://quillion.lan`).

**Stack:** Angular 22 (Signals) · Node.js (Fastify, TypeScript) · PostgreSQL 16 (`pgvector` 0.8+) · Ollama · Tesseract OCR · Caddy 2 · Docker Compose

**Highlights:**
- **Multi-format ingestion:** PDF (text-layer + optional local Tesseract OCR for scanned PDFs), DOCX, PPTX, XLSX, CSV, HTML, TXT, and Markdown
- **Hybrid RAG & background chat:** Iterative HNSW + GIN FTS + RRF in RLS transactions, instant conversational greetings, summary fallback, concurrent background streaming with sidebar status indicators, citations, and non-blocking document versioning
- **Security, Admin & Access:** Single-admin DB guarantee (`uq_users_single_admin`), EdDSA rotating sessions, configurable auto-logout (`5–240 min`), encrypted provider API key, user quota/suspend/password-reset controls, **Client PWA** install from Chrome/Edge, and an **All-in-One Windows Server + Admin NSIS installer** with bundled illustrated User Manual (PDF/DOCX)

---

## Screenshots

### Grounded RAG Chat & Citations
![Quillion RAG Chat](./Docs/screenshots/chat.png)

| Document Preview & Versioning | Security, Auto-Logout & Sessions |
| :---: | :---: |
| ![Inline PDF Preview](./Docs/screenshots/document-preview.png) | ![Security & Auto-Logout](./Docs/screenshots/security-auto-logout.png) |
| **Document Upload Modal** | **Authentication & Workspace Creation** |
| ![Upload Modal](./Docs/screenshots/upload-modal.jpg) | ![Create Account](./Docs/screenshots/auth.png) |

<details>
<summary><b>Admin — User Storage Overview</b></summary>
<br />

![Admin User Storage](./Docs/screenshots/admin-storage.png)

</details>

---

## Windows Server Installer & Client PWA

- **Server/Admin PC:** Run `Quillion-Setup-1.0.0.exe` (built via `npm run dist:desktop`) with **Docker Desktop** running. The wizard prompts for the initial single Admin account (name, email, password), generates `.env` and UID `1000`-readable `secrets/`, starts Docker Compose, seeds the Admin, optionally pulls Ollama models (`~2.5 GB`), and bundles the User Manual locally under `resources/manual/`.
- **LAN client PCs** — Point `quillion.lan` to the server’s LAN IP in the client’s hosts file or router DNS. Trust the server’s verified Caddy root certificate, then open `https://quillion.lan:8443`. In Chrome or Edge, select **Install app** for a standalone window. Direct IP access requires adding the IP to `infra/Caddyfile` and the full HTTPS origin with port to `CORS_ORIGINS`, then applying the configuration.
- **Desktop client only** — Clear **Set up Quillion Server on this PC** in the wizard. See [Windows setup and recovery](./Docs/SETUP.md#11-windows-all-in-one-installer--client-pwa).

## Quick Start (Docker Compose)

1. **Generate secrets & configure environment**
   ```bash
   cp .env.example .env
   npm run gen:keys
   ```
   Edit `.env` to replace the default database passwords and admin seed credentials.

2. **Start the stack**
   ```bash
   npm run compose:up
   ```
   Services: `postgres` (pgvector/pgvector:pg16), `ollama`, `api` (runs migrations + worker), `web-build` (Angular dist), and `caddy` (HTTPS on `quillion.lan` & `localhost`).

3. **Pull Ollama models manually (not auto-downloaded)**
   Recommended CPU-friendly defaults for dev:
   ```bash
   docker exec -it quillion-ollama ollama pull nomic-embed-text
   docker exec -it quillion-ollama ollama pull qwen2.5:3b
   ```

4. **Seed the initial Admin user**
   ```bash
   docker exec -it -e ADMIN_EMAIL=admin@quillion.lan -e ADMIN_PASSWORD=your-strong-passphrase -e ADMIN_DISPLAY_NAME="Workspace Admin" quillion-api node dist/scripts/seed-admin.js
   ```

5. **Open Quillion**
   - `https://localhost:8443` (default Windows port; or add `127.0.0.1 quillion.lan` to your hosts file and visit `https://quillion.lan:8443`)
   - Trust Caddy's local root CA certificate on LAN client devices once.

---

## Local Development (Start & Stop)

1. Run Postgres (and optionally Ollama) in Docker:
   ```bash
   docker compose --env-file .env -f infra/docker-compose.yml up -d postgres ollama
   ```
2. Generate keys, copy `.env.example` → `.env` (set `COOKIE_SECURE=false` only if using plain `http://localhost:4200`).
3. Migrate & seed admin:
   ```bash
   npm run migrate
   ADMIN_EMAIL=admin@quillion.lan ADMIN_PASSWORD=change_me_passphrase npm run seed:admin
   ```
4. Start API & Angular dev server (two terminals):
   ```bash
   npm run dev:api
   npx --prefix apps/web ng serve --proxy-config proxy.conf.json
   ```
5. **Stop in dev:** press `Ctrl+C` in both terminals, then stop the Docker dependencies:
   ```bash
   docker compose --env-file .env -f infra/docker-compose.yml stop postgres ollama
   ```
   *(For full stop/restart/uninstall steps in dev & production, see [Docs/LIFECYCLE.md](./Docs/LIFECYCLE.md).)*

---

## Architecture Overview

```text
apps/
├── api/src/
│   ├── config/           # Env schema, session policy & secret file loaders
│   ├── db/               # PostgreSQL pool, RLS tx helpers, migration runner
│   ├── lib/              # EdDSA JWT, AES-256-GCM, magic bytes, SSRF guard, errors
│   ├── modules/          # auth, categories, documents, conversations, chat, settings, admin
│   │   └── <domain>/     # <domain>.routes.ts · .schemas.ts · .service.ts
│   ├── services/         # Ollama client, chunkers, hybrid RAG, durable worker
│   └── scripts/          # seed-admin.ts CLI bootstrap
└── web/src/
    ├── styles/           # _tokens.scss (single theme token source of truth)
    └── app/
        ├── core/         # Auth (in-memory JWT, idle logout), chat runs, guards, shared models
        ├── shared/ui/    # <app-select>, <app-confirm-dialog>, <app-about-dialog>
        ├── layout/shell/ # shell.component.{ts,html,scss} (dark mode only)
        └── features/     # auth, chat, documents, categories, settings, profile
            └── <feature>/ # *.page.{ts,html,scss} + data/*-api.service.ts
apps/desktop/             # Electron shell, NSIS Server+Admin wizard, bootstrap-server.ps1
Docs/manual/              # User Manual generator + illustrated PDF & DOCX
```

> **UI Theme:** Quillion currently uses **dark mode only** (`#141413` / `#1f1f1e` / `#292927` / `#2ea078` Stitch tokens). Light mode is removed for now.

## Documentation
- Technical architecture & security boundaries: [Docs/ARCHITECTURE.md](./Docs/ARCHITECTURE.md)
- API & SSE event reference: [Docs/API.md](./Docs/API.md)
- Setup, local HTTPS trust & operations guide: [Docs/SETUP.md](./Docs/SETUP.md)
- Stop, restart & uninstall guide (Dev & Prod): [Docs/LIFECYCLE.md](./Docs/LIFECYCLE.md)
- Feature tracker & change log: [Docs/FEATURES.md](./Docs/FEATURES.md)
- User manual (PDF & DOCX): [Docs/manual/Quillion-User-Manual.pdf](./Docs/manual/Quillion-User-Manual.pdf) · [DOCX](./Docs/manual/Quillion-User-Manual.docx)
- Original product & deck files: `Docs/`

## License
Distributed under the [MIT License](./LICENSE).
