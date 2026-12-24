import { Injectable, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class ThemeService {
  readonly theme = signal<'dark' | 'light'>('dark');

  constructor() {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('quillion-theme') : null;
    const initial: 'dark' | 'light' = saved === 'light' ? 'light' : 'dark';
    this.apply(initial);
  }

  toggle(): void {
    this.apply(this.theme() === 'dark' ? 'light' : 'dark');
  }

  apply(next: 'dark' | 'light'): void {
    this.theme.set(next);
    if (typeof document !== 'undefined') {
      if (next === 'light') {
        document.documentElement.setAttribute('data-theme', 'light');
      } else {
        document.documentElement.removeAttribute('data-theme');
      }
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('quillion-theme', next);
    }
  }
}
