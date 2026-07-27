const CACHE_NAME = 'fridger-shell-v1.0.0';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './assets/fridger-icon.svg',
  './js/app.js',
  './js/config.js',
  './js/utils.js',
  './js/validation.js',
  './js/storage.js',
  './js/camera.js',
  './js/barcode-scanner.js',
  './js/product-api.js',
  './js/expiration-scanner.js',
  './js/supabase-client.js',
  './js/sync.js',
  './js/export.js',
  './js/inventory-view.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    try {
      const response = await fetch(event.request);
      const cache = await caches.open(CACHE_NAME);
      cache.put(event.request, response.clone());
      return response;
    } catch (_error) {
      return (await caches.match(event.request)) || (await caches.match('./index.html'));
    }
  })());
});
