# Quillion — API Reference

All endpoints live under `/api/*` behind Caddy HTTPS.  
Errors return a consistent caller-safe JSON contract:
```json
{ "error": "caller-safe message", "code": "OPTIONAL_ERROR_CODE" }
```
Unhandled internal errors (`500`) always return `{ "error": "internal server error" }`.

---

## Auth Levels
- **Public** — no token required
- **JWT** — `Authorization: Bearer <access_token>`
- **Active Session** — JWT + verifies `auth_sessions.revoked_at IS NULL`
- **Admin** — Active Session + `role === 'admin'` (`403` otherwise)

---

## Health & Authentication
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/health` | Public | Returns `{ ok, ollama_online }` |
| `GET` | `/api/auth/registration-status` | Public | Returns `{ registration_open, max_users, current_users }` |
| `POST` | `/api/auth/register` | Public | Creates isolated user (`role = 'user'`), enforces `max_users` atomically |
| `POST` | `/api/auth/login` | Public | Verifies Argon2id credentials, sets `quillion_rt` cookie, returns JWT |
| `POST` | `/api/auth/refresh` | Cookie | Rotates `quillion_rt` (`FOR UPDATE`), detects replay/reuse |
| `POST` | `/api/auth/logout` | Cookie | Revokes session and clears `quillion_rt` |
| `GET` | `/api/me` | JWT | Profile, quota meter, document count, active sessions, `auto_logout` policy |
| `PATCH` | `/api/me` | Active Session | Update `display_name` and/or `auto_logout_minutes` (`5–240` or `null` for default) |
| `POST` | `/api/me/password` | Active Session | Change password (revokes other sessions) |
| `DELETE` | `/api/me/sessions/:sessionId` | Active Session | Revoke a specific session |

## Categories
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/categories` | JWT | List user categories with document counts |
| `POST` | `/api/categories` | JWT | Create category (unique case-insensitive, max 100 chars) |
| `PATCH` | `/api/categories/:id` | JWT | Rename / deactivate / reactivate (`General` protected) |
| `DELETE` | `/api/categories/:id` | JWT | Delete empty non-default category |

## Documents & Versioning
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/documents` | JWT | List/filter/sort (`category_id`, `status`, `search`, `sort`, `page`, `limit`) |
| `GET` | `/api/documents/:id` | JWT | Document metadata + version history |
| `POST` | `/api/documents/upload` | JWT | Multipart upload (50 MB cap, 5 GB quota lock, optional `document_id` for v2+) |
| `POST` | `/api/documents/:id/retry` | JWT | Re-queue latest failed version |
| `PATCH` | `/api/documents/:id` | JWT | Update title, `is_active`, or move `category_id` (syncs chunk category) |
| `DELETE` | `/api/documents/:id` | Active Session | Transactional hard purge + `file_cleanup_outbox` enqueue |
| `GET` | `/api/documents/:id/versions/:versionId/file` | JWT | Authenticated inline stream with HTTP `Range` (`?download=1` for attachment) |
| `GET` | `/api/documents/:id/versions/:versionId/preview` | JWT | Structured safe preview (`pdf`, `markdown`, `text` incl. DOCX text) |
| `GET` | `/api/documents/:id/versions/:versionId/chunks` | JWT | Indexed chunks + page/heading metadata |

## Conversations & Export
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/conversations` | JWT | List/search conversations (`?search=`) ordered by pinned + updated |
| `GET` | `/api/conversations/export` | JWT | Download personal chat history (`?format=json\|md`) |
| `GET` | `/api/conversations/:id` | JWT | Conversation metadata + ordered messages & citations |
| `PATCH` | `/api/conversations/:id` | JWT | Rename (`title`) or pin/unpin (`is_pinned`) |
| `DELETE` | `/api/conversations/:id` | JWT | Delete conversation and cascaded messages |

## RAG Chat (SSE over `POST`)
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `POST` | `/api/chat/ask` | JWT | Streams Server-Sent Events (`{ conversation_id?, question, category_ids?, document_ids? }`) |

**SSE Events emitted in order:**
- `meta` — `{ conversation_id }`
- `retrieval` — `{ retrieval_ms, cache_hit, rewritten_query?, source_count }`
- `token` — `{ text }` (streamed incrementally; single fixed message if no evidence)
- `sources` — `{ sources: CitationSource[] }`
- `done` — `{ conversation_id, message_id, no_evidence }`
- `error` — `{ error }`

## Workspace & Admin Settings
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/settings` | JWT | User generation settings + read-only instance summary |
| `PUT` | `/api/settings` | JWT | Update user generation settings (`llm_model`, `temperature`, `top_p`, `max_context_tokens`, `top_k`, `similarity_threshold`, `system_prompt`) |
| `GET` | `/api/admin/config` | Admin | Instance AI config (`has_api_key`, never raw key, `auto_logout_enabled`, `default_auto_logout_minutes`, `auto_logout_limits`) + user/doc/embedding-drift stats |
| `PUT` | `/api/admin/config` | Admin | Update allowlisted `endpoint_url`, models, `default_num_ctx`, `max_users`, `auto_logout_enabled`, `default_auto_logout_minutes`, write-only `api_key` |
| `POST` | `/api/admin/test-connection` | Admin | Latency check & installed model list against allowlisted Ollama URL |
| `POST` | `/api/admin/reindex` | Admin | Re-queue all active documents into `ingestion_jobs` (deduplicates pending jobs) |
| `GET` | `/api/admin/users/storage` | Admin | Per-user storage breakdown + instance totals |
| `PATCH` | `/api/admin/users/:id` | Admin | Update user `status` (`active` / `suspended`, revokes sessions on suspend) and/or `storage_quota_bytes` |
| `POST` | `/api/admin/users/:id/reset-password` | Admin | Reset another user's password (revokes all active sessions for that user) |
