import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { apiErrorMessage, formatBytes } from '../../core/api-error';
import { CurrentUserService } from '../../core/user/current-user.service';
import { ProfileApiService } from './data/profile-api.service';

@Component({
  selector: 'app-profile-page',
  imports: [FormsModule],
  templateUrl: './profile.page.html',
  styleUrl: './profile.page.scss',
})
export class ProfilePage implements OnInit {
  private readonly api = inject(ProfileApiService);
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
      await this.api.updateDisplayName(this.displayName.trim());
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
