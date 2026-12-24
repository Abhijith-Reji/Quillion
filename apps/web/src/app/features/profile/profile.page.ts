import { HttpClient } from '@angular/common/http';
import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { apiErrorMessage, formatBytes } from '../../core/api-error';
import { CurrentUserService } from '../../core/user/current-user.service';

@Component({
  selector: 'app-profile-page',
  imports: [FormsModule],
  template: `
    <div class="page-wrap">
      <header class="page-head">
        <h1>Profile &amp; Security</h1>
        <p class="muted">Manage your display name, password, storage quota, and active sessions.</p>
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

      @if (userService.profile(); as p) {
        <section class="card section-card">
          <div class="card-head">
            <h2>Account Overview</h2>
            <span class="badge" [class.badge-warning]="p.role === 'admin'" [class.badge-primary]="p.role !== 'admin'">
              {{ p.role }}
            </span>
          </div>
          <div class="grid-2">
            <label class="field-label">
              Display Name
              <input class="input" type="text" [(ngModel)]="displayName" />
            </label>
            <label class="field-label">
              Email
              <input class="input mono" type="email" [value]="p.email" disabled />
            </label>
          </div>
          <div class="quota-box">
            <div class="quota-row">
              <span>Storage Quota</span>
              <span class="mono">{{ fmtBytes(p.storage_used_bytes) }} / {{ fmtBytes(p.storage_quota_bytes) }} ({{ p.document_count ?? 0 }} docs)</span>
            </div>
            <div class="bar"><div class="fill" [style.width.%]="userService.storagePercent()"></div></div>
          </div>
          <div class="card-foot">
            <button type="button" class="btn btn-primary" (click)="saveName()">Save Name</button>
          </div>
        </section>

        <section class="card section-card">
          <h2>Change Password</h2>
          <div class="grid-2">
            <label class="field-label">
              Current Password
              <input class="input" type="password" [(ngModel)]="currentPassword" />
            </label>
            <label class="field-label">
              New Password (8–72 chars)
              <input class="input" type="password" [(ngModel)]="newPassword" />
            </label>
          </div>
          <div class="card-foot">
            <button type="button" class="btn btn-secondary" (click)="changePassword()">Update Password</button>
          </div>
        </section>

        <section class="card section-card">
          <h2>Active Sessions</h2>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Session</th>
                  <th>IP Address</th>
                  <th>Last Used</th>
                  <th class="right">Action</th>
                </tr>
              </thead>
              <tbody>
                @for (s of p.sessions || []; track s.id) {
                  <tr>
                    <td>
                      <div class="ua-text">{{ s.user_agent || 'Browser session' }}</div>
                      @if (s.id === p.current_session_id) {
                        <span class="badge badge-primary">Current</span>
                      }
                    </td>
                    <td class="mono">{{ s.ip_address || '—' }}</td>
                    <td class="mono">{{ s.last_used_at.slice(0, 19).replace('T', ' ') }}</td>
                    <td class="right">
                      <button type="button" class="btn btn-danger" (click)="revoke(s.id)">Revoke</button>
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
    .page-wrap { max-width: 900px; margin: 0 auto; padding: 28px 24px; display: flex; flex-direction: column; gap: 20px; }
    .page-head h1 { font-size: 24px; }
    .page-head p { margin: 4px 0 0; font-size: 13px; }
    .section-card { padding: 22px; display: flex; flex-direction: column; gap: 16px; }
    .card-head { display: flex; align-items: center; justify-content: space-between; }
    .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; }
    .quota-box { display: flex; flex-direction: column; gap: 6px; padding: 12px; border-radius: var(--q-radius-md); background: var(--q-bg-elevated); border: 1px solid var(--q-border); }
    .quota-row { display: flex; justify-content: space-between; font-size: 12px; }
    .bar { height: 6px; border-radius: 9999px; background: var(--q-bg-base); overflow: hidden; }
    .fill { height: 100%; background: var(--q-primary); }
    .card-foot { display: flex; justify-content: flex-end; }
    .table-wrap { overflow-x: auto; }
    .data-table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .data-table th, .data-table td { padding: 10px 12px; border-bottom: 1px solid var(--q-border); text-align: left; }
    .data-table th { color: var(--q-text-muted); font-size: 12px; font-weight: 500; }
    .data-table tr:last-child td { border-bottom: none; }
    .right { text-align: right !important; }
    .ua-text { font-size: 12px; max-width: 340px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  `,
})
export class ProfilePage implements OnInit {
  private readonly http = inject(HttpClient);
  readonly userService = inject(CurrentUserService);

  displayName = '';
  currentPassword = '';
  newPassword = '';
  readonly errorMsg = signal<string | null>(null);
  readonly successMsg = signal<string | null>(null);

  async ngOnInit(): Promise<void> {
    const p = await this.userService.load();
    if (p) this.displayName = p.display_name;
  }

  fmtBytes(b: number): string {
    return formatBytes(b);
  }

  async saveName(): Promise<void> {
    this.errorMsg.set(null);
    this.successMsg.set(null);
    try {
      await firstValueFrom(this.http.patch('/api/me', { display_name: this.displayName.trim() }));
      await this.userService.load();
      this.successMsg.set('Display name updated.');
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to update display name.'));
    }
  }

  async changePassword(): Promise<void> {
    this.errorMsg.set(null);
    this.successMsg.set(null);
    try {
      await firstValueFrom(
        this.http.post('/api/me/password', {
          current_password: this.currentPassword,
          new_password: this.newPassword,
        }),
      );
      this.currentPassword = '';
      this.newPassword = '';
      await this.userService.load();
      this.successMsg.set('Password updated. Other sessions have been revoked.');
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to change password.'));
    }
  }

  async revoke(sessionId: string): Promise<void> {
    try {
      await firstValueFrom(this.http.delete(`/api/me/sessions/${sessionId}`));
      await this.userService.load();
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to revoke session.'));
    }
  }
}
