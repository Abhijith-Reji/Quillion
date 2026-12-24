import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { apiErrorMessage, formatBytes } from '../../core/api-error';
import { AdminAiConfig, AdminUserStorageRow, InstanceAiSummary, WorkspaceAiSettings } from '../../core/models';
import { CurrentUserService } from '../../core/user/current-user.service';
import { SettingsApiService } from './data/settings-api.service';

@Component({
  selector: 'app-settings-page',
  imports: [FormsModule],
  templateUrl: './settings.page.html',
  styleUrl: './settings.page.scss',
})
export class SettingsPage implements OnInit {
  private readonly api = inject(SettingsApiService);
  readonly userService = inject(CurrentUserService);

  readonly ws = signal<WorkspaceAiSettings | null>(null);
  readonly summary = signal<InstanceAiSummary | null>(null);
  readonly adminCfg = signal<AdminAiConfig | null>(null);
  readonly currentUsersCount = signal(0);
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
  }

  fmtBytes(b: number): string {
    return formatBytes(b);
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
    };
    if (this.newApiKey.trim()) payload['api_key'] = this.newApiKey.trim();

    try {
      const res = await this.api.saveAdminConfig(payload);
      this.adminCfg.set(res.config);
      this.newApiKey = '';
      this.successMsg.set('Admin settings saved.');
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to save admin settings.'));
    }
  }

  async clearApiKey(): Promise<void> {
    if (!confirm('Remove the saved encrypted API key?')) return;
    this.errorMsg.set(null);
    try {
      const res = await this.api.saveAdminConfig({ api_key: '' });
      this.adminCfg.set(res.config);
      this.successMsg.set('API key cleared.');
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to clear API key.'));
    }
  }
}
