import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class ProfileApiService {
  private readonly http = inject(HttpClient);

  updateDisplayName(displayName: string): Promise<unknown> {
    return firstValueFrom(this.http.patch('/api/me', { display_name: displayName }));
  }

  updateAutoLogout(minutes: number | null): Promise<unknown> {
    return firstValueFrom(this.http.patch('/api/me', { auto_logout_minutes: minutes }));
  }

  changePassword(currentPassword: string, newPassword: string): Promise<unknown> {
    return firstValueFrom(
      this.http.post('/api/me/password', {
        current_password: currentPassword,
        new_password: newPassword,
      }),
    );
  }

  revokeSession(sessionId: string): Promise<unknown> {
    return firstValueFrom(this.http.delete(`/api/me/sessions/${sessionId}`));
  }

  exportChatHistory(format: 'json' | 'md'): Promise<Blob> {
    return firstValueFrom(
      this.http.get(`/api/conversations/export?format=${format}`, { responseType: 'blob' }),
    );
  }
}
