import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { UserProfile } from '../models';

@Injectable({ providedIn: 'root' })
export class CurrentUserService {
  private readonly http = inject(HttpClient);

  readonly profile = signal<UserProfile | null>(null);
  readonly loading = signal(false);

  readonly isAdmin = computed(() => this.profile()?.role === 'admin');
  readonly storagePercent = computed(() => {
    const p = this.profile();
    if (!p || p.storage_quota_bytes <= 0) return 0;
    return Math.min(100, Number(((p.storage_used_bytes / p.storage_quota_bytes) * 100).toFixed(1)));
  });

  async load(): Promise<UserProfile | null> {
    this.loading.set(true);
    try {
      const data = await firstValueFrom(this.http.get<UserProfile>('/api/me'));
      this.profile.set(data);
      return data;
    } catch {
      return null;
    } finally {
      this.loading.set(false);
    }
  }

  clear(): void {
    this.profile.set(null);
  }
}
