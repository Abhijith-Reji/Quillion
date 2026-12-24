<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./apps/web/public/assets/brand/quillion-logo-dark-bg.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./apps/web/public/assets/brand/quillion-logo-light-bg.svg" />
  <img alt="Quillion" src="./apps/web/public/assets/brand/quillion-logo-light-bg.svg" width="220" />
</picture>

Self-hosted, privacy-first RAG (Retrieval-Augmented Generation) knowledge assistant deployed on a private LAN over mandatory local HTTPS (`https://quillion.lan`).

**Stack:** Angular 22 (Signals) · Node.js (Fastify, TypeScript) · PostgreSQL 16 (`pgvector` 0.8+) · Ollama · Caddy 2 · Docker Compose

---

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
   - `https://localhost` (or add `127.0.0.1 quillion.lan` to your hosts file and visit `https://quillion.lan`)
   - Trust Caddy's local root CA certificate on LAN client devices once.

---

## Local Development (Without Building Web/API Containers)

1. Run Postgres (and optionally Ollama) in Docker:
   ```bash
   docker compose -f infra/docker-compose.yml up -d postgres ollama
   ```
2. Generate keys, copy `.env.example` → `.env` (set `COOKIE_SECURE=false` only if using plain `http://localhost:4200`).
3. Migrate & seed admin:
   ```bash
   npm run migrate
   ADMIN_EMAIL=admin@quillion.lan ADMIN_PASSWORD=change_me_passphrase npm run seed:admin
   ```
4. Start API & Angular dev server:
   ```bash
   npm run dev:api
   npx --prefix apps/web ng serve --proxy-config proxy.conf.json
   ```

---

## Architecture Overview

```text
apps/
├── api/src/
│   ├── config/           # Env schema & secret file loaders
│   ├── db/               # PostgreSQL pool, RLS tx helpers, migration runner
│   ├── lib/              # EdDSA JWT, AES-256-GCM, magic bytes, SSRF guard, errors
│   ├── modules/          # auth, categories, documents, conversations, chat, settings, admin
│   │   └── <domain>/     # <domain>.routes.ts · .schemas.ts · .service.ts
│   ├── services/         # Ollama client, chunkers, hybrid RAG, durable worker
│   └── scripts/          # seed-admin.ts CLI bootstrap
└── web/src/app/
    ├── core/             # Auth (in-memory JWT + Web Locks), guards, interceptors, shared models
    ├── layout/shell/     # shell.component.{ts,html,scss} (dark mode only)
    └── features/         # auth, chat, history, documents, categories, settings, profile
        └── <feature>/    # *.page.{ts,html,scss} + data/*-api.service.ts
```

> **UI Theme:** Quillion currently uses **dark mode only** (`#141413` / `#1f1f1e` / `#292927` / `#2ea078` Stitch tokens). Light mode is removed for now.

## Documentation
- Technical architecture & security boundaries: [Docs/ARCHITECTURE.md](./Docs/ARCHITECTURE.md)
- API & SSE event reference: [Docs/API.md](./Docs/API.md)
- Setup, local HTTPS trust & operations guide: [Docs/SETUP.md](./Docs/SETUP.md)
- Feature tracker & change log: [Docs/FEATURES.md](./Docs/FEATURES.md)
- Original product & deck files: `Docs/`

## License
Distributed under the [MIT License](./LICENSE).
