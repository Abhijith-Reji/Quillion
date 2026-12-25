# Quillion — Technical Architecture

**Version:** v2.1  
**Domain:** `https://quillion.lan` (dev default: `https://localhost:8443`)

---

## 1. System Topology (Docker Compose)

```text
LAN Browser (Angular 22 Signals SPA — Dark Theme Only)
        │  HTTPS (TLS 1.3 via Caddy) + POST fetch() SSE (/api/*)
        ▼
Caddy 2 Reverse Proxy (8080:80 -> 8443:443 on Windows; 80/443 on Linux)
   • Serves static Angular SPA dist from web_dist volume
   • Proxies /api/* to api:3000 with flush_interval -1 (unbuffered SSE)
        │  Internal Docker bridge network (internal_net)
        ▼
Fastify TypeScript API (:3000) + Durable Background Worker
   ├── EdDSA (Ed25519) JWT auth + rotating HttpOnly quillion_rt cookies
   ├── PostgreSQL Row-Level Security (SET LOCAL app.tenant_id / app.user_id)
   ├── Streaming uploads (magic-byte check, 50 MB cap, atomic 5 GB quota lock)
   ├── Durable worker (ingestion_jobs FOR UPDATE SKIP LOCKED + cleanup outbox)
   ├── Hybrid RAG (pgvector 0.8+ iterative HNSW + GIN FTS + RRF)
   └── In-memory LRU query embedding cache
        │                    │                       │
        ▼                    ▼                       ▼
PostgreSQL 16         Local Volume            Ollama Container
(pgvector 0.8+, RLS)  (/data/uploads/...)     (models bind-mounted on D:)
```

---

## 2. Database Schema & Row-Level Security (14 Tables)
Defined in `db/migrations/001_initial_schema.sql` and `002_auto_logout.sql`:

| Domain | Tables |
|---|---|
| Identity & Auth | `tenants`, `users`, `auth_sessions`, `refresh_tokens` |
| Organization | `categories` (case-insensitive unique per user, protected `General`) |
| Documents & Ingestion | `documents`, `document_versions` (partial unique active version), `ingestion_jobs`, `document_chunks` (`VECTOR(768)` partial HNSW + `search_tsv` partial GIN), `file_cleanup_outbox` |
| Chat | `conversations`, `messages` |
| AI Configuration | `instance_ai_config` (admin singleton, incl. `max_users = 10` & AES-256-GCM encrypted API key), `workspace_ai_settings` |

- **Non-superuser DB role (`quillion_app`):** `FORCE ROW LEVEL SECURITY` applies to all 12 tenant-scoped tables.
- **Request transactions (`withTenantTx`):** execute `set_config('app.mode', 'tenant', true)`, `app.tenant_id`, and `app.user_id`.
- **Internal/pre-auth paths (`withSystemTx`):** explicitly used only for login/register/refresh, admin cross-user storage views, and background worker polling.

---

## 3. Authentication & Multi-Tab Session Safety
- **Access Token (JWT):** 15-minute TTL, signed with **EdDSA (Ed25519)** from a read-only mounted secret key, held strictly in memory in an Angular Signal (never `localStorage` or `sessionStorage`).
- **Refresh Token (Opaque):** 256-bit random token (7-day TTL), stored only as SHA-256 hash in PostgreSQL, delivered via `HttpOnly; Secure; SameSite=Lax; Path=/api/auth` cookie (`quillion_rt`).
- **Reuse Detection:** `POST /api/auth/refresh` locks the token row (`FOR UPDATE`). Replaying an already-consumed token immediately revokes the entire `session_id` family.
- **Multi-Tab Sync:** Single in-tab `refreshPromise`, cross-tab `navigator.locks.request('quillion-auth-refresh', ...)`, `BroadcastChannel('quillion-auth-channel')` for instant logout propagation, and `IdleLogoutService` (cross-tab `localStorage` activity timestamp honoring admin `auto_logout_enabled` & per-user `auto_logout_minutes`).
- **Background Chat Runs:** `ChatRunService` (singleton) holds concurrent per-conversation SSE streams outside route components so switching chats or pages never aborts in-flight generations, surfacing sidebar spinner / ready dot / error dot indicators.
- **Atomic Registration Cap:** `POST /api/auth/register` locks `instance_ai_config` (`FOR UPDATE`) to enforce `max_users` safely against concurrent signups and always assigns `role = 'user'`.

---

## 4. Non-Blocking Ingestion & Hard Purge
- Uploads stream to `/data/uploads/{tenant_id}/{user_id}/{document_id}/{version_id}.ext` with magic-byte validation, 50 MB cap, and `users` row-lock 5 GB quota check.
- Uploading v2 creates a new `document_versions` row (`processing`) and enqueues `ingestion_jobs` while **v1 remains active and searchable**.
- Worker claims jobs via `SELECT ... FOR UPDATE SKIP LOCKED`, recovers stale leases on startup (10-min timeout), extracts text/chunks (`pdfjs-dist`, `mammoth`, heading-aware MD, sentence-aware TXT), embeds via Ollama, and flips active version/chunks atomically in one transaction.
- Hard purge deletes DB rows, decrements `users.storage_used_bytes`, and inserts file paths into `file_cleanup_outbox` for reliable background disk deletion.

---

## 5. Filtered Hybrid RAG Retrieval
Executed inside one tenant-scoped transaction:
```sql
SET LOCAL hnsw.iterative_scan = relaxed_order;
SET LOCAL hnsw.ef_search = 40;
SET LOCAL hnsw.max_scan_tuples = 20000;
```
- Runs `pgvector` cosine Top-K and PostgreSQL `tsvector` GIN Top-K in parallel.
- Fuses rankings via Reciprocal Rank Fusion (`1 / (60 + rank)`).
- Gates "no evidence" on **raw cosine similarity threshold OR exact FTS keyword hit**—if none qualify, returns a fixed grounded reply without calling Ollama.
- Calls Ollama native `/api/chat` with explicit `options.num_ctx` and untrusted `<context>` delimiters.

---

## 6. Security Boundaries
- **Transport:** Mandatory local HTTPS via Caddy 2 (`tls internal`).
- **Secrets:** Ed25519 private key and 32-byte AES-256-GCM master key live outside Git in `secrets/` (mounted as Docker secrets).
- **SSRF Allowlist:** Admin AI endpoint URLs are restricted to server-allowlisted hosts/ports; link-local/metadata ranges, DB ports, and HTTP redirects are blocked.
- **XSS Defense:** Assistant Markdown escapes all raw HTML first (`SafeMarkdownPipe`) before Angular's built-in `[innerHTML]` sanitization.
