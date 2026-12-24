import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { CurrentUserService } from '../../core/user/current-user.service';
import { ThemeService } from '../../core/theme/theme.service';

@Component({
  selector: 'app-auth-page',
  imports: [FormsModule, RouterLink],
  template: `
    <div class="auth-layout">
      <section class="auth-hero">
        <div class="hero-top">
          <img [src]="logoSrc()" alt="Quillion" class="hero-logo" />
          <span class="badge badge-primary mono">
            <span class="dot"></span>
            HTTPS LAN · Zero Cloud
          </span>
        </div>

        <div class="hero-body">
          <h1>Private Knowledge,<br />Grounded on Your LAN.</h1>
          <p class="muted hero-lead">
            Query PDFs, DOCX, Markdown, and TXT notes through locally hosted Ollama models—with
            verifiable citations and zero external data transfer.
          </p>

          <div class="pill-row">
            <div class="stat-pill">
              <span class="mono stat-val">5.0 GB</span>
              <span class="muted stat-lbl">Isolated Quota</span>
            </div>
            <div class="stat-pill">
              <span class="mono stat-val">8,192</span>
              <span class="muted stat-lbl">num_ctx Window</span>
            </div>
            <div class="stat-pill">
              <span class="mono stat-val">EdDSA</span>
              <span class="muted stat-lbl">Rotating Sessions</span>
            </div>
          </div>
        </div>

        <div class="hero-foot muted">
          <span class="mono">https://quillion.lan</span>
          <button type="button" class="btn btn-ghost btn-icon" (click)="theme.toggle()" title="Toggle theme">
            <span class="material-symbols-outlined">{{ theme.theme() === 'dark' ? 'light_mode' : 'dark_mode' }}</span>
          </button>
        </div>
      </section>

      <section class="auth-form-pane">
        <div class="card auth-card">
          <div class="tab-bar">
            <a
              routerLink="/login"
              class="tab-link"
              [class.active]="mode() === 'login'"
            >Sign in</a>
            <a
              routerLink="/register"
              class="tab-link"
              [class.active]="mode() === 'register'"
            >Create account</a>
          </div>

          <header class="card-head">
            <h2>{{ mode() === 'login' ? 'Sign in to Quillion' : 'Create your workspace' }}</h2>
            <p class="muted">
              {{
                mode() === 'login'
                  ? 'Enter your LAN workspace credentials to continue.'
                  : 'Create an isolated personal workspace on this LAN instance.'
              }}
            </p>
          </header>

          @if (mode() === 'register' && regClosed()) {
            <div class="alert-warning">
              <span class="material-symbols-outlined">lock</span>
              <span>
                Account limit reached ({{ currentUsers() }} / {{ maxUsers() }}).
                Contact an administrator to raise the user limit.
              </span>
            </div>
          }

          @if (errorMsg()) {
            <div class="alert-error">
              <span class="material-symbols-outlined">error</span>
              <span>{{ errorMsg() }}</span>
            </div>
          }

          <form class="form-stack" (ngSubmit)="submit()">
            @if (mode() === 'register') {
              <label class="field-label">
                Display name
                <input
                  class="input"
                  type="text"
                  name="displayName"
                  [(ngModel)]="displayName"
                  placeholder="Alex Mercer"
                  required
                  autocomplete="name"
                />
              </label>
            }

            <label class="field-label">
              Email
              <input
                class="input"
                type="email"
                name="email"
                [(ngModel)]="email"
                placeholder="you@quillion.lan"
                required
                autocomplete="email"
              />
            </label>

            <label class="field-label">
              Password
              <input
                class="input"
                type="password"
                name="password"
                [(ngModel)]="password"
                [placeholder]="mode() === 'register' ? '8–72 characters' : 'Enter password'"
                required
                autocomplete="current-password"
              />
            </label>

            <button
              type="submit"
              class="btn btn-primary submit-btn"
              [disabled]="submitting() || (mode() === 'register' && regClosed())"
            >
              @if (submitting()) {
                <span>Please wait...</span>
              } @else {
                <span>{{ mode() === 'login' ? 'Sign in' : 'Create account' }}</span>
                <span class="material-symbols-outlined">arrow_forward</span>
              }
            </button>
          </form>

          <footer class="card-foot muted">
            @if (mode() === 'login') {
              Need a local workspace?
              <a routerLink="/register" class="accent-link">Create account</a>
            } @else {
              Already have an account?
              <a routerLink="/login" class="accent-link">Sign in</a>
              @if (maxUsers() > 0 && !regClosed()) {
                <span class="mono cap-note">· {{ currentUsers() }}/{{ maxUsers() }} accounts used</span>
              }
            }
          </footer>
        </div>
      </section>
    </div>
  `,
  styles: `
    .auth-layout {
      min-height: 100vh;
      display: grid;
      grid-template-columns: 1.05fr 0.95fr;
      background: var(--q-bg-base);
    }
    @media (max-width: 900px) {
      .auth-layout { grid-template-columns: 1fr; }
      .auth-hero { display: none; }
    }
    .auth-hero {
      background: var(--q-bg-surface);
      border-right: 1px solid var(--q-border);
      padding: 40px 48px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .hero-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
    }
    .hero-logo { height: 34px; width: auto; }
    .dot {
      width: 6px; height: 6px; border-radius: 9999px;
      background: var(--q-primary);
    }
    .hero-body {
      max-width: 480px;
      display: flex;
      flex-direction: column;
      gap: 20px;
    }
    .hero-body h1 { font-size: 36px; line-height: 44px; letter-spacing: -0.03em; }
    .hero-lead { font-size: 15px; line-height: 24px; margin: 0; }
    .pill-row { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 8px; }
    .stat-pill {
      background: var(--q-bg-elevated);
      border: 1px solid var(--q-border);
      border-radius: var(--q-radius-md);
      padding: 12px 16px;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .stat-val { font-size: 14px; font-weight: 500; color: var(--q-text-primary); }
    .stat-lbl { font-size: 12px; }
    .hero-foot { display: flex; align-items: center; justify-content: space-between; font-size: 12px; }
    .auth-form-pane {
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 32px 24px;
    }
    .auth-card {
      width: 100%;
      max-width: 420px;
      padding: 28px;
      display: flex;
      flex-direction: column;
      gap: 20px;
    }
    .tab-bar {
      display: grid;
      grid-template-columns: 1fr 1fr;
      background: var(--q-bg-base);
      border: 1px solid var(--q-border);
      border-radius: var(--q-radius-md);
      padding: 3px;
      gap: 3px;
    }
    .tab-link {
      text-align: center;
      padding: 7px 10px;
      border-radius: var(--q-radius);
      font-size: 13px;
      font-weight: 500;
      color: var(--q-text-muted);
      transition: background-color 120ms ease-out, color 120ms ease-out;
    }
    .tab-link.active {
      background: var(--q-bg-elevated);
      color: var(--q-text-primary);
    }
    .card-head { display: flex; flex-direction: column; gap: 4px; }
    .card-head h2 { font-size: 22px; }
    .card-head p { margin: 0; font-size: 13px; }
    .form-stack { display: flex; flex-direction: column; gap: 14px; }
    .submit-btn { width: 100%; margin-top: 4px; padding: 10px 14px; }
    .card-foot { text-align: center; font-size: 13px; }
    .accent-link { color: var(--q-primary); font-weight: 500; margin-left: 4px; }
    .cap-note { display: inline-block; margin-left: 6px; font-size: 11px; }
  `,
})
export class AuthPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly currentUser = inject(CurrentUserService);
  readonly theme = inject(ThemeService);

  readonly mode = signal<'login' | 'register'>('login');
  readonly logoSrc = computed(() =>
    this.theme.theme() === 'light'
      ? '/assets/brand/quillion-logo-light-bg.svg'
      : '/assets/brand/quillion-logo-dark-bg.svg',
  );

  displayName = '';
  email = '';
  password = '';

  readonly submitting = signal(false);
  readonly errorMsg = signal<string | null>(null);
  readonly regClosed = signal(false);
  readonly currentUsers = signal(0);
  readonly maxUsers = signal(10);

  ngOnInit(): void {
    const initialMode = this.route.snapshot.data['mode'] === 'register' ? 'register' : 'login';
    this.mode.set(initialMode);
    if (initialMode === 'register') {
      void this.loadRegistrationStatus();
    }
  }

  private async loadRegistrationStatus(): Promise<void> {
    try {
      const res = await fetch('/api/auth/registration-status');
      if (!res.ok) return;
      const data = (await res.json()) as {
        registration_open: boolean;
        max_users: number;
        current_users: number;
      };
      this.regClosed.set(!data.registration_open);
      this.maxUsers.set(data.max_users);
      this.currentUsers.set(data.current_users);
    } catch {
      // Ignore silent status fetch failures
    }
  }

  async submit(): Promise<void> {
    this.errorMsg.set(null);
    this.submitting.set(true);
    try {
      if (this.mode() === 'register') {
        await this.auth.register(this.displayName.trim(), this.email.trim(), this.password);
      } else {
        await this.auth.login(this.email.trim(), this.password);
      }
      await this.currentUser.load();
      await this.router.navigateByUrl('/chat');
    } catch (err) {
      this.errorMsg.set(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      this.submitting.set(false);
    }
  }
}
