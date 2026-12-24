import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ConversationsService } from '../../core/conversations/conversations.service';
import { ConversationRow } from '../../core/models';

@Component({
  selector: 'app-history-page',
  imports: [FormsModule, RouterLink],
  templateUrl: './history.page.html',
  styleUrl: './history.page.scss',
})
export class HistoryPage implements OnInit {
  readonly convService = inject(ConversationsService);
  search = '';
  readonly editingId = signal<string | null>(null);
  editingTitle = '';

  ngOnInit(): void {
    void this.convService.loadList();
  }

  refresh(): void {
    void this.convService.loadList(this.search.trim() || undefined);
  }

  startRename(c: ConversationRow): void {
    this.editingId.set(c.id);
    this.editingTitle = c.title;
  }

  async commitRename(id: string): Promise<void> {
    if (this.editingId() !== id) return;
    const val = this.editingTitle.trim();
    this.editingId.set(null);
    if (!val) return;
    await this.convService.rename(id, val);
  }

  async togglePin(c: ConversationRow): Promise<void> {
    await this.convService.togglePin(c.id, !c.is_pinned);
  }

  async remove(c: ConversationRow): Promise<void> {
    if (!confirm(`Delete conversation "${c.title}"?`)) return;
    await this.convService.remove(c.id);
  }
}
