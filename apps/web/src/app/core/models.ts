export interface AutoLogoutPolicy {
  enabled: boolean;
  timeout_minutes: number;
  user_timeout_minutes: number | null;
  default_minutes: number;
  min_minutes: number;
  max_minutes: number;
}

export interface AutoLogoutLimits {
  min_minutes: number;
  max_minutes: number;
  default_minutes: number;
}

export interface UserProfile {
  id: string;
  tenant_id: string;
  email: string;
  display_name: string;
  role: 'user' | 'admin';
  status: string;
  storage_quota_bytes: number;
  storage_used_bytes: number;
  document_count?: number;
  current_session_id?: string;
  created_at?: string;
  sessions?: AuthSessionRow[];
  auto_logout?: AutoLogoutPolicy;
}

export interface AuthSessionRow {
  id: string;
  user_agent: string | null;
  ip_address: string | null;
  created_at: string;
  last_used_at: string;
  expires_at: string;
}

export interface CategoryRow {
  id: string;
  name: string;
  is_default: boolean;
  is_active: boolean;
  document_count: number;
  created_at: string;
  updated_at: string;
}

export interface DocumentRow {
  id: string;
  title: string;
  category_id: string;
  category_name: string;
  active_version_id: string | null;
  is_active: boolean;
  active_version_number: number | null;
  active_chunk_count: number | null;
  latest_version_id: string | null;
  latest_version_number: number | null;
  original_filename: string | null;
  mime_type: string | null;
  size_bytes: number;
  latest_status: 'processing' | 'active' | 'failed' | 'inactive' | null;
  latest_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface DocumentVersionRow {
  id: string;
  version_number: number;
  original_filename: string;
  mime_type: string;
  size_bytes: number;
  sha256_hash: string;
  status: 'processing' | 'active' | 'failed' | 'inactive';
  chunk_count: number;
  error_message: string | null;
  created_at: string;
}

export interface DocumentDetailResponse {
  document: {
    id: string;
    title: string;
    category_id: string;
    category_name: string;
    active_version_id: string | null;
    is_active: boolean;
    created_at: string;
    updated_at: string;
  };
  versions: DocumentVersionRow[];
}

export interface DocumentPreviewResponse {
  kind: 'pdf' | 'markdown' | 'text';
  original_filename: string;
  size_bytes: number;
  content?: string;
  truncated?: boolean;
}

export interface DocumentChunkRow {
  id: string;
  chunk_index: number;
  content: string;
  metadata_json: { page?: number; heading?: string; format?: string };
  is_active: boolean;
}

export interface CitationSource {
  document_id: string;
  title: string;
  version_id: string;
  chunk_id: string;
  snippet: string;
  page?: number;
  heading?: string;
  similarity: number;
  rrf_score: number;
}

export interface ConversationRow {
  id: string;
  title: string;
  scope_json: { category_ids?: string[]; document_ids?: string[] };
  is_pinned: boolean;
  message_count?: number;
  created_at: string;
  updated_at: string;
}

export interface ChatMessageRow {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations_json: CitationSource[];
  created_at?: string;
  streaming?: boolean;
  retrieval_ms?: number;
}

export interface WorkspaceAiSettings {
  llm_model: string;
  temperature: number;
  top_p: number;
  max_context_tokens: number;
  top_k: number;
  similarity_threshold: number;
  chunk_size: number;
  chunk_overlap: number;
  system_prompt: string;
  updated_at?: string;
}

export interface InstanceAiSummary {
  default_llm_model: string;
  embedding_model: string;
  embedding_dim: number;
  default_num_ctx: number;
}

export interface AdminAiConfig {
  endpoint_url: string;
  allowed_hosts: string[];
  has_api_key: boolean;
  default_llm_model: string;
  embedding_model: string;
  embedding_dim: number;
  default_num_ctx: number;
  max_users: number;
  auto_logout_enabled: boolean;
  default_auto_logout_minutes: number;
  auto_logout_limits?: AutoLogoutLimits;
  updated_at: string;
}

export interface AdminUserStorageRow {
  id: string;
  display_name: string;
  email: string;
  role: string;
  status: string;
  document_count: number;
  storage_used_bytes: number;
  storage_quota_bytes: number;
  usage_percent: number;
  created_at: string;
}
