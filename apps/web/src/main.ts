import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';

bootstrapApplication(App, appConfig)
  .then(() => {
    // Register minimal PWA service worker on trusted HTTPS origins (skip inside Electron shell)
    const isDesktopShell = Boolean((globalThis as { quillionDesktop?: unknown }).quillionDesktop);
    if (!isDesktopShell && 'serviceWorker' in navigator && window.isSecureContext) {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
        // Ignore registration errors when using an untrusted self-signed cert
      });
    }
  })
  .catch((err) => console.error(err));
