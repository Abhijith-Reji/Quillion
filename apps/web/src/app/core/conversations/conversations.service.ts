import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ChatMessageRow, ConversationRow } from '../models';

const ORDER_KEY = 'quillion-chat-order';

@Injectable({ providedIn: 'root' })
export class ConversationsService {
  private readonly http = inject(HttpClient);

  readonly conversations = signal<ConversationRow[]>([]);
  readonly activeConversationId = signal<string | null>(null);
  readonly loading = signal(false);

  private readSavedOrder(): { savedAt: number; ids: string[] } {
    try {
      const raw = localStorage.getItem(ORDER_KEY);
      if (!raw) return { savedAt: 0, ids: [] };
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return {
          savedAt: 0,
          ids: parsed.filter((id): id is string => typeof id === 'string'),
        };
      }
      if (parsed && typeof parsed === 'object') {
        const obj = parsed as { savedAt?: unknown; ids?: unknown };
        return {
          savedAt: typeof obj.savedAt === 'number' && Number.isFinite(obj.savedAt) ? obj.savedAt : 0,
          ids: Array.isArray(obj.ids) ? obj.ids.filter((id): id is string => typeof id === 'string') : [],
        };
      }
      return { savedAt: 0, ids: [] };
    } catch {
      return { savedAt: 0, ids: [] };
    }
  }

  private saveOrder(ids: string[]): void {
    try {
      localStorage.setItem(ORDER_KEY, JSON.stringify({ savedAt: Date.now(), ids }));
    } catch {
      // Ignore storage quota errors
    }
  }

  private updatedTime(c: ConversationRow): number {
    const t = Date.parse(c.updated_at || c.created_at || '');
    return Number.isFinite(t) ? t : 0;
  }

  private sortConversations(list: ConversationRow[]): ConversationRow[] {
    const { savedAt, ids } = this.readSavedOrder();
    const rank = new Map(ids.map((id, i) => [id, i]));
    return [...list].sort((a, b) => {
      // Pinned chats always stay above unpinned chats
      if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1;

      const ta = this.updatedTime(a);
      const tb = this.updatedTime(b);
      const aNewer = ta > savedAt;
      const bNewer = tb > savedAt;

      // Chats worked on after the last manual drag always rise to the top (most recent first)
      if (aNewer !== bNewer) return aNewer ? -1 : 1;
      if (aNewer && bNewer) return tb - ta;

      // Otherwise respect the user's manual drag order, falling back to most recent first
      const ra = rank.get(a.id);
      const rb = rank.get(b.id);
      if (ra !== undefined && rb !== undefined) return ra - rb;
      if (ra !== undefined) return -1;
      if (rb !== undefined) return 1;
      return tb - ta;
    });
  }

  async loadList(search?: string): Promise<ConversationRow[]> {
    this.loading.set(true);
    try {
      const url = search ? `/api/conversations?search=${encodeURIComponent(search)}` : '/api/conversations';
      const res = await firstValueFrom(this.http.get<{ conversations: ConversationRow[] }>(url));
      const sorted = this.sortConversations(res.conversations);
      this.conversations.set(sorted);
      return sorted;
    } finally {
      this.loading.set(false);
    }
  }

  reorder(draggedId: string, targetId: string): void {
    if (draggedId === targetId) return;
    const list = [...this.conversations()];
    const fromIdx = list.findIndex((c) => c.id === draggedId);
    const toIdx = list.findIndex((c) => c.id === targetId);
    if (fromIdx < 0 || toIdx < 0) return;

    // Keep pinned chats above unpinned chats
    if (Boolean(list[fromIdx]!.is_pinned) !== Boolean(list[toIdx]!.is_pinned)) return;

    const [moved] = list.splice(fromIdx, 1);
    list.splice(toIdx, 0, moved!);
    this.conversations.set(list);
    this.saveOrder(list.map((c) => c.id));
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
      this.sortConversations(list.map((c) => (c.id === id ? { ...c, is_pinned: res.conversation.is_pinned } : c))),
    );
    await this.loadList();
  }

  async remove(id: string): Promise<void> {
    await firstValueFrom(this.http.delete<{ ok: boolean }>(`/api/conversations/${id}`));
    const next = this.conversations().filter((c) => c.id !== id);
    this.conversations.set(next);
    this.saveOrder(next.map((c) => c.id));
    if (this.activeConversationId() === id) {
      this.activeConversationId.set(null);
    }
  }
}
