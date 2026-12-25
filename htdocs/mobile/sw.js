// SteerKA PWA: держит оболочку страницы, чтобы приложение открывалось и при медленном роутере.
// Сначала сеть, кэш — только запасной вариант. Запросы к роутеру (/ubus) не трогает.
const CACHE = 'steer-ui-mobile-@STEER_ASSET_VERSION@';
const SHELL = ['/mobile/', '/mobile/manifest.webmanifest', '/mobile/icon-192.png',
  '/luci-static/resources/steer-ui/app.js?v=@STEER_ASSET_VERSION@', '/luci-static/resources/steer-ui/app.css?v=@STEER_ASSET_VERSION@'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('steer-ui-mobile-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !SHELL.includes(u.pathname + u.search)) return;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request)));
});
