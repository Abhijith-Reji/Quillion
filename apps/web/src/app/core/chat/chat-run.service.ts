import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ConversationsService } from '../conversations/conversations.service';
import { CitationSource } from '../models';
import { ChatStreamService } from './chat-stream.service';

export const PENDING_NEW_CHAT_KEY = '__pending_new_chat__';

export type ChatRunPhase = 'searching' | 'streaming';

export interface ActiveChatRun {
  key: string;
  conversationId: string | null;
  question: string;
  userMessageId: string;
  assistantMessageId: string;
  phase: ChatRunPhase;
  content: string;
  citations: CitationSource[];
  error: string | null;
  replaceLastTurn: boolean;
  userCreatedAt: string;
  assistantCreatedAt: string;
  abortController: AbortController;
}

export interface StartChatRunParams {
  existingConversationId?: string;
  question: string;
  categoryIds?: string[];
  documentIds?: string[];
  replaceLastTurn?: boolean;
  isOnNewChatRoute: boolean;
}

@Injectable({ providedIn: 'root' })
export class ChatRunService {
  private readonly chatStream = inject(ChatStreamService);
  private readonly convService = inject(ConversationsService);
  private readonly router = inject(Router);

  readonly activeRuns = signal<Record<string, ActiveChatRun>>({});
  readonly unreadReadyIds = signal<Record<string, boolean>>({});
  readonly unreadErrorIds = signal<Record<string, string>>({});
  readonly lastCompletedVersion = signal<Record<string, number>>({});
  readonly lastErrorByConv = signal<Record<string, string | null>>({});

  getRun(key: string | null | undefined): ActiveChatRun | null {
    if (!key) return null;
    return this.activeRuns()[key] ?? null;
  }

  isRunning(conversationId: string | null | undefined): boolean {
    if (!conversationId) return false;
    return Boolean(this.activeRuns()[conversationId]);
  }

  isReady(conversationId: string): boolean {
    return Boolean(this.unreadReadyIds()[conversationId]) && !this.isRunning(conversationId);
  }

  getUnreadError(conversationId: string): string | null {
    if (this.isRunning(conversationId)) return null;
    return this.unreadErrorIds()[conversationId] ?? null;
  }

  markViewed(conversationId: string | null | undefined): void {
    if (!conversationId) return;
    if (this.unreadReadyIds()[conversationId]) {
      this.unreadReadyIds.update((map) => {
        const next = { ...map };
        delete next[conversationId];
        return next;
      });
    }
    if (this.unreadErrorIds()[conversationId]) {
      this.unreadErrorIds.update((map) => {
        const next = { ...map };
        delete next[conversationId];
        return next;
      });
    }
  }

  stop(key: string | null | undefined): void {
    if (!key) return;
    const run = this.activeRuns()[key];
    if (!run) return;
    run.abortController.abort();
    this.removeRun(key);
    this.bumpCompleted(run.conversationId ?? key);
  }

  abortAll(): void {
    const runs = this.activeRuns();
    for (const run of Object.values(runs)) {
      run.abortController.abort();
    }
    this.activeRuns.set({});
    this.unreadReadyIds.set({});
    this.unreadErrorIds.set({});
    this.lastCompletedVersion.set({});
    this.lastErrorByConv.set({});
  }

  private removeRun(key: string): void {
    this.activeRuns.update((map) => {
      if (!(key in map)) return map;
      const next = { ...map };
      delete next[key];
      return next;
    });
  }

  private updateRun(key: string, patch: Partial<ActiveChatRun>): void {
    this.activeRuns.update((map) => {
      const existing = map[key];
      if (!existing) return map;
      return { ...map, [key]: { ...existing, ...patch } };
    });
  }

  private bumpCompleted(id: string): void {
    this.lastCompletedVersion.update((map) => ({ ...map, [id]: (map[id] ?? 0) + 1 }));
  }

  private isViewingConversation(convId: string): boolean {
    const currentUrl = this.router.url.split('?')[0] || '';
    return currentUrl === `/chat/${convId}` && this.convService.activeConversationId() === convId;
  }

