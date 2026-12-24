import { Component, ElementRef, OnDestroy, OnInit, computed, effect, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { CategoriesService } from '../../core/categories/categories.service';
import { ChatRunService, PENDING_NEW_CHAT_KEY } from '../../core/chat/chat-run.service';
import { ConversationsService } from '../../core/conversations/conversations.service';
import { ChatMessageRow, CitationSource, DocumentRow } from '../../core/models';
import { SafeMarkdownPipe } from '../../core/safe-markdown.pipe';
import { SelectComponent, SelectOption } from '../../shared/ui/select/select.component';
import { DocumentsApiService } from '../documents/data/documents-api.service';
import { SettingsApiService } from '../settings/data/settings-api.service';

@Component({
  selector: 'app-chat-page',
  imports: [FormsModule, RouterLink, SafeMarkdownPipe, SelectComponent],
  templateUrl: './chat.page.html',
  styleUrl: './chat.page.scss',
})
export class ChatPage implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly chatRuns = inject(ChatRunService);
  private readonly docsApi = inject(DocumentsApiService);
  private readonly settingsApi = inject(SettingsApiService);
  readonly convService = inject(ConversationsService);
  readonly catService = inject(CategoriesService);

  private readonly scrollEl = viewChild<ElementRef<HTMLElement>>('scrollContainer');
  private readonly promptEl = viewChild<ElementRef<HTMLTextAreaElement>>('promptInput');

  readonly categoryOptions = computed<SelectOption[]>(() => [
    { value: '', label: 'All categories' },
    ...this.catService
      .categories()
      .filter((c) => c.is_active)
      .map((c) => ({ value: c.id, label: c.name })),
  ]);

  readonly docOptions = computed<SelectOption[]>(() => [
    { value: '', label: 'All docs' },
    ...this.availableDocs().map((d) => ({ value: d.id, label: d.title })),
  ]);

  private readonly activeKey = signal<string>(PENDING_NEW_CHAT_KEY);
  private readonly persistedMessages = signal<ChatMessageRow[]>([]);
  readonly activeRun = computed(() => this.chatRuns.getRun(this.activeKey()));
  readonly streaming = computed(() => Boolean(this.activeRun()));

  readonly messages = computed<ChatMessageRow[]>(() => {
    const base = this.persistedMessages();
    const run = this.activeRun();
    if (!run) return base;

    let displayBase = base;
    if (run.replaceLastTurn && displayBase.length > 0 && displayBase[displayBase.length - 1]!.role === 'assistant') {
      displayBase = displayBase.slice(0, Math.max(0, displayBase.length - 2));
    }

    const last = displayBase[displayBase.length - 1];
    const userAlreadyPersisted = last?.role === 'user' && last.content === run.question;

    const liveItems: ChatMessageRow[] = [];
    if (!userAlreadyPersisted) {
      liveItems.push({
        id: run.userMessageId,
        role: 'user',
        content: run.question,
        citations_json: [],
        created_at: run.userCreatedAt,
      });
    }
    liveItems.push({
      id: run.assistantMessageId,
      role: 'assistant',
      content: run.content,
      citations_json: run.citations,
      created_at: run.assistantCreatedAt,
      streaming: true,
    });

    return [...displayBase, ...liveItems];
  });

  readonly activeTitle = signal('');
  readonly activePinned = signal(false);
  readonly loadingThread = signal(false);
  readonly errorMsg = signal<string | null>(null);
  readonly modelName = signal('');
  readonly availableDocs = signal<DocumentRow[]>([]);
  readonly expandedSources = signal<Record<string, boolean>>({});
  readonly expandedPassages = signal<Record<string, boolean>>({});

  selectedCategoryId = '';
  selectedDocId = '';
  promptText = '';
  private routeSub?: { unsubscribe(): void };
  private lastSeenVersion = 0;

  constructor() {
    // Auto-scroll when live streaming tokens arrive
    effect(() => {
      const run = this.activeRun();
      if (run) {
        void run.content;
        this.scrollToBottom();
      }
    });

    // Reload persisted thread cleanly once the current chat's background run finishes
    effect(() => {
      const key = this.activeKey();
      const versions = this.chatRuns.lastCompletedVersion();
      const ver = versions[key] ?? 0;
      if (ver > 0 && ver !== this.lastSeenVersion) {
        this.lastSeenVersion = ver;
        const err = this.chatRuns.lastErrorByConv()[key] ?? null;
        if (err) this.errorMsg.set(err);
        if (key !== PENDING_NEW_CHAT_KEY) {
          void this.loadConversation(key, true);
        }
      }
    });
  }

  ngOnInit(): void {
    void this.loadScopeDocs();
    void this.loadModelName();
    this.routeSub = this.route.paramMap.subscribe((params) => {
      const id = params.get('id');
      if (id) {
        this.activeKey.set(id);
        this.lastSeenVersion = this.chatRuns.lastCompletedVersion()[id] ?? 0;
        const unreadErr = this.chatRuns.getUnreadError(id);
        this.chatRuns.markViewed(id);
        void this.loadConversation(id, false, unreadErr);
      } else {
        this.activeKey.set(PENDING_NEW_CHAT_KEY);
        this.lastSeenVersion = 0;
        this.convService.activeConversationId.set(null);
        this.persistedMessages.set([]);
        this.expandedSources.set({});
        this.expandedPassages.set({});
        this.errorMsg.set(null);

        const pendingRun = this.chatRuns.getRun(PENDING_NEW_CHAT_KEY);
        this.activeTitle.set(
          pendingRun
            ? pendingRun.question.length > 64
              ? `${pendingRun.question.slice(0, 61)}…`
              : pendingRun.question
            : '',
        );
        this.activePinned.set(false);
      }
    });
  }

  ngOnDestroy(): void {
    this.routeSub?.unsubscribe();
    // Intentionally do NOT abort active runs so prompts keep streaming in the background
  }

  private async loadScopeDocs(): Promise<void> {
    try {
      const res = await this.docsApi.list({ status: 'active', sort: 'title' });
      this.availableDocs.set(res.documents);
    } catch {
      // Keep chat usable if doc list fails
    }
  }

  private async loadModelName(): Promise<void> {
    try {
      const res = await this.settingsApi.getWorkspace();
      this.modelName.set(res.workspace.llm_model || res.instance_summary.default_llm_model || '');
    } catch {
      // Optional display metadata
    }
  }

  formatMessageTime(iso?: string): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const hours24 = d.getHours();
    const period = hours24 >= 12 ? 'PM' : 'AM';
    const hours12 = hours24 % 12 || 12;
    const mins = String(d.getMinutes()).padStart(2, '0');
    return `${hours12}.${mins} ${period}`;
  }

  toggleSources(msgId: string): void {
    this.expandedSources.update((map) => ({ ...map, [msgId]: !map[msgId] }));
  }

  togglePassage(key: string): void {
    this.expandedPassages.update((map) => ({ ...map, [key]: !map[key] }));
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

  private scrollToBottom(): void {
    queueMicrotask(() => {
      const el = this.scrollEl()?.nativeElement;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }

  private async loadConversation(id: string, silent = false, preserveError: string | null = null): Promise<void> {
    if (!silent) {
      this.loadingThread.set(true);
      this.errorMsg.set(preserveError);
      this.expandedSources.set({});
      this.expandedPassages.set({});
    }
    try {
      const data = await this.convService.getConversation(id);
      if (this.activeKey() !== id) return;
      this.convService.activeConversationId.set(id);
      this.activeTitle.set(data.conversation.title);
      this.activePinned.set(Boolean(data.conversation.is_pinned));
      this.persistedMessages.set(data.messages);
      this.chatRuns.markViewed(id);
      this.scrollToBottom();
    } catch {
      if (this.activeKey() !== id) return;
      this.errorMsg.set('Conversation not found.');
      void this.router.navigate(['/chat']);
    } finally {
      if (!silent) this.loadingThread.set(false);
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
    queueMicrotask(() => {
      const el = this.promptEl()?.nativeElement;
      if (!el) return;
      el.focus();
      el.setSelectionRange(text.length, text.length);
    });
  }

  regenerate(): void {
    const list = this.persistedMessages();
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i]!.role === 'user') {
        const question = list[i]!.content;
        this.promptText = question;
        void this.send(true);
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
    this.chatRuns.stop(this.activeKey());
  }

  async copyText(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Clipboard may be blocked outside secure contexts
    }
  }

  async send(replaceLastTurn = false): Promise<void> {
    const question = this.promptText.trim();
    if (!question || this.streaming()) return;

    this.promptText = '';
    this.errorMsg.set(null);

    const existingConvId = this.convService.activeConversationId() ?? undefined;
    if (!existingConvId) {
      this.activeTitle.set(question.length > 64 ? `${question.slice(0, 61)}…` : question);
    }

    await this.chatRuns.startRun({
      existingConversationId: existingConvId,
      question,
      categoryIds: this.selectedCategoryId ? [this.selectedCategoryId] : undefined,
      documentIds: this.selectedDocId ? [this.selectedDocId] : undefined,
      replaceLastTurn,
      isOnNewChatRoute: !existingConvId,
    });
  }
}
