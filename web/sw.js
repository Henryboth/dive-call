// Offline support: the page and icons are cached on install; the forecast is fetched fresh
// when online and the last good copy is kept for when you're not.
const CACHE = 'dive-call-v1';
const SHELL = ['./', 'index.html', 'app.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png'];
const DATA = 'data/ratings.json';

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Forecast: network first, fall back to the last saved copy
  if (url.origin === location.origin && url.pathname.endsWith('/' + DATA)) {
    e.respondWith(fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(new URL(DATA, self.registration.scope), copy)); }
      return res;
    }).catch(() => caches.match(new URL(DATA, self.registration.scope))));
    return;
  }

  // Google Fonts: cache first, they never change
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
      const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); return res;
    })));
    return;
  }

  // The page itself: serve the cached copy straight away and refresh it in the background
  if (url.origin === location.origin) {
    const key = req.mode === 'navigate' ? new URL('./', self.registration.scope) : req;
    e.respondWith(caches.match(key).then(hit => {
      const net = fetch(req).then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(key, copy)); }
        return res;
      });
      if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
      return net;
    }));
  }
});
