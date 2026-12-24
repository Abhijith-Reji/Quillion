import { HttpClient } from '@angular/common/http';
import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { apiErrorMessage, formatBytes } from '../../core/api-error';
import {
  AdminAiConfig,
  AdminUserStorageRow,
  InstanceAiSummary,
  WorkspaceAiSettings,
} from '../../core/models';
import { CurrentUserService } from '../../core/user/current-user.service';

@Component({
  selector: 'app-settings-page',
  imports: [FormsModule],
  template: `
    <div class="page-wrap">
      <header class="page-head">
        <h1>AI Settings</h1>
        <p class="muted">Configure your workspace RAG generation parameters and instance administration.</p>
      </header>

      @if (errorMsg()) {
        <div class="alert-error">
          <span class="material-symbols-outlined">error</span>
          <span>{{ errorMsg() }}</span>
        </div>
      }
      @if (successMsg()) {
        <div class="alert-success">
          <span class="material-symbols-outlined">check_circle</span>
          <span>{{ successMsg() }}</span>
        </div>
      }

      @if (ws(); as w) {
        <section class="card section-card">
          <header class="card-head">
            <div>
              <h2>Workspace Generation Settings</h2>
              <p class="muted">Personal chat parameters scoped strictly to your workspace.</p>
            </div>
            @if (summary(); as s) {
              <span class="badge badge-neutral mono">embed: {{ s.embedding_model }} ({{ s.embedding_dim }}d)</span>
            }
          </header>

          <div class="grid-2">
            <label class="field-label">
              Chat Model (Ollama)
              <input class="input mono" type="text" [(ngModel)]="w.llm_model" />
            </label>
            <label class="field-label">
              Context Window (num_ctx)
              <input class="input mono" type="number" [(ngModel)]="w.max_context_tokens" min="512" max="131072" />
            </label>
            <label class="field-label">
              Temperature ({{ w.temperature }})
              <input type="range" min="0" max="2" step="0.05" [(ngModel)]="w.temperature" />
            </label>
            <label class="field-label">
              Top-P ({{ w.top_p }})
              <input type="range" min="0" max="1" step="0.05" [(ngModel)]="w.top_p" />
            </label>
            <label class="field-label">
              Top-K Retrieved Chunks
              <input class="input mono" type="number" [(ngModel)]="w.top_k" min="1" max="30" />
            </label>
            <label class="field-label">
              Similarity Threshold ({{ w.similarity_threshold }})
              <input type="range" min="0" max="1" step="0.05" [(ngModel)]="w.similarity_threshold" />
            </label>
          </div>

          <label class="field-label">
            System Prompt
            <textarea class="textarea" rows="3" [(ngModel)]="w.system_prompt"></textarea>
          </label>

          <div class="card-foot">
            <button type="button" class="btn btn-primary" (click)="saveWorkspace()">Save Workspace Settings</button>
          </div>
        </section>
      }

      @if (userService.isAdmin() && adminCfg(); as cfg) {
        <section class="card section-card">
          <header class="card-head">
            <div>
              <h2>Admin Instance Settings</h2>
              <p class="muted">Global AI runtime allowlist, encrypted API key, and account creation cap.</p>
            </div>
            <span class="badge badge-warning">Admin-Only</span>
          </header>

          <div class="field-label">
            Allowlisted Ollama Endpoint URL
            <div class="inline-row">
              <input class="input mono" type="url" [(ngModel)]="cfg.endpoint_url" />
              <button type="button" class="btn btn-secondary" (click)="testConnection()">Test Connection</button>
            </div>
            @if (connStatus()) {
              <span class="mono status-note">{{ connStatus() }}</span>
            }
          </div>

          <div class="grid-2">
            <label class="field-label">
              Default LLM Model
              <input class="input mono" type="text" [(ngModel)]="cfg.default_llm_model" />
            </label>
            <label class="field-label">
              Default Context Window (num_ctx)
              <input class="input mono" type="number" [(ngModel)]="cfg.default_num_ctx" min="512" max="131072" />
            </label>
            <label class="field-label">
              Instance Embedding Model ({{ cfg.embedding_dim }}d fixed)
              <input class="input mono" type="text" [(ngModel)]="cfg.embedding_model" />
            </label>
            <label class="field-label">
              Max User Accounts (current: {{ currentUsersCount() }} / {{ cfg.max_users }})
              <input class="input mono" type="number" [(ngModel)]="cfg.max_users" min="1" max="10000" />
            </label>
          </div>

          <div class="field-label">
            AI Provider API Key (Optional · AES-256-GCM encrypted at rest)
            <div class="inline-row">
              <input
                class="input mono"
                type="password"
                [(ngModel)]="newApiKey"
                [placeholder]="cfg.has_api_key ? 'Key saved — enter a new key to replace' : 'Leave blank for local Ollama'"
              />
              @if (cfg.has_api_key) {
                <button type="button" class="btn btn-danger" (click)="clearApiKey()">Clear Key</button>
              }
            </div>
          </div>

          <div class="card-foot">
            <button type="button" class="btn btn-primary" (click)="saveAdmin()">Save Admin Settings</button>
          </div>
        </section>

        <section class="card section-card">
          <header class="card-head">
            <div>
              <h2>User Storage Usage</h2>
              <p class="muted">Per-user disk consumption across all registered workspace accounts.</p>
            </div>
            <span class="badge badge-neutral mono">
              Total: {{ fmtBytes(totalStorageUsed()) }} / {{ fmtBytes(totalStorageQuota()) }}
            </span>
          </header>

          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Role</th>
                  <th>Docs</th>
                  <th>Used / Quota</th>
                  <th>Utilization</th>
                </tr>
              </thead>
              <tbody>
                @for (u of userStorageRows(); track u.id) {
                  <tr>
                    <td>
                      <div class="u-name">{{ u.display_name }}</div>
                      <div class="muted mono u-email">{{ u.email }}</div>
                    </td>
                    <td>
                      <span class="badge" [class.badge-warning]="u.role === 'admin'" [class.badge-neutral]="u.role !== 'admin'">
                        {{ u.role }}
                      </span>
                    </td>
                    <td class="mono">{{ u.document_count }}</td>
                    <td class="mono">{{ fmtBytes(u.storage_used_bytes) }} / {{ fmtBytes(u.storage_quota_bytes) }}</td>
                    <td class="meter-cell">
                      <div class="meter-bar">
                        <div class="meter-fill" [style.width.%]="u.usage_percent > 100 ? 100 : u.usage_percent"></div>
                      </div>
                      <span class="mono muted" style="font-size:11px;">{{ u.usage_percent }}%</span>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </section>
      }
    </div>
  `,
  styles: `
    .page-wrap { max-width: 980px; margin: 0 auto; padding: 28px 24px; display: flex; flex-direction: column; gap: 20px; }
    .page-head h1 { font-size: 24px; }
    .page-head p { margin: 4px 0 0; font-size: 13px; }
    .section-card { padding: 24px; display: flex; flex-direction: column; gap: 18px; }
    .card-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; padding-bottom: 14px; border-bottom: 1px solid var(--q-border); flex-wrap: wrap; }
    .card-head h2 { font-size: 19px; }
    .card-head p { margin: 4px 0 0; font-size: 13px; }
    .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 14px; }
    .inline-row { display: flex; gap: 8px; }
    .status-note { font-size: 12px; color: var(--q-primary); margin-top: 4px; }
    .card-foot { display: flex; justify-content: flex-end; padding-top: 10px; border-top: 1px solid var(--q-border); }
    .table-wrap { overflow-x: auto; }
    .data-table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .data-table th, .data-table td { padding: 10px 12px; border-bottom: 1px solid var(--q-border); text-align: left; }
    .data-table th { color: var(--q-text-muted); font-size: 12px; font-weight: 500; }
    .data-table tr:last-child td { border-bottom: none; }
    .u-name { font-weight: 500; }
    .u-email { font-size: 11px; }
    .meter-cell { display: flex; align-items: center; gap: 8px; min-width: 140px; }
    .meter-bar { flex: 1; height: 6px; border-radius: 9999px; background: var(--q-bg-elevated); overflow: hidden; }
    .meter-fill { height: 100%; background: var(--q-primary); }
  `,
})
export class SettingsPage implements OnInit {
  private readonly http = inject(HttpClient);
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
      const res = await firstValueFrom(
        this.http.get<{ workspace: WorkspaceAiSettings; instance_summary: InstanceAiSummary }>('/api/settings'),
      );
      this.ws.set(res.workspace);
      this.summary.set(res.instance_summary);
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to load workspace settings.'));
    }
  }

  private async loadAdmin(): Promise<void> {
    try {
      const res = await firstValueFrom(
        this.http.get<{ config: AdminAiConfig; stats: { current_users: number } }>('/api/admin/config'),
      );
      this.adminCfg.set(res.config);
      this.currentUsersCount.set(res.stats.current_users);
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to load admin configuration.'));
    }
  }

  private async loadStorage(): Promise<void> {
    try {
      const res = await firstValueFrom(
        this.http.get<{
          users: AdminUserStorageRow[];
          totals: { storage_used_bytes: number; storage_quota_bytes: number };
        }>('/api/admin/users/storage'),
      );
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
      const res = await firstValueFrom(this.http.put<{ workspace: WorkspaceAiSettings }>('/api/settings', w));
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
      const res = await firstValueFrom(
        this.http.post<{ ok: boolean; latency_ms: number; models: string[] }>('/api/admin/test-connection', {
          endpoint_url: cfg.endpoint_url,
        }),
      );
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
    if (this.newApiKey.trim()) {
      payload['api_key'] = this.newApiKey.trim();
    }
    try {
      const res = await firstValueFrom(this.http.put<{ config: AdminAiConfig }>('/api/admin/config', payload));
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
      const res = await firstValueFrom(
        this.http.put<{ config: AdminAiConfig }>('/api/admin/config', { api_key: '' }),
      );
      this.adminCfg.set(res.config);
      this.successMsg.set('API key cleared.');
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to clear API key.'));
    }
  }
}
