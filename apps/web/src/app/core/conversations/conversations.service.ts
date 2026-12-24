import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ChatMessageRow, ConversationRow } from '../models';

@Injectable({ providedIn: 'root' })
export class ConversationsService {
  private readonly http = inject(HttpClient);

  readonly conversations = signal<ConversationRow[]>([]);
  readonly activeConversationId = signal<string | null>(null);
  readonly loading = signal(false);

  async loadList(search?: string): Promise<ConversationRow[]> {
    this.loading.set(true);
    try {
      const url = search ? `/api/conversations?search=${encodeURIComponent(search)}` : '/api/conversations';
      const res = await firstValueFrom(this.http.get<{ conversations: ConversationRow[] }>(url));
      this.conversations.set(res.conversations);
      return res.conversations;
    } finally {
      this.loading.set(false);
    }
  }

  async getConversation(id: string): Promise<{ conversation: ConversationRow; messages: ChatMessageRow[] }> {
    return firstValueFrom(
      this.http.get<{ conversation: ConversationRow; messages: ChatMessageRow[] }>(`/api/conversations/${id}`),
    );
  }

  async rename(id: string, title: string): Promise<ConversationRow> {
    const res = await firstValueFrom(
      this.http.patch<{ conversation: ConversationRow }>(`/api/conversations/${id}`, { title }),
    );
    this.conversations.update((list) =>
      list.map((c) => (c.id === id ? { ...c, title: res.conversation.title } : c)),
    );
    return res.conversation;
  }

  async togglePin(id: string, isPinned: boolean): Promise<void> {
    const res = await firstValueFrom(
      this.http.patch<{ conversation: ConversationRow }>(`/api/conversations/${id}`, { is_pinned: isPinned }),
    );
    this.conversations.update((list) =>
      list.map((c) => (c.id === id ? { ...c, is_pinned: res.conversation.is_pinned } : c)),
    );
    await this.loadList();
  }

  async remove(id: string): Promise<void> {
    await firstValueFrom(this.http.delete<{ ok: boolean }>(`/api/conversations/${id}`));
    this.conversations.update((list) => list.filter((c) => c.id !== id));
    if (this.activeConversationId() === id) {
      this.activeConversationId.set(null);
    }
  }
}
