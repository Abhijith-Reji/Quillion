-- =============================================================================
-- Quillion v2.1 — Consolidated Initial Schema (14 Tables) + RLS
-- PostgreSQL 16 + pgvector 0.8+
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector;

-- -----------------------------------------------------------------------------
-- 1. tenants
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tenants (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       VARCHAR(150) NOT NULL,
  type       VARCHAR(20)  NOT NULL DEFAULT 'individual' CHECK (type IN ('individual', 'organization')),
  created_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 2. users
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID         NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email               VARCHAR(255) NOT NULL,
  password_hash       TEXT         NOT NULL,
  display_name        VARCHAR(120) NOT NULL,
  role                VARCHAR(20)  NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  status              VARCHAR(20)  NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  storage_quota_bytes BIGINT       NOT NULL DEFAULT 5368709120 CHECK (storage_quota_bytes >= 0),
  storage_used_bytes  BIGINT       NOT NULL DEFAULT 0 CHECK (storage_used_bytes >= 0),
  created_at          TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email_lower ON users (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_users_tenant ON users (tenant_id);

-- -----------------------------------------------------------------------------
-- 3. auth_sessions
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS auth_sessions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenant_id      UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_agent     TEXT,
  ip_address     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at     TIMESTAMPTZ NOT NULL,
  revoked_at     TIMESTAMPTZ,
  revoked_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_tenant ON auth_sessions (tenant_id);

-- -----------------------------------------------------------------------------
-- 4. refresh_tokens
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS refresh_tokens (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id  UUID        NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
  tenant_id   UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  token_hash  CHAR(64)    NOT NULL UNIQUE,
  issued_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  replaced_by UUID        REFERENCES refresh_tokens(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_session ON refresh_tokens (session_id);

-- -----------------------------------------------------------------------------
-- 5. categories
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS categories (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  UUID         NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id    UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       VARCHAR(100) NOT NULL,
  is_default BOOLEAN      NOT NULL DEFAULT false,
  is_active  BOOLEAN      NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_categories_user_name_lower
  ON categories (tenant_id, user_id, LOWER(name));
CREATE UNIQUE INDEX IF NOT EXISTS uq_categories_one_default_per_user
  ON categories (tenant_id, user_id) WHERE is_default = true;

-- -----------------------------------------------------------------------------
-- 6. documents (active_version_id FK added after document_versions)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS documents (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID         NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id           UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category_id       UUID         NOT NULL REFERENCES categories(id),
  title             VARCHAR(255) NOT NULL,
  active_version_id UUID,
  is_active         BOOLEAN      NOT NULL DEFAULT true,
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_documents_owner ON documents (tenant_id, user_id, is_active);
CREATE INDEX IF NOT EXISTS idx_documents_category ON documents (category_id);

-- -----------------------------------------------------------------------------
-- 7. document_versions
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS document_versions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID         NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id           UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  document_id       UUID         NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version_number    INTEGER      NOT NULL CHECK (version_number >= 1),
  file_path         TEXT         NOT NULL,
  original_filename VARCHAR(255) NOT NULL,
  mime_type         VARCHAR(150) NOT NULL,
  size_bytes        BIGINT       NOT NULL CHECK (size_bytes >= 0),
  sha256_hash       CHAR(64)     NOT NULL,
  status            VARCHAR(20)  NOT NULL DEFAULT 'processing'
                    CHECK (status IN ('processing', 'active', 'failed', 'inactive')),
  chunk_count       INTEGER      NOT NULL DEFAULT 0 CHECK (chunk_count >= 0),
  error_message     TEXT,
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
  UNIQUE (document_id, version_number)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_doc_one_active_version
  ON document_versions (document_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_doc_versions_doc ON document_versions (document_id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_documents_active_version'
  ) THEN
    ALTER TABLE documents
      ADD CONSTRAINT fk_documents_active_version
      FOREIGN KEY (active_version_id) REFERENCES document_versions(id)
      ON DELETE SET NULL;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 8. ingestion_jobs
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ingestion_jobs (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  version_id   UUID        NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  status       VARCHAR(20) NOT NULL DEFAULT 'queued'
               CHECK (status IN ('queued', 'processing', 'completed', 'failed')),
  attempts     INTEGER     NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER     NOT NULL DEFAULT 3 CHECK (max_attempts >= 1),
  next_run_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_at    TIMESTAMPTZ,
  last_error   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_claim
  ON ingestion_jobs (status, next_run_at) WHERE status IN ('queued', 'processing');

-- -----------------------------------------------------------------------------
-- 9. document_chunks (pgvector 0.8+ partial HNSW + partial GIN)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS document_chunks (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id         UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  document_id     UUID        NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version_id      UUID        NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  category_id     UUID        NOT NULL REFERENCES categories(id),
  chunk_index     INTEGER     NOT NULL CHECK (chunk_index >= 0),
  content         TEXT        NOT NULL,
  search_tsv      TSVECTOR    GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
  metadata_json   JSONB       NOT NULL DEFAULT '{}'::jsonb,
  embedding_model TEXT        NOT NULL,
  is_active       BOOLEAN     NOT NULL DEFAULT false,
  embedding       VECTOR(768) NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (version_id, chunk_index)
);
CREATE INDEX IF NOT EXISTS idx_chunks_active_owner
  ON document_chunks (tenant_id, user_id, category_id, document_id) WHERE is_active = true;
CREATE INDEX IF NOT EXISTS idx_chunks_active_hnsw
  ON document_chunks USING hnsw (embedding vector_cosine_ops) WHERE is_active = true;
CREATE INDEX IF NOT EXISTS idx_chunks_active_tsv
  ON document_chunks USING gin (search_tsv) WHERE is_active = true;

-- -----------------------------------------------------------------------------
-- 10. file_cleanup_outbox
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS file_cleanup_outbox (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  file_path   TEXT        NOT NULL,
  attempts    INTEGER     NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_run_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_error  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cleanup_outbox_pending ON file_cleanup_outbox (next_run_at);

-- -----------------------------------------------------------------------------
-- 11. conversations
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS conversations (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  UUID         NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id    UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      VARCHAR(200) NOT NULL DEFAULT 'New chat',
  scope_json JSONB        NOT NULL DEFAULT '{}'::jsonb,
  is_pinned  BOOLEAN      NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_conversations_owner
  ON conversations (tenant_id, user_id, is_pinned DESC, updated_at DESC);

-- -----------------------------------------------------------------------------
-- 12. messages
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS messages (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id         UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id UUID        NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role            VARCHAR(20) NOT NULL CHECK (role IN ('user', 'assistant')),
  content         TEXT        NOT NULL,
  citations_json  JSONB       NOT NULL DEFAULT '[]'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages (conversation_id, created_at ASC);

-- -----------------------------------------------------------------------------
-- 13. instance_ai_config (Admin-only singleton; includes max_users limit)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS instance_ai_config (
  id                 SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  endpoint_url       TEXT         NOT NULL DEFAULT 'http://ollama:11434',
  allowed_hosts_json JSONB        NOT NULL DEFAULT '["ollama:11434","host.docker.internal:11434","localhost:11434","127.0.0.1:11434"]'::jsonb,
  api_key_encrypted  TEXT,
  default_llm_model  VARCHAR(120) NOT NULL DEFAULT 'qwen2.5:3b',
  embedding_model    VARCHAR(120) NOT NULL DEFAULT 'nomic-embed-text',
  embedding_dim      INTEGER      NOT NULL DEFAULT 768 CHECK (embedding_dim > 0),
  default_num_ctx    INTEGER      NOT NULL DEFAULT 8192 CHECK (default_num_ctx BETWEEN 512 AND 131072),
  max_users          INTEGER      NOT NULL DEFAULT 10 CHECK (max_users >= 1),
  updated_at         TIMESTAMPTZ  NOT NULL DEFAULT now()
);

INSERT INTO instance_ai_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 14. workspace_ai_settings (per-user generation preferences)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS workspace_ai_settings (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            UUID         NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id              UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  llm_model            VARCHAR(120) NOT NULL DEFAULT 'qwen2.5:3b',
  temperature          REAL         NOT NULL DEFAULT 0.2 CHECK (temperature BETWEEN 0 AND 2),
  top_p                REAL         NOT NULL DEFAULT 0.9 CHECK (top_p BETWEEN 0 AND 1),
  max_context_tokens   INTEGER      NOT NULL DEFAULT 8192 CHECK (max_context_tokens BETWEEN 512 AND 131072),
  top_k                INTEGER      NOT NULL DEFAULT 6 CHECK (top_k BETWEEN 1 AND 30),
  similarity_threshold REAL         NOT NULL DEFAULT 0.30 CHECK (similarity_threshold BETWEEN 0 AND 1),
  chunk_size           INTEGER      NOT NULL DEFAULT 500 CHECK (chunk_size BETWEEN 150 AND 1500),
  chunk_overlap        INTEGER      NOT NULL DEFAULT 70 CHECK (chunk_overlap BETWEEN 0 AND 400),
  system_prompt        TEXT         NOT NULL DEFAULT 'You are Quillion, a grounded private LAN knowledge assistant. Answer ONLY using the provided context passages. Cite passages concisely with document title and page/section. If the context does not contain the answer, say so plainly.',
  updated_at           TIMESTAMPTZ  NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id)
);

-- =============================================================================
-- Row-Level Security (RLS)
-- Every request runs inside a transaction with:
--   SET LOCAL app.tenant_id = '<jwt_tid>';
--   SET LOCAL app.user_id   = '<jwt_sub>';
-- Pre-auth lookups, admin cross-user views, and background workers explicitly
-- run inside withSystemTx() which sets:
--   SET LOCAL app.mode = 'system';
-- =============================================================================

CREATE OR REPLACE FUNCTION app_is_system() RETURNS BOOLEAN AS $$
  SELECT current_setting('app.mode', true) = 'system';
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION app_tenant_id() RETURNS UUID AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION app_user_id() RETURNS UUID AS $$
  SELECT NULLIF(current_setting('app.user_id', true), '')::uuid;
$$ LANGUAGE sql STABLE;

-- Enable & force RLS on all tenant-scoped tables
ALTER TABLE tenants               ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants               FORCE ROW LEVEL SECURITY;
ALTER TABLE users                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE users                 FORCE ROW LEVEL SECURITY;
ALTER TABLE auth_sessions         ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_sessions         FORCE ROW LEVEL SECURITY;
ALTER TABLE refresh_tokens        ENABLE ROW LEVEL SECURITY;
ALTER TABLE refresh_tokens        FORCE ROW LEVEL SECURITY;
ALTER TABLE categories            ENABLE ROW LEVEL SECURITY;
ALTER TABLE categories            FORCE ROW LEVEL SECURITY;
ALTER TABLE documents             ENABLE ROW LEVEL SECURITY;
ALTER TABLE documents             FORCE ROW LEVEL SECURITY;
ALTER TABLE document_versions     ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_versions     FORCE ROW LEVEL SECURITY;
ALTER TABLE ingestion_jobs        ENABLE ROW LEVEL SECURITY;
ALTER TABLE ingestion_jobs        FORCE ROW LEVEL SECURITY;
ALTER TABLE document_chunks       ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_chunks       FORCE ROW LEVEL SECURITY;
ALTER TABLE conversations         ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversations         FORCE ROW LEVEL SECURITY;
ALTER TABLE messages              ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages              FORCE ROW LEVEL SECURITY;
ALTER TABLE workspace_ai_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_ai_settings FORCE ROW LEVEL SECURITY;

-- Policies
DROP POLICY IF EXISTS rls_tenants ON tenants;
CREATE POLICY rls_tenants ON tenants
  USING (app_is_system() OR id = app_tenant_id())
  WITH CHECK (app_is_system() OR id = app_tenant_id());

DROP POLICY IF EXISTS rls_users ON users;
CREATE POLICY rls_users ON users
  USING (app_is_system() OR (tenant_id = app_tenant_id() AND id = app_user_id()))
  WITH CHECK (app_is_system() OR (tenant_id = app_tenant_id() AND id = app_user_id()));

DROP POLICY IF EXISTS rls_auth_sessions ON auth_sessions;
CREATE POLICY rls_auth_sessions ON auth_sessions
  USING (app_is_system() OR (tenant_id = app_tenant_id() AND user_id = app_user_id()))
  WITH CHECK (app_is_system() OR (tenant_id = app_tenant_id() AND user_id = app_user_id()));

DROP POLICY IF EXISTS rls_refresh_tokens ON refresh_tokens;
CREATE POLICY rls_refresh_tokens ON refresh_tokens
  USING (app_is_system() OR tenant_id = app_tenant_id())
  WITH CHECK (app_is_system() OR tenant_id = app_tenant_id());

DROP POLICY IF EXISTS rls_categories ON categories;
CREATE POLICY rls_categories ON categories
  USING (app_is_system() OR (tenant_id = app_tenant_id() AND user_id = app_user_id()))
  WITH CHECK (app_is_system() OR (tenant_id = app_tenant_id() AND user_id = app_user_id()));

DROP POLICY IF EXISTS rls_documents ON documents;
CREATE POLICY rls_documents ON documents
  USING (app_is_system() OR (tenant_id = app_tenant_id() AND user_id = app_user_id()))
  WITH CHECK (app_is_system() OR (tenant_id = app_tenant_id() AND user_id = app_user_id()));

DROP POLICY IF EXISTS rls_document_versions ON document_versions;
CREATE POLICY rls_document_versions ON document_versions
  USING (app_is_system() OR (tenant_id = app_tenant_id() AND user_id = app_user_id()))
  WITH CHECK (app_is_system() OR (tenant_id = app_tenant_id() AND user_id = app_user_id()));

DROP POLICY IF EXISTS rls_ingestion_jobs ON ingestion_jobs;
CREATE POLICY rls_ingestion_jobs ON ingestion_jobs
  USING (app_is_system() OR tenant_id = app_tenant_id())
  WITH CHECK (app_is_system() OR tenant_id = app_tenant_id());

DROP POLICY IF EXISTS rls_document_chunks ON document_chunks;
CREATE POLICY rls_document_chunks ON document_chunks
  USING (app_is_system() OR (tenant_id = app_tenant_id() AND user_id = app_user_id()))
  WITH CHECK (app_is_system() OR (tenant_id = app_tenant_id() AND user_id = app_user_id()));

DROP POLICY IF EXISTS rls_conversations ON conversations;
CREATE POLICY rls_conversations ON conversations
  USING (app_is_system() OR (tenant_id = app_tenant_id() AND user_id = app_user_id()))
  WITH CHECK (app_is_system() OR (tenant_id = app_tenant_id() AND user_id = app_user_id()));

DROP POLICY IF EXISTS rls_messages ON messages;
CREATE POLICY rls_messages ON messages
  USING (app_is_system() OR (tenant_id = app_tenant_id() AND user_id = app_user_id()))
  WITH CHECK (app_is_system() OR (tenant_id = app_tenant_id() AND user_id = app_user_id()));

DROP POLICY IF EXISTS rls_workspace_ai_settings ON workspace_ai_settings;
CREATE POLICY rls_workspace_ai_settings ON workspace_ai_settings
  USING (app_is_system() OR (tenant_id = app_tenant_id() AND user_id = app_user_id()))
  WITH CHECK (app_is_system() OR (tenant_id = app_tenant_id() AND user_id = app_user_id()));
