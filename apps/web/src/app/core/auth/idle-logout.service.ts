import { Injectable, effect, inject } from '@angular/core';
import { AuthService } from './auth.service';
import { CurrentUserService } from '../user/current-user.service';

const ACTIVITY_STORAGE_KEY = 'quillion-last-activity';
const CHECK_INTERVAL_MS = 15_000;
const WRITE_THROTTLE_MS = 5_000;
const ACTIVITY_EVENTS: Array<keyof WindowEventMap> = [
  'pointerdown',
  'mousemove',
  'keydown',
  'scroll',
  'touchstart',
];

@Injectable({ providedIn: 'root' })
export class IdleLogoutService {
  private readonly auth = inject(AuthService);
  private readonly currentUser = inject(CurrentUserService);

  private running = false;
  private lastWriteAt = 0;
  private intervalId: ReturnType<typeof setInterval> | null = null;

  private readonly handleActivity = (): void => {
    const now = Date.now();
    if (now - this.lastWriteAt < WRITE_THROTTLE_MS) return;
    this.lastWriteAt = now;
    this.writeActivity(now);
  };

  private readonly handleVisibility = (): void => {
    if (document.visibilityState === 'visible') {
      this.checkIdle();
    }
  };

  private readonly handleStorage = (event: StorageEvent): void => {
    if (event.key === ACTIVITY_STORAGE_KEY && event.newValue) {
      const parsed = Number(event.newValue);
      if (Number.isFinite(parsed)) {
        this.lastWriteAt = Math.max(this.lastWriteAt, parsed);
      }
    }
  };

  constructor() {
    effect(() => {
      const profile = this.currentUser.profile();
      if (this.running && profile?.auto_logout?.enabled) {
        this.checkIdle();
      }
    });
  }

  start(): void {
    if (this.running || typeof window === 'undefined') return;
    this.running = true;

    const existing = this.readActivity();
    if (existing === null) {
      const now = Date.now();
      this.lastWriteAt = now;
      this.writeActivity(now);
    }

    for (const evt of ACTIVITY_EVENTS) {
      window.addEventListener(evt, this.handleActivity, { passive: true });
    }
    window.addEventListener('storage', this.handleStorage);
    document.addEventListener('visibilitychange', this.handleVisibility);

    this.intervalId = setInterval(() => this.checkIdle(), CHECK_INTERVAL_MS);
    this.checkIdle();
  }

  stop(): void {
    if (!this.running || typeof window === 'undefined') return;
    this.running = false;
    for (const evt of ACTIVITY_EVENTS) {
      window.removeEventListener(evt, this.handleActivity);
    }
    window.removeEventListener('storage', this.handleStorage);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    if (this.intervalId !== null) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  private readActivity(): number | null {
    try {
      const raw = localStorage.getItem(ACTIVITY_STORAGE_KEY);
      if (!raw) return null;
      const val = Number(raw);
      return Number.isFinite(val) && val > 0 ? val : null;
    } catch {
      return this.lastWriteAt || null;
    }
  }

  private writeActivity(timestamp: number): void {
    try {
      localStorage.setItem(ACTIVITY_STORAGE_KEY, String(timestamp));
    } catch {
      // Fallback to in-memory tracking if storage is unavailable
    }
  }

  private checkIdle(): void {
    if (!this.auth.isAuthenticated()) return;
    const policy = this.currentUser.profile()?.auto_logout;
    if (!policy || !policy.enabled) return;

    const timeoutMs = policy.timeout_minutes * 60_000;
    const last = this.readActivity();
    if (last === null) {
      const now = Date.now();
      this.lastWriteAt = now;
      this.writeActivity(now);
      return;
    }

    if (Date.now() - last >= timeoutMs) {
      this.stop();
      this.auth.logout('idle');
    }
  }
}
