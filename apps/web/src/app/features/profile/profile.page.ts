import { AfterViewInit, Component, ElementRef, OnDestroy, OnInit, computed, inject, signal, viewChildren } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { apiErrorMessage, formatBytes } from '../../core/api-error';
import { CurrentUserService } from '../../core/user/current-user.service';
import { ProfileApiService } from './data/profile-api.service';

type ProfileTab = 'account' | 'security' | 'export';

interface ParsedDevice {
  label: string;
  icon: 'computer' | 'smartphone' | 'tablet';
}

@Component({
  selector: 'app-profile-page',
  imports: [FormsModule],
  templateUrl: './profile.page.html',
  styleUrl: './profile.page.scss',
})
export class ProfilePage implements OnInit, AfterViewInit, OnDestroy {
  private readonly api = inject(ProfileApiService);
  readonly userService = inject(CurrentUserService);
  private readonly tabButtons = viewChildren<ElementRef<HTMLButtonElement>>('tabBtn');
  private resizeObserver?: ResizeObserver;

  readonly activeTab = signal<ProfileTab>('account');
  readonly tabDirection = signal<'left' | 'right'>('right');
  readonly indicatorX = signal(0);
  readonly indicatorW = signal(0);
  private readonly tabOrder: ProfileTab[] = ['account', 'security', 'export'];
  readonly editingName = signal(false);
  readonly showCurrentPw = signal(false);
  readonly showNewPw = signal(false);
  readonly userInitial = computed(() => {
    const p = this.userService.profile();
    return (p?.display_name?.trim() || p?.email || 'U').charAt(0).toUpperCase();
  });

  displayName = '';
  currentPassword = '';
  newPassword = '';
  autoLogoutMinutes = 30;
  readonly savingAutoLogout = signal(false);
  readonly autoLogoutPresets = [5, 15, 30, 60, 120, 240];
  readonly errorMsg = signal<string | null>(null);
  readonly successMsg = signal<string | null>(null);

