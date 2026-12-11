// Offline werking: de app-bestanden worden bewaard op het toestel.
// Netwerk eerst (zodat een nieuwe versie meteen geladen wordt), anders uit de cache.
const CACHE = 'boss-service-v16';
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'css/app.css', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png','assets/boss-logo-wit.png',
  'js/util.js', 'js/db.js', 'js/sync.js', 'js/signature.js', 'js/fotos.js', 'js/print.js', 'js/import.js', 'js/werkbon.js', 'js/insights.js', 'js/mail.js', 'js/extern.js', 'js/tijdlijn.js', 'js/xlsx.js', 'js/klantinfo.js', 'js/opvolging.js', 'js/klanten.js', 'js/app.js', 'insights/insights.html'];

self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  // Own files: always ask the server whether there is a newer version (the host lets the browser keep files for
  // 10 minutes, so without this a fresh update can stay invisible for a while)
  const eigen = new URL(e.request.url).origin === location.origin;
  e.respondWith(fetch(eigen ? new Request(e.request, { cache: 'no-cache' }) : e.request).then(res => {
    if (res.ok && new URL(e.request.url).origin === location.origin) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});
