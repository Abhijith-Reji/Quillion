import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { formatBytes } from '../../core/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { CategoriesService } from '../../core/categories/categories.service';
import { ConversationsService } from '../../core/conversations/conversations.service';
import { ConversationRow } from '../../core/models';
import { CurrentUserService } from '../../core/user/current-user.service';

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, FormsModule],
  templateUrl: './shell.component.html',
  styleUrl: './shell.component.scss',
})
export class ShellComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly catService = inject(CategoriesService);
  readonly userService = inject(CurrentUserService);
  readonly convService = inject(ConversationsService);

  readonly collapsed = signal(false);
  readonly editingId = signal<string | null>(null);
  editingTitle = '';

  ngOnInit(): void {
    void this.userService.load();
    void this.convService.loadList();
    void this.catService.load();
  }

  fmtBytes(b: number): string {
    return formatBytes(b);
  }

  newChat(): void {
    this.convService.activeConversationId.set(null);
    void this.router.navigate(['/chat']);
  }

  startRename(event: Event, c: ConversationRow): void {
    event.preventDefault();
    event.stopPropagation();
    this.editingId.set(c.id);
    this.editingTitle = c.title;
  }

  cancelRename(): void {
    this.editingId.set(null);
    this.editingTitle = '';
  }

  async commitRename(id: string): Promise<void> {
    if (this.editingId() !== id) return;
    const trimmed = this.editingTitle.trim();
    this.editingId.set(null);
    if (!trimmed) return;
    try {
      await this.convService.rename(id, trimmed);
    } catch {
      await this.convService.loadList();
    }
  }

  async deleteChat(event: Event, c: ConversationRow): Promise<void> {
    event.preventDefault();
    event.stopPropagation();
    const wasActive = this.convService.activeConversationId() === c.id;
    try {
      await this.convService.remove(c.id);
      if (wasActive) void this.router.navigate(['/chat']);
    } catch {
      await this.convService.loadList();
    }
  }

  signOut(): void {
    this.userService.clear();
    this.auth.logout();
  }
}
