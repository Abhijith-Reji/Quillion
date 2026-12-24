import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { CategoriesService } from '../../core/categories/categories.service';
import { ChatStreamService } from '../../core/chat/chat-stream.service';
import { ConversationsService } from '../../core/conversations/conversations.service';
import { ChatMessageRow, CitationSource } from '../../core/models';
import { SafeMarkdownPipe } from '../../core/safe-markdown.pipe';

@Component({
  selector: 'app-chat-page',
  imports: [FormsModule, RouterLink, SafeMarkdownPipe],
  templateUrl: './chat.page.html',
  styleUrl: './chat.page.scss',
})
export class ChatPage implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly chatStream = inject(ChatStreamService);
  readonly convService = inject(ConversationsService);
  readonly catService = inject(CategoriesService);

  readonly messages = signal<ChatMessageRow[]>([]);
  readonly activeTitle = signal('New chat');
  readonly activePinned = signal(false);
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
        this.activePinned.set(false);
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

  citationParams(src: CitationSource): Record<string, string | number> {
    const params: Record<string, string | number> = {
      version: src.version_id,
      chunk: src.chunk_id,
    };
    if (src.page) params['page'] = src.page;
    if (src.heading) params['heading'] = src.heading;
    return params;
  }

  private async loadConversation(id: string): Promise<void> {
    this.loadingThread.set(true);
    this.errorMsg.set(null);
    try {
      const data = await this.convService.getConversation(id);
      this.convService.activeConversationId.set(id);
      this.activeTitle.set(data.conversation.title);
      this.activePinned.set(Boolean(data.conversation.is_pinned));
      this.messages.set(data.messages);
    } catch {
      this.errorMsg.set('Conversation not found.');
      void this.router.navigate(['/chat']);
    } finally {
      this.loadingThread.set(false);
    }
  }

  async togglePin(): Promise<void> {
    const id = this.convService.activeConversationId();
    if (!id) return;
    const next = !this.activePinned();
    this.activePinned.set(next);
    try {
      await this.convService.togglePin(id, next);
    } catch {
      this.activePinned.set(!next);
    }
  }

  usePrompt(text: string): void {
    this.promptText = text;
    void this.send();
  }

  regenerate(): void {
    const list = this.messages();
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i]!.role === 'user') {
        this.promptText = list[i]!.content;
        void this.send();
        return;
      }
    }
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
    this.messages.update((list) => list.map((m) => (m.streaming ? { ...m, streaming: false } : m)));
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
          onRetrieval: (info) => this.lastRetrievalMs.set(info.retrieval_ms),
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
      this.messages.update((list) => list.map((m) => (m.streaming ? { ...m, streaming: false } : m)));
    }
  }
}
