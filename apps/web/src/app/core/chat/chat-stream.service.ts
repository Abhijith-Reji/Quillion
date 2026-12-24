import { Injectable, inject } from '@angular/core';
import { AuthService } from '../auth/auth.service';
import { CitationSource } from '../models';

export interface AskPayload {
  conversation_id?: string;
  question: string;
  category_ids?: string[];
  document_ids?: string[];
  replace_last_turn?: boolean;
}

export interface StreamHandlers {
  onMeta?: (conversationId: string) => void;
  onRetrieval?: (info: { retrieval_ms: number; source_count: number; rewritten_query?: string }) => void;
  onToken: (text: string) => void;
  onSources: (sources: CitationSource[]) => void;
  onDone: (info: { conversation_id: string; message_id: string; no_evidence: boolean }) => void;
  onError: (message: string) => void;
}

@Injectable({ providedIn: 'root' })
export class ChatStreamService {
  private readonly auth = inject(AuthService);

  async streamAsk(payload: AskPayload, handlers: StreamHandlers, signal: AbortSignal): Promise<void> {
    const doFetch = async (token: string | null) =>
      fetch('/api/chat/ask', {
        method: 'POST',
        credentials: 'include',
        signal,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(payload),
      });

    let res = await doFetch(this.auth.accessToken());

    // Single coordinated refresh retry if 401 before streaming starts
    if (res.status === 401) {
      const freshToken = await this.auth.refreshSession();
      if (!freshToken) {
        handlers.onError('Session expired. Please sign in again.');
        this.auth.logout();
        return;
      }
      res = await doFetch(freshToken);
    }

    if (!res.ok || !res.body) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      handlers.onError(errBody.error || `Request failed (${res.status}).`);
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const frames = buffer.split('\n\n');
      buffer = frames.pop() || '';

      for (const frame of frames) {
        const lines = frame.split('\n');
        let eventName = 'message';
        let dataRaw = '';
        for (const line of lines) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          else if (line.startsWith('data:')) dataRaw += line.slice(5).trim();
        }
        if (!dataRaw) continue;
        try {
          const parsed = JSON.parse(dataRaw);
          if (eventName === 'meta' && parsed.conversation_id) {
            handlers.onMeta?.(parsed.conversation_id);
          } else if (eventName === 'retrieval') {
            handlers.onRetrieval?.(parsed);
          } else if (eventName === 'token' && typeof parsed.text === 'string') {
            handlers.onToken(parsed.text);
          } else if (eventName === 'sources' && Array.isArray(parsed.sources)) {
            handlers.onSources(parsed.sources);
          } else if (eventName === 'done') {
            handlers.onDone(parsed);
          } else if (eventName === 'error') {
            handlers.onError(parsed.error || 'Streaming error occurred.');
          }
        } catch {
          // Ignore malformed event payload
        }
      }
    }
  }
}
