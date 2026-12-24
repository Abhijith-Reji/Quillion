import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { UserProfile } from '../models';

interface AuthResponse {
  access_token: string;
  user?: UserProfile;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly router = inject(Router);
  private readonly channel =
    typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('quillion-auth-channel') : null;

  // Held strictly in memory — never localStorage or sessionStorage
  readonly accessToken = signal<string | null>(null);
  readonly initialized = signal(false);
  readonly isAuthenticated = computed(() => Boolean(this.accessToken()));

  private refreshPromise: Promise<string | null> | null = null;
  private initPromise: Promise<void> | null = null;

  constructor() {
    this.channel?.addEventListener('message', (event) => {
      if (event.data?.type === 'logout') {
        this.accessToken.set(null);
        void this.router.navigateByUrl('/login');
      }
    });
  }

  setAccessToken(token: string | null): void {
    this.accessToken.set(token);
  }

  ensureInitialized(): Promise<void> {
    if (this.initialized()) return Promise.resolve();
    if (this.initPromise) return this.initPromise;
    this.initPromise = this.refreshSession()
      .then(() => undefined)
      .catch(() => undefined)
      .finally(() => {
        this.initialized.set(true);
        this.initPromise = null;
      });
    return this.initPromise;
  }

  async login(email: string, password: string): Promise<AuthResponse> {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = (await res.json().catch(() => ({}))) as AuthResponse & { error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'Unable to sign in.');
    }
    this.accessToken.set(data.access_token);
    this.initialized.set(true);
    return data;
  }

  async register(displayName: string, email: string, password: string): Promise<AuthResponse> {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ display_name: displayName, email, password }),
    });
    const data = (await res.json().catch(() => ({}))) as AuthResponse & { error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'Unable to create account.');
    }
    this.accessToken.set(data.access_token);
    this.initialized.set(true);
    return data;
  }

  async refreshSession(): Promise<string | null> {
    if (this.refreshPromise) return this.refreshPromise;

    const executeRefresh = async (): Promise<string | null> => {
      try {
        const res = await fetch('/api/auth/refresh', {
          method: 'POST',
          credentials: 'include',
        });
        if (!res.ok) {
          // Transient 5xx errors do not immediately wipe local session
          if (res.status >= 500) {
            return this.accessToken();
          }
          this.accessToken.set(null);
          return null;
        }
        const data = (await res.json()) as { access_token?: string };
        const token = data.access_token || null;
        this.accessToken.set(token);
        return token;
      } catch {
        // Network error — keep existing token state rather than forced wipe
        return this.accessToken();
      }
    };

    const runWithWebLock = async (): Promise<string | null> => {
      if (typeof navigator !== 'undefined' && 'locks' in navigator && navigator.locks) {
        return navigator.locks.request('quillion-auth-refresh', () => executeRefresh());
      }
      return executeRefresh();
    };

    this.refreshPromise = runWithWebLock().finally(() => {
      this.refreshPromise = null;
    });
    return this.refreshPromise;
  }

  logout(): void {
    this.accessToken.set(null);
    this.channel?.postMessage({ type: 'logout' });
    void this.router.navigateByUrl('/login');
    void fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => {});
  }
}
