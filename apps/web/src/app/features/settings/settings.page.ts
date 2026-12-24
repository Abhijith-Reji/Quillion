import { AfterViewInit, Component, ElementRef, OnDestroy, OnInit, inject, signal, viewChildren } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { apiErrorMessage, formatBytes } from '../../core/api-error';
import { AdminAiConfig, AdminUserStorageRow, InstanceAiSummary, WorkspaceAiSettings } from '../../core/models';
import { CurrentUserService } from '../../core/user/current-user.service';
import { ConfirmDialogService } from '../../shared/ui/confirm-dialog/confirm-dialog.service';
import { SettingsApiService } from './data/settings-api.service';

type SettingsTab = 'workspace' | 'instance' | 'storage';

@Component({
  selector: 'app-settings-page',
  imports: [FormsModule],
  templateUrl: './settings.page.html',
  styleUrl: './settings.page.scss',
})
export class SettingsPage implements OnInit, AfterViewInit, OnDestroy {
  private readonly api = inject(SettingsApiService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  readonly userService = inject(CurrentUserService);
  private readonly tabButtons = viewChildren<ElementRef<HTMLButtonElement>>('tabBtn');
  private resizeObserver?: ResizeObserver;

  readonly activeTab = signal<SettingsTab>('workspace');
  readonly tabDirection = signal<'left' | 'right'>('right');
  readonly indicatorX = signal(0);
  readonly indicatorW = signal(0);
  private readonly tabOrder: SettingsTab[] = ['workspace', 'instance', 'storage'];
  readonly ws = signal<WorkspaceAiSettings | null>(null);
  readonly summary = signal<InstanceAiSummary | null>(null);
  readonly adminCfg = signal<AdminAiConfig | null>(null);
  readonly currentUsersCount = signal(0);
  readonly activeDocsCount = signal(0);
  readonly mismatchedChunksCount = signal(0);
  readonly reindexing = signal(false);
  readonly userStorageRows = signal<AdminUserStorageRow[]>([]);
  readonly totalStorageUsed = signal(0);
  readonly totalStorageQuota = signal(0);

  readonly connStatus = signal<string | null>(null);
  readonly errorMsg = signal<string | null>(null);
  readonly successMsg = signal<string | null>(null);

  newApiKey = '';

  async ngOnInit(): Promise<void> {
    await this.userService.load();
    await this.loadWorkspace();
    if (this.userService.isAdmin()) {
      await Promise.all([this.loadAdmin(), this.loadStorage()]);
    }
    this.scheduleIndicatorUpdate();
  }

  ngAfterViewInit(): void {
    this.scheduleIndicatorUpdate();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.updateIndicator());
      const first = this.tabButtons()[0]?.nativeElement?.parentElement;
      if (first) this.resizeObserver.observe(first);
    }
  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
  }

  selectTab(tab: SettingsTab): void {
    const prev = this.activeTab();
    if (prev === tab) return;
    const prevIdx = this.tabOrder.indexOf(prev);
    const nextIdx = this.tabOrder.indexOf(tab);
    this.tabDirection.set(nextIdx >= prevIdx ? 'right' : 'left');
    this.activeTab.set(tab);
    this.errorMsg.set(null);
    this.successMsg.set(null);
    this.scheduleIndicatorUpdate();
  }

  private scheduleIndicatorUpdate(): void {
    requestAnimationFrame(() => this.updateIndicator());
  }

  private updateIndicator(): void {
    const buttons = this.tabButtons();
    const activeEl = buttons.find((b) => b.nativeElement.dataset['tab'] === this.activeTab())?.nativeElement;
    if (!activeEl) return;
    this.indicatorX.set(activeEl.offsetLeft);
    this.indicatorW.set(activeEl.offsetWidth);
  }

  fmtBytes(b: number): string {
    return formatBytes(b);
  }

  adminAutoLogoutPct(): number {
    const cfg = this.adminCfg();
    if (!cfg) return 0;
    const min = cfg.auto_logout_limits?.min_minutes ?? 5;
    const max = cfg.auto_logout_limits?.max_minutes ?? 240;
    const val = Math.min(max, Math.max(min, Number(cfg.default_auto_logout_minutes) || 30));
    return ((val - min) / (max - min)) * 100;
  }

  private async loadWorkspace(): Promise<void> {
    try {
      const res = await this.api.getWorkspace();
      this.ws.set(res.workspace);
      this.summary.set(res.instance_summary);
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to load workspace settings.'));
    }
  }

  private async loadAdmin(): Promise<void> {
    try {
      const res = await this.api.getAdminConfig();
      this.adminCfg.set(res.config);
      this.currentUsersCount.set(res.stats.current_users);
      this.activeDocsCount.set(res.stats.active_documents);
      this.mismatchedChunksCount.set(res.stats.mismatched_chunks);
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to load admin configuration.'));
    }
  }

  private async loadStorage(): Promise<void> {
    try {
      const res = await this.api.getUsersStorage();
      this.userStorageRows.set(res.users);
      this.totalStorageUsed.set(res.totals.storage_used_bytes);
      this.totalStorageQuota.set(res.totals.storage_quota_bytes);
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to load user storage summary.'));
    }
  }

  async saveWorkspace(): Promise<void> {
    const w = this.ws();
    if (!w) return;
    this.errorMsg.set(null);
    this.successMsg.set(null);
    try {
      const res = await this.api.saveWorkspace(w);
      this.ws.set(res.workspace);
      this.successMsg.set('Workspace settings saved.');
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to save workspace settings.'));
    }
  }

  async testConnection(): Promise<void> {
    const cfg = this.adminCfg();
    if (!cfg) return;
    this.connStatus.set('Checking...');
    this.errorMsg.set(null);
    try {
      const res = await this.api.testConnection(cfg.endpoint_url);
      this.connStatus.set(`Connected · ${res.latency_ms} ms · Models: ${res.models.join(', ') || 'none pulled yet'}`);
    } catch (err) {
      this.connStatus.set(null);
      this.errorMsg.set(apiErrorMessage(err, 'Connection test failed.'));
    }
  }

  async saveAdmin(): Promise<void> {
    const cfg = this.adminCfg();
    if (!cfg) return;
    this.errorMsg.set(null);
    this.successMsg.set(null);
    const payload: Record<string, unknown> = {
      endpoint_url: cfg.endpoint_url,
      default_llm_model: cfg.default_llm_model,
      embedding_model: cfg.embedding_model,
      default_num_ctx: Number(cfg.default_num_ctx),
      max_users: Number(cfg.max_users),
      auto_logout_enabled: Boolean(cfg.auto_logout_enabled),
      default_auto_logout_minutes: Number(cfg.default_auto_logout_minutes),
    };
    if (this.newApiKey.trim()) payload['api_key'] = this.newApiKey.trim();

    try {
      const res = await this.api.saveAdminConfig(payload);
      this.adminCfg.set(res.config);
      this.newApiKey = '';
      await this.userService.load();
      this.successMsg.set('Instance settings saved.');
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to save admin settings.'));
    }
  }

  async clearApiKey(): Promise<void> {
    const ok = await this.confirmDialog.confirm({
      title: 'Clear saved API key?',
      message: 'The encrypted API key will be permanently removed from instance configuration.',
      confirmLabel: 'Clear key',
      tone: 'danger',
    });
    if (!ok) return;
    this.errorMsg.set(null);
    try {
      const res = await this.api.saveAdminConfig({ api_key: '' });
      this.adminCfg.set(res.config);
      this.successMsg.set('API key cleared.');
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to clear API key.'));
    }
  }

  async reindexAll(): Promise<void> {
    const ok = await this.confirmDialog.confirm({
      title: 'Re-index active documents?',
      message: `All ${this.activeDocsCount()} active document(s) will be queued for background re-indexing. Existing versions remain searchable while indexing runs.`,
      confirmLabel: 'Re-index',
      tone: 'warning',
    });
    if (!ok) return;
    this.reindexing.set(true);
    this.errorMsg.set(null);
    this.successMsg.set(null);
    try {
      const res = await this.api.reindexActiveDocuments();
      this.successMsg.set(`Queued ${res.queued_count} active document(s) for background re-indexing.`);
      await this.loadAdmin();
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to queue re-indexing.'));
    } finally {
      this.reindexing.set(false);
    }
  }
}
