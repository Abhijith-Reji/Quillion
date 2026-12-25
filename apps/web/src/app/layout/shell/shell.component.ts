import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { IdleLogoutService } from '../../core/auth/idle-logout.service';
import { CategoriesService } from '../../core/categories/categories.service';
import { ChatRunService } from '../../core/chat/chat-run.service';
import { ConversationsService } from '../../core/conversations/conversations.service';
import { ConversationRow } from '../../core/models';
import { CurrentUserService } from '../../core/user/current-user.service';
import { AboutDialogComponent } from '../../shared/ui/about-dialog/about-dialog.component';
import { ConfirmDialogService } from '../../shared/ui/confirm-dialog/confirm-dialog.service';

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, FormsModule, AboutDialogComponent],
  templateUrl: './shell.component.html',
  styleUrl: './shell.component.scss',
})
export class ShellComponent implements OnInit, OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly idleLogout = inject(IdleLogoutService);
  private readonly router = inject(Router);
  private readonly catService = inject(CategoriesService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  readonly userService = inject(CurrentUserService);
  readonly convService = inject(ConversationsService);
  readonly chatRuns = inject(ChatRunService);

  readonly collapsed = signal(false);
  readonly closing = signal(false);
  readonly aboutOpen = signal(false);
  private closeTimer: ReturnType<typeof setTimeout> | null = null;
  readonly editingId = signal<string | null>(null);
  readonly draggedId = signal<string | null>(null);
  readonly dragOverId = signal<string | null>(null);
  readonly userInitial = computed(() => {
    const name = this.userService.profile()?.display_name?.trim() || this.userService.profile()?.email || 'U';
    return name.charAt(0).toUpperCase();
  });
  editingTitle = '';

  ngOnInit(): void {
    void this.userService.load();
    void this.convService.loadList();
    void this.catService.load();
    this.idleLogout.start();
  }

  ngOnDestroy(): void {
    if (this.closeTimer) clearTimeout(this.closeTimer);
    this.idleLogout.stop();
  }

  toggleSidebar(): void {
    if (this.closeTimer) {
      clearTimeout(this.closeTimer);
      this.closeTimer = null;
    }
    if (!this.collapsed() && !this.closing()) {
      this.closing.set(true);
      this.closeTimer = setTimeout(() => {
        this.closeTimer = null;
        this.collapsed.set(true);
        this.closing.set(false);
      }, 210);
    } else {
      this.closing.set(false);
      this.collapsed.set(false);
    }
  }

  newChat(): void {
    this.convService.activeConversationId.set(null);
    void this.router.navigate(['/chat']);
  }

  async togglePin(event: Event, c: ConversationRow): Promise<void> {
    event.preventDefault();
    event.stopPropagation();
    try {
      await this.convService.togglePin(c.id, !c.is_pinned);
    } catch {
      await this.convService.loadList();
    }
  }

  onDragStart(event: DragEvent, c: ConversationRow): void {
    const row = event.currentTarget as HTMLElement | null;
    this.draggedId.set(c.id);
    if (!event.dataTransfer) return;

    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('application/x-quillion-chat', c.id);

    if (row) {
      const rect = row.getBoundingClientRect();
      const ghost = row.cloneNode(true) as HTMLElement;
      ghost.classList.add('drag-ghost');
      ghost.style.width = `${rect.width}px`;
      ghost.querySelector('.row-actions')?.remove();
      ghost.querySelector('.title-viewport')?.classList.remove('is-sliding');
      document.body.appendChild(ghost);
      const offsetX = Math.max(12, Math.min(rect.width - 12, event.clientX - rect.left));
      const offsetY = Math.round(rect.height / 2);
      event.dataTransfer.setDragImage(ghost, offsetX, offsetY);
      requestAnimationFrame(() => ghost.remove());
    }
  }

  onDragOver(event: DragEvent, c: ConversationRow): void {
    const fromId = this.draggedId();
    if (!fromId || fromId === c.id) return;
    const from = this.convService.conversations().find((item) => item.id === fromId);
    if (!from || Boolean(from.is_pinned) !== Boolean(c.is_pinned)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    this.dragOverId.set(c.id);
  }

  onDragLeave(c: ConversationRow): void {
    if (this.dragOverId() === c.id) this.dragOverId.set(null);
  }

  onDrop(event: DragEvent, c: ConversationRow): void {
    event.preventDefault();
    const fromId = this.draggedId();
    this.dragOverId.set(null);
    this.draggedId.set(null);
    if (fromId && fromId !== c.id) {
      this.convService.reorder(fromId, c.id);
    }
  }

  onDragEnd(): void {
    this.draggedId.set(null);
    this.dragOverId.set(null);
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
    const ok = await this.confirmDialog.confirm({
      title: 'Delete conversation?',
      message: `"${c.title}" and all its messages will be permanently deleted.`,
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    const wasActive = this.convService.activeConversationId() === c.id;
    try {
      await this.convService.remove(c.id);
      if (wasActive) void this.router.navigate(['/chat']);
    } catch {
      await this.convService.loadList();
    }
  }

  onTitleRowEnter(event: MouseEvent): void {
    const row = event.currentTarget as HTMLElement | null;
    if (!row) return;
    requestAnimationFrame(() => {
      const viewport = row.querySelector<HTMLElement>('.title-viewport');
      const text = row.querySelector<HTMLElement>('.title-text');
      if (!viewport || !text) return;
      const overflow = Math.ceil(text.scrollWidth - viewport.clientWidth);
      if (overflow > 2) {
        const dist = overflow + 10;
        const durationSec = Math.max(8, Math.min(28, dist / 12 + 4));
        viewport.style.setProperty('--slide-dist', `-${dist}px`);
        viewport.style.setProperty('--slide-dur', `${durationSec.toFixed(2)}s`);
        viewport.classList.add('is-sliding');
      } else {
        viewport.classList.remove('is-sliding');
      }
    });
  }

  onTitleRowLeave(event: MouseEvent): void {
    const row = event.currentTarget as HTMLElement | null;
    const viewport = row?.querySelector<HTMLElement>('.title-viewport');
    if (!viewport) return;
    viewport.classList.remove('is-sliding');
    viewport.style.removeProperty('--slide-dist');
    viewport.style.removeProperty('--slide-dur');
  }

  signOut(): void {
    this.userService.clear();
    this.auth.logout();
  }
}
