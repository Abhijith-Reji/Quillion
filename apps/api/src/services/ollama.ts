import { withSystemTx } from '../db/pool.js';
import { getEnv } from '../config/env.js';
import { decryptSecret } from '../lib/crypto.js';
import { validateAiEndpointUrl } from '../lib/ssrf.js';
import { ApiError } from '../lib/errors.js';

export interface InstanceAiConfigRow {
  id: number;
  endpoint_url: string;
  allowed_hosts_json: string[];
  api_key_encrypted: string | null;
  default_llm_model: string;
  embedding_model: string;
  embedding_dim: number;
  default_num_ctx: number;
  max_users: number;
  auto_logout_enabled: boolean;
  default_auto_logout_minutes: number;
  updated_at: string;
}

export async function loadInstanceAiConfig(): Promise<InstanceAiConfigRow> {
  return withSystemTx(async (client) => {
    const res = await client.query<InstanceAiConfigRow>('SELECT * FROM instance_ai_config WHERE id = 1');
    if (res.rowCount === 0) {
      throw new ApiError(500, 'Instance AI configuration missing');
    }
    return res.rows[0]!;
  });
}

function buildHeaders(config: InstanceAiConfigRow): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (config.api_key_encrypted) {
    try {
      const apiKey = decryptSecret(config.api_key_encrypted);
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
    } catch {
      // Ignore decrypt errors here; surface clearly if endpoint rejects 401
    }
  }
  return headers;
}

function safeBaseUrl(config: InstanceAiConfigRow): string {
  const envAllowed = getEnv()
    .OLLAMA_ALLOWED_HOSTS.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const allowed = Array.from(new Set([...(config.allowed_hosts_json || []), ...envAllowed]));
  return validateAiEndpointUrl(config.endpoint_url, allowed).toString().replace(/\/+$/, '');
}

