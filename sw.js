importScripts('./push-config.js');
const CACHE = 'nazzim-waqtak-v29';
const APP_SHELL = [
  './', './index.html', './style.css?v=29', './app.js?v=29', './manifest.webmanifest',
  './fonts/amiri-arabic-400-normal.woff2', './fonts/amiri-arabic-700-normal.woff2', './fonts/amiri-latin-400-normal.woff2', './fonts/amiri-latin-700-normal.woff2',
  './vendor/react.production.min.js', './vendor/firebase-app-compat.js', './vendor/firebase-auth-compat.js', './vendor/firebase-firestore-compat.js', './firebase-config.js', './cloud-sync.js', './vendor/react-dom.production.min.js',
  './push-config.js', './icon-192.png', './icon-512.png', './icon-maskable-192.png', './icon-maskable-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const client of list) if ('focus' in client) return client.focus();
    if (clients.openWindow) return clients.openWindow('./');
  }));
});
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  if (!sameOrigin) return; // never cache external API calls (Telegram, counter...)
  event.respondWith(
    caches.match(req, { ignoreSearch: false }).then(cached => cached || fetch(req).then(res => {
      if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => req.mode === 'navigate' ? caches.match('./index.html') : undefined))
  );
});

const hashEp = async ep => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ep)))].map(x => x.toString(16).padStart(2, '0')).join('').slice(0, 32);
self.addEventListener('push', event => event.waitUntil((async () => {
  let list = [];
  try {
    const c = self.NAZZIM_PUSH || {}, sub = await self.registration.pushManager.getSubscription();
    if (c.api && sub) list = await (await fetch(c.api + '/pending?e=' + await hashEp(sub.endpoint))).json();
  } catch {}
  if (!list.length) list = [{ id: 'g', title: 'نظّم وقتك', body: 'عندك تذكير' }];
  await Promise.all(list.map(n => self.registration.showNotification(n.title, { body: n.body, tag: n.id, icon: './icon-192.png', badge: './icon-192.png', dir: 'rtl', lang: 'ar' })));
})()));
