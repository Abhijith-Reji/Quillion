// Quillion — Minimal privacy-safe Service Worker for PWA installability.
// Intentionally does NOT cache API responses, documents, PDFs, or auth tokens.

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  // Always go straight to the LAN server; never store private data in Cache Storage
  event.respondWith(fetch(event.request));
});