  async startRun(params: StartChatRunParams): Promise<void> {
    const initialKey = params.existingConversationId || PENDING_NEW_CHAT_KEY;
    if (this.activeRuns()[initialKey]) return;

    let currentKey = initialKey;
    const abortController = new AbortController();
    const ts = Date.now();
    const nowIso = new Date(ts).toISOString();
    const run: ActiveChatRun = {
      key: currentKey,
      conversationId: params.existingConversationId ?? null,
      question: params.question,
      userMessageId: `u-${ts}`,
      assistantMessageId: `a-${ts}`,
      phase: 'searching',
      content: '',
      citations: [],
      error: null,
      replaceLastTurn: Boolean(params.replaceLastTurn),
      userCreatedAt: nowIso,
      assistantCreatedAt: nowIso,
      abortController,
    };

    if (params.existingConversationId) {
      this.markViewed(params.existingConversationId);
    }
    this.lastErrorByConv.update((map) => ({ ...map, [currentKey]: null }));

    this.activeRuns.update((map) => ({ ...map, [currentKey]: run }));

    let resolvedConvId = params.existingConversationId ?? null;
    let streamError: string | null = null;

    try {
      await this.chatStream.streamAsk(
        {
          conversation_id: params.existingConversationId,
          question: params.question,
          category_ids: params.categoryIds,
          document_ids: params.documentIds,
          replace_last_turn: params.replaceLastTurn || undefined,
        },
        {
          onMeta: (convId) => {
            resolvedConvId = convId;
            if (currentKey === PENDING_NEW_CHAT_KEY) {
              const stillOnNewChat =
                params.isOnNewChatRoute && (this.router.url.split('?')[0] || '') === '/chat';

              this.activeRuns.update((map) => {
                const pending = map[PENDING_NEW_CHAT_KEY];
                if (!pending) return map;
                const next = { ...map };
                delete next[PENDING_NEW_CHAT_KEY];
                next[convId] = { ...pending, key: convId, conversationId: convId };
                return next;
              });
              currentKey = convId;

              if (stillOnNewChat) {
                this.convService.activeConversationId.set(convId);
                void this.router.navigate(['/chat', convId], { replaceUrl: true });
              }
            }
            void this.convService.loadList();
          },
          onToken: (text) => {
            this.activeRuns.update((map) => {
              const existing = map[currentKey];
              if (!existing) return map;
              return {
                ...map,
                [currentKey]: {
                  ...existing,
                  phase: 'streaming',
                  content: existing.content + text,
                },
              };
            });
          },
          onSources: (sources) => {
            this.updateRun(currentKey, { citations: sources });
          },
          onDone: (info) => {
            if (info.message_id) {
              this.updateRun(currentKey, { assistantMessageId: info.message_id });
            }
          },
          onError: (msg) => {
            streamError = msg;
            this.updateRun(currentKey, { error: msg });
          },
        },
        abortController.signal,
      );

      if (!abortController.signal.aborted) {
        const targetKey = resolvedConvId ?? PENDING_NEW_CHAT_KEY;
        this.lastErrorByConv.update((map) => ({ ...map, [targetKey]: streamError }));
        if (resolvedConvId && !this.isViewingConversation(resolvedConvId)) {
          if (streamError) {
            this.unreadErrorIds.update((map) => ({ ...map, [resolvedConvId!]: streamError! }));
          } else {
            this.unreadReadyIds.update((map) => ({ ...map, [resolvedConvId!]: true }));
          }
        }
        await this.convService.loadList();
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        const msg = err instanceof Error ? err.message : 'Unable to send message.';
        streamError = msg;
        const targetKey = resolvedConvId ?? PENDING_NEW_CHAT_KEY;
        this.lastErrorByConv.update((map) => ({ ...map, [targetKey]: msg }));
        if (resolvedConvId && !this.isViewingConversation(resolvedConvId)) {
          this.unreadErrorIds.update((map) => ({ ...map, [resolvedConvId!]: msg }));
        }
      }
    } finally {
      this.removeRun(currentKey);
      if (resolvedConvId) {
        this.bumpCompleted(resolvedConvId);
      } else {
        this.bumpCompleted(PENDING_NEW_CHAT_KEY);
      }
    }
  }
}
