// Service worker: makes the site installable and lets it open offline with the last copy.
// Network first, always: online visitors get fresh weekly data; the cache is only a fallback.
const CACHE = 'hbo-max-bg-v1';
// Cached by path, without the ?v= build stamp, so each file has one copy.
const SHELL = ['./', 'style.css', 'app.js', 'data.json', 'tmdb-logo.svg', 'favicon.png'];
const keyOf = url => { const u = new URL(url, self.registration.scope); return u.origin + u.pathname; };

self.addEventListener('install', e => e.waitUntil((async () => {
  try {
    const cache = await caches.open(CACHE);
    await Promise.all(SHELL.map(async p => {
      const res = await fetch(p, { cache: 'no-cache' });
      if (res.status === 200) await cache.put(keyOf(p), res);
    }));
  } catch (_) { /* offline copy is optional */ }
  await self.skipWaiting();
})()));

self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim())));

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.registration.scope)) return;
  if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') return;
  const key = keyOf(req.url);
  e.respondWith(fetch(req).then(res => {
    if (res.status === 200 && res.type === 'basic') {
      const copy = res.clone();
      e.waitUntil(caches.open(CACHE).then(c => c.put(key, copy)).catch(() => {}));
    }
    return res;
  }, async err => {
    try {
      const hit = await caches.match(key);
      if (hit) return hit;
    } catch (_) {}
    throw err;
  }));
});
