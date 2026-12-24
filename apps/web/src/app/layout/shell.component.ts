import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../core/auth/auth.service';
import { CurrentUserService } from '../core/user/current-user.service';
import { ConversationsService } from '../core/conversations/conversations.service';
import { CategoriesService } from '../core/categories/categories.service';
import { ThemeService } from '../core/theme/theme.service';
import { formatBytes } from '../core/api-error';
import { ConversationRow } from '../core/models';

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, FormsModule],
  template: `
    <div class="shell-layout">
      <aside class="sidebar" [class.collapsed]="collapsed()">
        <div class="sidebar-top">
          <div class="brand-row">
            <a routerLink="/chat" class="brand-link">
              @if (collapsed()) {
                <img src="/assets/brand/quillion-app-icon.svg" alt="Quillion" class="brand-icon" />
              } @else {
                <img [src]="logoSrc()" alt="Quillion" class="brand-wordmark" />
              }
            </a>
            <button
              type="button"
              class="btn btn-secondary btn-icon"
              (click)="collapsed.set(!collapsed())"
              [title]="collapsed() ? 'Expand sidebar' : 'Collapse sidebar'"
            >
              <span class="material-symbols-outlined">dock_to_left</span>
            </button>
          </div>

          <button type="button" class="btn btn-primary new-chat-btn" (click)="newChat()">
            <span class="material-symbols-outlined">edit_square</span>
            @if (!collapsed()) {
              <span>New chat</span>
            }
          </button>

          <div class="nav-section">
            @if (!collapsed()) {
              <span class="section-label">Workspace</span>
            }
            <nav class="nav-list" aria-label="Primary navigation">
              <a routerLink="/chat" routerLinkActive="active" class="nav-item" [routerLinkActiveOptions]="{ exact: false }">
                <span class="material-symbols-outlined">chat</span>
                @if (!collapsed()) { <span>Chat</span> }
              </a>
              <a routerLink="/documents" routerLinkActive="active" class="nav-item">
                <span class="material-symbols-outlined">description</span>
                @if (!collapsed()) { <span>Documents</span> }
              </a>
              <a routerLink="/categories" routerLinkActive="active" class="nav-item">
                <span class="material-symbols-outlined">folder_open</span>
                @if (!collapsed()) { <span>Categories</span> }
              </a>
              <a routerLink="/settings" routerLinkActive="active" class="nav-item">
                <span class="material-symbols-outlined">tune</span>
                @if (!collapsed()) { <span>AI Settings</span> }
              </a>
              <a routerLink="/profile" routerLinkActive="active" class="nav-item">
                <span class="material-symbols-outlined">person</span>
                @if (!collapsed()) { <span>Profile</span> }
              </a>
            </nav>
          </div>

          @if (!collapsed()) {
            <div class="history-section">
              <div class="history-head">
                <span class="section-label">Recent Chats</span>
                <span class="mono history-count">{{ convService.conversations().length }}</span>
              </div>

              @if (convService.conversations().length === 0) {
                <p class="muted history-empty">No conversations yet.</p>
              } @else {
                <ul class="history-list" aria-label="Chat history">
                  @for (c of convService.conversations(); track c.id) {
                    <li
                      class="history-row"
                      [class.active]="convService.activeConversationId() === c.id"
                    >
                      @if (editingId() === c.id) {
                        <input
                          class="rename-input"
                          type="text"
                          [(ngModel)]="editingTitle"
                          (keydown.enter)="commitRename(c.id)"
                          (keydown.escape)="cancelRename()"
                          (blur)="commitRename(c.id)"
                          maxlength="200"
                          autofocus
                        />
                      } @else {
                        <a
                          [routerLink]="['/chat', c.id]"
                          class="history-title"
                          [title]="c.title"
                        >
                          @if (c.is_pinned) {
                            <span class="material-symbols-outlined pin-icon">push_pin</span>
                          }
                          <span class="truncate">{{ c.title }}</span>
                        </a>
                        <div class="row-actions">
                          <button
                            type="button"
                            class="row-btn"
                            title="Rename chat"
                            aria-label="Rename chat"
                            (click)="startRename($event, c)"
                          >
                            <span class="material-symbols-outlined">edit</span>
                          </button>
                          <button
                            type="button"
                            class="row-btn danger"
                            title="Delete chat"
                            aria-label="Delete chat"
                            (click)="deleteChat($event, c)"
                          >
                            <span class="material-symbols-outlined">delete</span>
                          </button>
                        </div>
                      }
                    </li>
                  }
                </ul>
              }
            </div>
          }
        </div>

        <div class="sidebar-bottom">
          @if (!collapsed()) {
            @if (userService.profile(); as p) {
              <div class="quota-card">
                <div class="quota-top">
                  <span class="quota-label">Storage</span>
                  <span class="mono quota-nums">
                    {{ fmtBytes(p.storage_used_bytes) }} / {{ fmtBytes(p.storage_quota_bytes) }}
                  </span>
                </div>
                <div class="quota-bar">
                  <div class="quota-fill" [style.width.%]="userService.storagePercent()"></div>
                </div>
              </div>
            }

            <div class="status-pill">
              <span class="status-dot" [class.offline]="!ollamaOnline()"></span>
              <span class="mono status-text">
                HTTPS LAN · {{ ollamaOnline() ? 'Ollama Online' : 'Ollama Offline' }}
              </span>
            </div>
          }

          <div class="bottom-actions">
            <button
              type="button"
              class="btn btn-ghost btn-icon"
              (click)="theme.toggle()"
              title="Toggle light/dark theme"
            >
              <span class="material-symbols-outlined">
                {{ theme.theme() === 'dark' ? 'light_mode' : 'dark_mode' }}
              </span>
            </button>
            <button
              type="button"
              class="btn btn-ghost"
              [class.btn-icon]="collapsed()"
              (click)="signOut()"
              title="Sign out"
            >
              <span class="material-symbols-outlined">logout</span>
              @if (!collapsed()) {
                <span>Sign out</span>
              }
            </button>
          </div>
        </div>
      </aside>

      <main class="main-pane">
        <router-outlet />
      </main>
    </div>
  `,
  styles: `
    .shell-layout {
      display: flex;
      min-height: 100vh;
      height: 100vh;
      overflow: hidden;
      background: var(--q-bg-base);
    }
    .sidebar {
      width: 260px;
      flex-shrink: 0;
      background: var(--q-bg-surface);
      border-right: 1px solid var(--q-border);
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: 14px 12px;
      gap: 12px;
      transition: width 150ms ease-out;
      overflow: hidden;
    }
    .sidebar.collapsed { width: 72px; align-items: center; }
    .sidebar-top {
      display: flex;
      flex-direction: column;
      gap: 12px;
      min-height: 0;
      flex: 1;
      width: 100%;
    }
    .brand-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      min-height: 36px;
    }
    .sidebar.collapsed .brand-row { flex-direction: column; gap: 8px; }
    .brand-link { display: inline-flex; align-items: center; }
    .brand-wordmark { height: 28px; width: auto; }
    .brand-icon { height: 32px; width: 32px; }
    .new-chat-btn { width: 100%; justify-content: center; }
    .sidebar.collapsed .new-chat-btn { width: 36px; padding: 8px; }
    .nav-section { display: flex; flex-direction: column; gap: 6px; }
    .section-label {
      font-size: 11px;
      font-weight: 500;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--q-text-muted);
      padding: 0 8px;
    }
    .nav-list { display: flex; flex-direction: column; gap: 2px; }
    .nav-item {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 8px 10px;
      border-radius: var(--q-radius);
      color: var(--q-text-muted);
      font-size: 14px;
      font-weight: 500;
      border: 1px solid transparent;
      transition: background-color 120ms ease-out, color 120ms ease-out;
    }
    .sidebar.collapsed .nav-item { justify-content: center; padding: 8px; }
    .nav-item:hover { background: var(--q-bg-elevated); color: var(--q-text-primary); }
    .nav-item.active {
      background: var(--q-bg-elevated);
      border-color: var(--q-border);
      color: var(--q-text-primary);
    }
    .nav-item.active .material-symbols-outlined { color: var(--q-primary); }

    .history-section {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding-top: 10px;
      border-top: 1px solid var(--q-border);
      min-height: 0;
      flex: 1;
    }
    .history-head { display: flex; align-items: center; justify-content: space-between; padding-right: 8px; }
    .history-count { font-size: 11px; color: var(--q-text-muted); }
    .history-empty { font-size: 12px; padding: 4px 8px; margin: 0; }
    .history-list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 2px;
      overflow-y: auto;
      flex: 1;
    }
    .history-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 4px;
      padding: 6px 8px;
      border-radius: var(--q-radius);
      transition: background-color 120ms ease-out;
    }
    .history-row:hover,
    .history-row.active {
      background: var(--q-bg-elevated);
    }
    .history-title {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
      flex: 1;
      font-size: 13px;
      color: var(--q-text-muted);
    }
    .history-row:hover .history-title,
    .history-row.active .history-title {
      color: var(--q-text-primary);
    }
    .truncate { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .pin-icon { font-size: 14px; color: var(--q-primary); flex-shrink: 0; }
    .row-actions {
      display: flex;
      align-items: center;
      gap: 2px;
      opacity: 0;
      transition: opacity 120ms ease-out;
      flex-shrink: 0;
    }
    .history-row:hover .row-actions,
    .history-row:focus-within .row-actions {
      opacity: 1;
    }
    .row-btn {
      background: transparent;
      border: none;
      padding: 2px;
      border-radius: 4px;
      color: var(--q-text-muted);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
    }
    .row-btn .material-symbols-outlined { font-size: 16px; }
    .row-btn:hover { color: var(--q-primary); }
    .row-btn.danger:hover { color: var(--q-error); }
    .rename-input {
      width: 100%;
      background: var(--q-bg-base);
      color: var(--q-text-primary);
      border: 1px solid var(--q-primary);
      border-radius: 4px;
      padding: 3px 6px;
      font-size: 13px;
      outline: none;
    }

    .sidebar-bottom {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding-top: 10px;
      border-top: 1px solid var(--q-border);
      width: 100%;
    }
    .quota-card {
      background: var(--q-bg-elevated);
      border: 1px solid var(--q-border);
      border-radius: var(--q-radius);
      padding: 8px 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .quota-top { display: flex; justify-content: space-between; font-size: 11px; }
    .quota-label { color: var(--q-text-muted); }
    .quota-nums { color: var(--q-text-primary); }
    .quota-bar {
      height: 4px;
      border-radius: 9999px;
      background: var(--q-bg-base);
      overflow: hidden;
    }
    .quota-fill { height: 100%; background: var(--q-primary); transition: width 200ms ease-out; }
    .status-pill {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 6px 10px;
      border-radius: var(--q-radius);
      background: var(--q-primary-container);
      color: var(--q-on-primary-container);
      font-size: 11px;
    }
    .status-dot { width: 6px; height: 6px; border-radius: 9999px; background: var(--q-primary); flex-shrink: 0; }
    .status-dot.offline { background: var(--q-warning); }
    .bottom-actions {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 4px;
    }
    .sidebar.collapsed .bottom-actions { flex-direction: column; }

    .main-pane {
      flex: 1;
      min-width: 0;
      height: 100vh;
      overflow-y: auto;
      background: var(--q-bg-base);
    }
  `,
})
export class ShellComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  readonly userService = inject(CurrentUserService);
  readonly convService = inject(ConversationsService);
  private readonly catService = inject(CategoriesService);
  readonly theme = inject(ThemeService);

  readonly collapsed = signal(false);
  readonly ollamaOnline = signal(false);
  readonly editingId = signal<string | null>(null);
  editingTitle = '';

  readonly logoSrc = computed(() =>
    this.theme.theme() === 'light'
      ? '/assets/brand/quillion-logo-light-bg.svg'
      : '/assets/brand/quillion-logo-dark-bg.svg',
  );

  ngOnInit(): void {
    void this.userService.load();
    void this.convService.loadList();
    void this.catService.load();
    void this.checkHealth();
  }

  fmtBytes(b: number): string {
    return formatBytes(b);
  }

  private async checkHealth(): Promise<void> {
    try {
      const res = await fetch('/api/health');
      if (res.ok) {
        const data = (await res.json()) as { ollama_online?: boolean };
        this.ollamaOnline.set(Boolean(data.ollama_online));
      }
    } catch {
      this.ollamaOnline.set(false);
    }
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
      // Reload list if server rejected
      await this.convService.loadList();
    }
  }

  async deleteChat(event: Event, c: ConversationRow): Promise<void> {
    event.preventDefault();
    event.stopPropagation();
    const wasActive = this.convService.activeConversationId() === c.id;
    try {
      await this.convService.remove(c.id);
      if (wasActive) {
        void this.router.navigate(['/chat']);
      }
    } catch {
      await this.convService.loadList();
    }
  }

  signOut(): void {
    this.userService.clear();
    this.auth.logout();
  }
}
