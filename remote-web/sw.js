// SteerKA снаружи (/r/ на ноде): держит оболочку, сначала сеть. WebSocket не трогает.
// Код привязки живёт во фрагменте ссылки и сюда не попадает.
const CACHE = 'steer-ui-remote-@STEER_ASSET_VERSION@';
const SHELL = ['/r/', '/r/manifest.webmanifest', '/r/icon-192.png', '/r/boot.js?v=@STEER_ASSET_VERSION@',
  '/r/app.js?v=@STEER_ASSET_VERSION@', '/r/app.css?v=@STEER_ASSET_VERSION@', '/r/jsqr.js'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('steer-ui-remote-') && k !== CACHE).map((k) => caches.delete(k))))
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

// Push-уведомления от роутера (через ретранслятор входа). В сообщении только устройство, вид и число:
// имя роутера берётся из своей записи устройства в IndexedDB.
const TEXT = {
  core: () => 'Ядро Steer остановлено',
  core_up: () => 'Ядро Steer снова работает',
  down: (n) => n > 1 ? `Не работают выходы: ${n}` : 'Выход не работает',
  up: () => 'Все выходы снова работают',
  update: () => 'Есть обновление Steer или SteerKA',
  test: () => 'Проверка уведомлений: всё работает',
};
function label(dev) {
  return new Promise((resolve) => {
    const open = indexedDB.open('steer-remote');
    open.onerror = () => resolve('');
    open.onsuccess = () => {
      try {
        const g = open.result.transaction('devices', 'readonly').objectStore('devices').get(dev);
        g.onsuccess = () => resolve((g.result && g.result.label) || '');
        g.onerror = () => resolve('');
      } catch (_) { resolve(''); }
    };
  });
}
self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch (_) { m = {}; }
  const text = TEXT[m.k] ? TEXT[m.k](Number(m.n) || 0) : 'Событие на роутере';
  e.waitUntil(label(String(m.d || '')).then((name) => self.registration.showNotification(name || 'Роутер', {
    body: text, tag: `${m.d || ''}:${m.k === 'up' ? 'down' : m.k === 'core_up' ? 'core' : m.k || ''}`, renotify: true,
    icon: '/r/icon-192.png', badge: '/r/icon-192.png', data: { url: '/r/' },
  })));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) if ('focus' in c) return c.focus();
    return self.clients.openWindow('/r/');
  }));
});