  async ngOnInit(): Promise<void> {
    const p = await this.userService.load();
    if (p) {
      this.displayName = p.display_name;
      if (p.auto_logout) {
        this.autoLogoutMinutes = p.auto_logout.timeout_minutes;
      }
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

  autoLogoutRangePct(): number {
    const policy = this.userService.profile()?.auto_logout;
    const min = policy?.min_minutes ?? 5;
    const max = policy?.max_minutes ?? 240;
    const clamped = Math.min(max, Math.max(min, Number(this.autoLogoutMinutes) || min));
    return ((clamped - min) / (max - min)) * 100;
  }

  formatDuration(minutes: number): string {
    if (minutes < 60) return `${minutes} min`;
    const hrs = Math.floor(minutes / 60);
    const rem = minutes % 60;
    return rem === 0 ? `${hrs} hr` : `${hrs} hr ${rem} min`;
  }

  isValidAutoLogout(): boolean {
    const policy = this.userService.profile()?.auto_logout;
    if (!policy?.enabled) return false;
    const n = Number(this.autoLogoutMinutes);
    return Number.isInteger(n) && n >= policy.min_minutes && n <= policy.max_minutes;
  }

  setAutoLogoutPreset(min: number): void {
    this.autoLogoutMinutes = min;
  }

  isAutoLogoutPreset(preset: number): boolean {
    return Number(this.autoLogoutMinutes) === preset;
  }

  async saveAutoLogout(): Promise<void> {
    const policy = this.userService.profile()?.auto_logout;
    if (!policy || !policy.enabled) return;
    const n = Math.round(Number(this.autoLogoutMinutes));
    if (!Number.isFinite(n) || n < policy.min_minutes || n > policy.max_minutes) {
      this.errorMsg.set(`Auto-logout timeout must be between ${policy.min_minutes} and ${policy.max_minutes} minutes.`);
      return;
    }
    this.savingAutoLogout.set(true);
    this.errorMsg.set(null);
    this.successMsg.set(null);
    try {
      await this.api.updateAutoLogout(n);
      const updated = await this.userService.load();
      if (updated?.auto_logout) {
        this.autoLogoutMinutes = updated.auto_logout.timeout_minutes;
      }
      this.successMsg.set(`Auto-logout timeout set to ${this.formatDuration(n)}.`);
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to update auto-logout timeout.'));
    } finally {
      this.savingAutoLogout.set(false);
    }
  }

  async resetAutoLogoutDefault(): Promise<void> {
    const policy = this.userService.profile()?.auto_logout;
    if (!policy || !policy.enabled) return;
    this.savingAutoLogout.set(true);
    this.errorMsg.set(null);
    this.successMsg.set(null);
    try {
      await this.api.updateAutoLogout(null);
      const updated = await this.userService.load();
      if (updated?.auto_logout) {
        this.autoLogoutMinutes = updated.auto_logout.timeout_minutes;
      }
      this.successMsg.set(`Reset auto-logout timeout to workspace default (${this.formatDuration(policy.default_minutes)}).`);
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to reset auto-logout timeout.'));
    } finally {
      this.savingAutoLogout.set(false);
    }
  }

  selectTab(tab: ProfileTab): void {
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

  fmtBytes(b: number): string {
    return formatBytes(b);
  }

  remainingBytes(used: number, quota: number): number {
    return Math.max(0, quota - used);
  }

  parseDevice(ua: string | null): ParsedDevice {
    if (!ua) return { label: 'Browser session', icon: 'computer' };
    const isTablet = /iPad|Tablet/i.test(ua);
    const isMobile = !isTablet && /Mobile|Android|iPhone/i.test(ua);

    let browser = 'Browser';
    if (/Edg\//i.test(ua)) browser = 'Edge';
    else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
    else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Chrome';
    else if (/Firefox\//i.test(ua)) browser = 'Firefox';
    else if (/Safari\//i.test(ua)) browser = 'Safari';

    let os = '';
    if (/Windows/i.test(ua)) os = 'Windows';
    else if (/iPhone|iPad|iOS/i.test(ua)) os = 'iOS';
    else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
    else if (/Android/i.test(ua)) os = 'Android';
    else if (/Linux/i.test(ua)) os = 'Linux';

    return {
      label: os ? `${browser} on ${os}` : browser,
      icon: isTablet ? 'tablet' : isMobile ? 'smartphone' : 'computer',
    };
  }

  formatLastUsed(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.slice(0, 16).replace('T', ' ');
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(d);
  }

  canUpdatePassword(): boolean {
    return this.currentPassword.length > 0 && this.newPassword.length >= 8 && this.newPassword.length <= 72;
  }

  startEditName(): void {
    this.displayName = this.userService.profile()?.display_name || '';
    this.editingName.set(true);
    this.errorMsg.set(null);
    this.successMsg.set(null);
  }

  cancelEditName(): void {
    this.editingName.set(false);
    this.displayName = this.userService.profile()?.display_name || '';
  }

  async saveName(): Promise<void> {
    const trimmed = this.displayName.trim();
    if (!trimmed) return;
    this.errorMsg.set(null);
    this.successMsg.set(null);
    try {
      await this.api.updateDisplayName(trimmed);
      await this.userService.load();
      this.editingName.set(false);
      this.successMsg.set('Display name updated.');
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to update display name.'));
    }
  }

  async changePassword(): Promise<void> {
    if (!this.canUpdatePassword()) return;
    this.errorMsg.set(null);
    this.successMsg.set(null);
    try {
      await this.api.changePassword(this.currentPassword, this.newPassword);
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
      await this.api.revokeSession(sessionId);
      await this.userService.load();
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to revoke session.'));
    }
  }

  async exportHistory(format: 'json' | 'md'): Promise<void> {
    this.errorMsg.set(null);
    this.successMsg.set(null);
    try {
      const blob = await this.api.exportChatHistory(format);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `quillion-chat-history.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      this.successMsg.set(`Exported chat history as ${format.toUpperCase()}.`);
    } catch (err) {
      this.errorMsg.set(apiErrorMessage(err, 'Failed to export chat history.'));
    }
  }
}