export async function testOllamaConnection(
  rawUrl?: string,
  overrideAllowedHosts?: string[],
): Promise<{ ok: boolean; latency_ms: number; models: string[]; endpoint_url: string }> {
  const config = await loadInstanceAiConfig();
  const envAllowed = getEnv()
    .OLLAMA_ALLOWED_HOSTS.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const allowed = Array.from(
    new Set([...(overrideAllowedHosts || config.allowed_hosts_json || []), ...envAllowed]),
  );
  const baseUrl = validateAiEndpointUrl(rawUrl || config.endpoint_url, allowed)
    .toString()
    .replace(/\/+$/, '');

  const start = performance.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${baseUrl}/api/tags`, {
      method: 'GET',
      headers: buildHeaders(config),
      redirect: 'error',
      signal: controller.signal,
    });
    const latencyMs = Math.round(performance.now() - start);
    if (!res.ok) {
      throw new ApiError(502, `Ollama returned HTTP ${res.status}`);
    }
    const json = (await res.json()) as { models?: Array<{ name: string }> };
    const models = (json.models || []).map((m) => m.name);
    return { ok: true, latency_ms: latencyMs, models, endpoint_url: baseUrl };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(502, `Cannot reach Ollama at ${baseUrl}`);
  } finally {
    clearTimeout(timeout);
  }
}

export async function generateEmbeddings(texts: string[], modelOverride?: string): Promise<{
  vectors: number[][];
  model: string;
}> {
  if (texts.length === 0) return { vectors: [], model: getEnv().EMBEDDING_MODEL };
  const config = await loadInstanceAiConfig();
  const baseUrl = safeBaseUrl(config);
  const model = modelOverride || config.embedding_model;
  const keepAlive = getEnv().OLLAMA_KEEP_ALIVE;

  const res = await fetch(`${baseUrl}/api/embed`, {
    method: 'POST',
    headers: buildHeaders(config),
    redirect: 'error',
    body: JSON.stringify({
      model,
      input: texts,
      keep_alive: keepAlive,
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new ApiError(
      502,
      `Embedding request failed (${res.status}). Ensure "${model}" is pulled in Ollama. ${body.slice(0, 140)}`.trim(),
    );
  }

  const data = (await res.json()) as { embeddings?: number[][] };
  if (!data.embeddings || data.embeddings.length !== texts.length) {
    throw new ApiError(502, 'Ollama returned unexpected embedding payload');
  }
  for (const vec of data.embeddings) {
    if (vec.length !== config.embedding_dim) {
      throw new ApiError(
        500,
        `Embedding dimension mismatch: expected ${config.embedding_dim}, got ${vec.length} for model "${model}"`,
      );
    }
  }
  return { vectors: data.embeddings, model };
}

export interface OllamaChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

const TRIVIAL_MESSAGE_RE = /^(hi|hey|hello|yo|thanks|thank you|ok|okay|bye|goodbye|sup|good morning|good evening)[!.\s?]*$/i;

export async function rewriteFollowUpQuery(
  history: Array<{ role: 'user' | 'assistant'; content: string }>,
  question: string,
  model?: string,
  numCtx?: number,
  signal?: AbortSignal,
): Promise<string> {
  if (history.length === 0 || TRIVIAL_MESSAGE_RE.test(question.trim())) return question;
  const recent = history.slice(-4);
  const transcript = recent
    .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content.slice(0, 500)}`)
    .join('\n');

  try {
    const config = await loadInstanceAiConfig();
    const baseUrl = safeBaseUrl(config);
    // MUST match streamOllamaChat's num_ctx — changing num_ctx forces Ollama to reload the entire model (+15-16s on CPU!)
    const resolvedCtx = numCtx || config.default_num_ctx;
    const controller = new AbortController();
    const onCallerAbort = () => controller.abort();
    signal?.addEventListener('abort', onCallerAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: buildHeaders(config),
        redirect: 'error',
        signal: controller.signal,
        body: JSON.stringify({
          model: model || config.default_llm_model,
          stream: false,
          keep_alive: getEnv().OLLAMA_KEEP_ALIVE,
          options: {
            temperature: 0,
            num_ctx: resolvedCtx,
            num_predict: 64,
          },
          messages: [
            {
              role: 'system',
              content:
                'Rewrite the user follow-up question into a single standalone search query using the conversation history. Resolve pronouns and ellipses. Return ONLY the rewritten query with no quotes or explanation.',
            },
            {
              role: 'user',
              content: `Conversation:\n${transcript}\n\nFollow-up question: ${question}`,
            },
          ],
        }),
      });
      if (!res.ok) return question;
      const data = (await res.json()) as { message?: { content?: string } };
      const rewritten = data.message?.content?.trim();
      return rewritten && rewritten.length >= 3 && rewritten.length <= 400 ? rewritten : question;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onCallerAbort);
    }
  } catch {
    return question;
  }
}

export async function* streamOllamaChat(params: {
  messages: OllamaChatMessage[];
  model?: string;
  temperature?: number;
  topP?: number;
  numCtx?: number;
  signal?: AbortSignal;
}): AsyncGenerator<string> {
  const config = await loadInstanceAiConfig();
  const baseUrl = safeBaseUrl(config);
  const model = params.model || config.default_llm_model;
  const numCtx = params.numCtx || config.default_num_ctx;

  const res = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: buildHeaders(config),
    redirect: 'error',
    signal: params.signal,
    body: JSON.stringify({
      model,
      stream: true,
      keep_alive: getEnv().OLLAMA_KEEP_ALIVE,
      messages: params.messages,
      options: {
        temperature: params.temperature ?? 0.2,
        top_p: params.topP ?? 0.9,
        num_ctx: numCtx,
      },
    }),
  });

  if (!res.ok || !res.body) {
    const body = await res.text().catch(() => '');
    throw new ApiError(
      502,
      `Ollama chat request failed (${res.status}). Ensure "${model}" is pulled in Ollama. ${body.slice(0, 140)}`.trim(),
    );
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newlineIdx = buffer.indexOf('\n');
    while (newlineIdx !== -1) {
      const line = buffer.slice(0, newlineIdx).trim();
      buffer = buffer.slice(newlineIdx + 1);
      if (line) {
        try {
          const parsed = JSON.parse(line) as { message?: { content?: string }; done?: boolean };
          if (parsed.message?.content) {
            yield parsed.message.content;
          }
        } catch {
          // Ignore partial/malformed NDJSON lines
        }
      }
      newlineIdx = buffer.indexOf('\n');
    }
  }
}
