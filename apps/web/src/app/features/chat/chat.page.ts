import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { CategoriesService } from '../../core/categories/categories.service';
import { ChatStreamService } from '../../core/chat/chat-stream.service';
import { ConversationsService } from '../../core/conversations/conversations.service';
import { ChatMessageRow, CitationSource } from '../../core/models';

@Component({
  selector: 'app-chat-page',
  imports: [FormsModule, RouterLink],
  template: `
    <div class="chat-layout">
      <header class="chat-header">
        <div class="head-left">
          <h1>{{ activeTitle() }}</h1>
          @if (lastRetrievalMs() !== null) {
            <span class="badge badge-neutral mono">retrieval {{ lastRetrievalMs() }} ms</span>
          }
        </div>
        <div class="head-right">
          <label class="scope-wrap">
            <span class="material-symbols-outlined scope-icon">filter_list</span>
            <select
              class="select scope-select"
              [(ngModel)]="selectedCategoryId"
              aria-label="Scope by category"
            >
              <option value="">All categories</option>
              @for (cat of catService.categories(); track cat.id) {
                @if (cat.is_active) {
                  <option [value]="cat.id">{{ cat.name }} ({{ cat.document_count }})</option>
                }
              }
            </select>
          </label>
        </div>
      </header>

      <section class="messages-scroll">
        <div class="messages-inner">
          @if (messages().length === 0 && !loadingThread()) {
            <div class="empty-state">
              <img src="/assets/brand/quillion-app-icon.svg" alt="Quillion" class="empty-icon" />
              <h2>Ask your local knowledge base</h2>
              <p class="muted">
                Every answer is grounded strictly in your indexed PDF, DOCX, Markdown, and TXT documents—with
                citations and zero cloud traffic.
              </p>
              <div class="starter-row">
                <button type="button" class="btn btn-secondary" (click)="usePrompt('Summarize the key points from my uploaded documents.')">
                  Summarize uploaded docs
                </button>
                <button type="button" class="btn btn-secondary" (click)="usePrompt('What action items or decisions are mentioned?')">
                  List key action items
                </button>
              </div>
            </div>
          }

          @if (errorMsg()) {
            <div class="alert-error">
              <span class="material-symbols-outlined">error</span>
              <span>{{ errorMsg() }}</span>
            </div>
          }

          @for (msg of messages(); track msg.id) {
            <article class="msg-block" [class.user]="msg.role === 'user'">
              <div class="msg-avatar">
                <span class="material-symbols-outlined">
                  {{ msg.role === 'user' ? 'person' : 'auto_awesome' }}
                </span>
              </div>
              <div class="msg-body">
                <div class="msg-meta">
                  <span class="msg-author">{{ msg.role === 'user' ? 'You' : 'Quillion' }}</span>
                  @if (msg.role === 'assistant' && !msg.streaming && msg.content) {
                    <button type="button" class="copy-btn" (click)="copyText(msg.content)" title="Copy response">
                      <span class="material-symbols-outlined">content_copy</span>
                      <span>Copy</span>
                    </button>
                  }
                </div>

                <div class="msg-content" [class.streaming]="msg.streaming">{{ msg.content }}</div>

                @if (msg.role === 'assistant' && msg.citations_json && msg.citations_json.length > 0) {
                  <div class="citations-grid">
                    @for (src of msg.citations_json; track src.chunk_id; let idx = $index) {
                      <a routerLink="/documents" class="citation-card">
                        <div class="cit-top">
                          <span class="mono cit-idx">[{{ idx + 1 }}]</span>
                          <span class="cit-title truncate">{{ src.title }}</span>
                          @if (src.page) {
                            <span class="badge badge-neutral mono">p. {{ src.page }}</span>
                          } @else if (src.heading) {
                            <span class="badge badge-neutral truncate">{{ src.heading }}</span>
                          }
                        </div>
                        <p class="cit-snippet muted">{{ src.snippet }}</p>
                      </a>
                    }
                  </div>
                }
              </div>
            </article>
          }
        </div>
      </section>

      <footer class="composer-bar">
        <form class="composer-inner" (ngSubmit)="send()">
          <textarea
            class="textarea composer-input"
            rows="2"
            name="prompt"
            [(ngModel)]="promptText"
            (keydown)="onKeyDown($event)"
            [disabled]="streaming()"
            placeholder="Ask a question grounded in your documents... (Enter to send, Shift+Enter for newline)"
          ></textarea>
          <div class="composer-actions">
            @if (streaming()) {
              <button type="button" class="btn btn-warning" (click)="stopStreaming()">
                <span class="material-symbols-outlined">stop_circle</span>
                <span>Stop</span>
              </button>
            } @else {
              <button type="submit" class="btn btn-primary" [disabled]="!promptText.trim()">
                <span class="material-symbols-outlined">send</span>
                <span>Send</span>
              </button>
            }
          </div>
        </form>
      </footer>
    </div>
  `,
  styles: `
    .chat-layout {
      display: flex;
      flex-direction: column;
      height: 100vh;
    }
    .chat-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding: 14px 24px;
      border-bottom: 1px solid var(--q-border);
      background: var(--q-bg-surface);
      flex-shrink: 0;
    }
    .head-left { display: flex; align-items: center; gap: 12px; min-width: 0; }
    .head-left h1 {
      font-size: 18px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .scope-wrap { position: relative; display: flex; align-items: center; }
    .scope-icon { position: absolute; left: 10px; color: var(--q-text-muted); pointer-events: none; font-size: 16px; }
    .scope-select { padding-left: 32px; min-width: 200px; font-size: 13px; padding-top: 6px; padding-bottom: 6px; }

    .messages-scroll {
      flex: 1;
      overflow-y: auto;
      padding: 24px;
    }
    .messages-inner {
      max-width: 820px;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: 20px;
    }
    .empty-state {
      text-align: center;
      padding: 72px 24px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 14px;
    }
    .empty-icon { width: 52px; height: 52px; }
    .empty-state h2 { font-size: 24px; }
    .empty-state p { max-width: 480px; margin: 0; }
    .starter-row { display: flex; gap: 10px; flex-wrap: wrap; justify-content: center; margin-top: 8px; }

    .msg-block {
      display: flex;
      gap: 12px;
      align-items: flex-start;
    }
    .msg-block.user .msg-avatar {
      background: var(--q-bg-elevated);
      color: var(--q-text-primary);
    }
    .msg-avatar {
      width: 32px;
      height: 32px;
      border-radius: var(--q-radius);
      background: var(--q-primary-container);
      color: var(--q-on-primary-container);
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .msg-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
    .msg-meta { display: flex; align-items: center; justify-content: space-between; }
    .msg-author { font-size: 12px; font-weight: 600; color: var(--q-text-muted); }
    .copy-btn {
      background: transparent;
      border: none;
      color: var(--q-text-muted);
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 12px;
      cursor: pointer;
    }
    .copy-btn .material-symbols-outlined { font-size: 14px; }
    .copy-btn:hover { color: var(--q-primary); }
    .msg-content {
      white-space: pre-wrap;
      word-break: break-word;
      font-size: 14px;
      line-height: 24px;
      color: var(--q-text-primary);
    }
    .msg-content.streaming::after {
      content: '▋';
      margin-left: 2px;
      color: var(--q-primary);
    }
    .citations-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
      gap: 8px;
      margin-top: 8px;
    }
    .citation-card {
      background: var(--q-bg-surface);
      border: 1px solid var(--q-border);
      border-radius: var(--q-radius-md);
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 4px;
      transition: border-color 120ms ease-out;
    }
    .citation-card:hover { border-color: var(--q-primary); }
    .cit-top { display: flex; align-items: center; gap: 6px; min-width: 0; }
    .cit-idx { color: var(--q-primary); font-size: 12px; flex-shrink: 0; }
    .cit-title { font-size: 13px; font-weight: 500; flex: 1; min-width: 0; }
    .truncate { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .cit-snippet { margin: 0; font-size: 12px; line-height: 17px; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }

    .composer-bar {
      border-top: 1px solid var(--q-border);
      background: var(--q-bg-surface);
      padding: 14px 24px;
      flex-shrink: 0;
    }
    .composer-inner {
      max-width: 820px;
      margin: 0 auto;
      display: flex;
      gap: 10px;
      align-items: flex-end;
    }
    .composer-input { resize: none; min-height: 48px; max-height: 160px; }
    .composer-actions { flex-shrink: 0; }
  `,
})
export class ChatPage implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly chatStream = inject(ChatStreamService);
  readonly convService = inject(ConversationsService);
  readonly catService = inject(CategoriesService);

  readonly messages = signal<ChatMessageRow[]>([]);
  readonly activeTitle = signal('New chat');
  readonly loadingThread = signal(false);
  readonly streaming = signal(false);
  readonly errorMsg = signal<string | null>(null);
  readonly lastRetrievalMs = signal<number | null>(null);

  selectedCategoryId = '';
  promptText = '';
  private abortController: AbortController | null = null;
  private routeSub?: { unsubscribe(): void };

  ngOnInit(): void {
    this.routeSub = this.route.paramMap.subscribe((params) => {
      const id = params.get('id');
      if (id) {
        void this.loadConversation(id);
      } else {
        this.convService.activeConversationId.set(null);
        this.activeTitle.set('New chat');
        this.messages.set([]);
        this.lastRetrievalMs.set(null);
        this.errorMsg.set(null);
      }
    });
  }

  ngOnDestroy(): void {
    this.routeSub?.unsubscribe();
    this.abortController?.abort();
  }

  private async loadConversation(id: string): Promise<void> {
    this.loadingThread.set(true);
    this.errorMsg.set(null);
    try {
      const data = await this.convService.getConversation(id);
      this.convService.activeConversationId.set(id);
      this.activeTitle.set(data.conversation.title);
      this.messages.set(data.messages);
    } catch {
      this.errorMsg.set('Conversation not found.');
      void this.router.navigate(['/chat']);
    } finally {
      this.loadingThread.set(false);
    }
  }

  usePrompt(text: string): void {
    this.promptText = text;
    void this.send();
  }

  onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void this.send();
    }
  }

  stopStreaming(): void {
    this.abortController?.abort();
    this.streaming.set(false);
    this.messages.update((list) =>
      list.map((m) => (m.streaming ? { ...m, streaming: false } : m)),
    );
  }

  async copyText(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Clipboard may be blocked outside secure contexts
    }
  }

  async send(): Promise<void> {
    const question = this.promptText.trim();
    if (!question || this.streaming()) return;

    this.promptText = '';
    this.errorMsg.set(null);
    this.streaming.set(true);

    const userMsgId = `u-${Date.now()}`;
    const assistantMsgId = `a-${Date.now()}`;
    const existingConvId = this.convService.activeConversationId() ?? undefined;

    this.messages.update((list) => [
      ...list,
      { id: userMsgId, role: 'user', content: question, citations_json: [] },
      { id: assistantMsgId, role: 'assistant', content: '', citations_json: [], streaming: true },
    ]);

    this.abortController = new AbortController();
    let newConversationId = existingConvId;

    try {
      await this.chatStream.streamAsk(
        {
          conversation_id: existingConvId,
          question,
          category_ids: this.selectedCategoryId ? [this.selectedCategoryId] : undefined,
        },
        {
          onMeta: (convId) => {
            newConversationId = convId;
            this.convService.activeConversationId.set(convId);
            if (!existingConvId) {
              this.activeTitle.set(question.length > 64 ? `${question.slice(0, 61)}…` : question);
            }
          },
          onRetrieval: (info) => {
            this.lastRetrievalMs.set(info.retrieval_ms);
          },
          onToken: (text) => {
            this.messages.update((list) =>
              list.map((m) => (m.id === assistantMsgId ? { ...m, content: m.content + text } : m)),
            );
          },
          onSources: (sources: CitationSource[]) => {
            this.messages.update((list) =>
              list.map((m) => (m.id === assistantMsgId ? { ...m, citations_json: sources } : m)),
            );
          },
          onDone: (info) => {
            this.messages.update((list) =>
              list.map((m) =>
                m.id === assistantMsgId ? { ...m, id: info.message_id || m.id, streaming: false } : m,
              ),
            );
          },
          onError: (msg) => {
            this.errorMsg.set(msg);
            this.messages.update((list) =>
              list.map((m) => (m.id === assistantMsgId ? { ...m, streaming: false } : m)),
            );
          },
        },
        this.abortController.signal,
      );

      await this.convService.loadList();
      if (!existingConvId && newConversationId) {
        await this.router.navigate(['/chat', newConversationId], { replaceUrl: true });
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        this.errorMsg.set(err instanceof Error ? err.message : 'Unable to send message.');
      }
    } finally {
      this.streaming.set(false);
      this.abortController = null;
      this.messages.update((list) =>
        list.map((m) => (m.streaming ? { ...m, streaming: false } : m)),
      );
    }
  }
}
