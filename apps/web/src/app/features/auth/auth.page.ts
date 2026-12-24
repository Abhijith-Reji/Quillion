import { Location } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { CurrentUserService } from '../../core/user/current-user.service';

@Component({
  selector: 'app-auth-page',
  imports: [FormsModule],
  templateUrl: './auth.page.html',
  styleUrl: './auth.page.scss',
})
export class AuthPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly auth = inject(AuthService);
  private readonly currentUser = inject(CurrentUserService);

  readonly mode = signal<'login' | 'register'>('login');
  readonly hasSwitched = signal(false);

  displayName = '';
  email = '';
  password = '';

  readonly submitting = signal(false);
  readonly errorMsg = signal<string | null>(null);
  readonly idleNotice = signal(false);
  readonly regClosed = signal(false);
  readonly currentUsers = signal(0);
  readonly maxUsers = signal(10);

  ngOnInit(): void {
    const initialMode = this.route.snapshot.data['mode'] === 'register' ? 'register' : 'login';
    this.mode.set(initialMode);
    if (initialMode === 'login' && this.route.snapshot.queryParamMap.get('reason') === 'idle') {
      this.idleNotice.set(true);
    }
    if (initialMode === 'register') {
      void this.loadRegistrationStatus();
    }
  }

  switchMode(next: 'login' | 'register', event?: Event): void {
    event?.preventDefault();
    if (this.mode() === next) return;
    this.hasSwitched.set(true);
    this.mode.set(next);
    this.errorMsg.set(null);
    this.idleNotice.set(false);
    this.location.replaceState(next === 'register' ? '/register' : '/login');
    if (next === 'register') {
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
      // Silent status check failure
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
