const V = 'kotoba-3', AUDIO = 'kotoba-audio-1', FILES = ['./', 'index.html', 'kana.js', 'anki.js', 'core2000.json', 'audio.json', 'app.js', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('kotoba-') && x !== V && x !== AUDIO).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || (u.origin !== location.origin && u.host !== 'cdn.jsdelivr.net')) return;
  if (/\/audio\/\d+\.bin$/.test(u.pathname)) {   // opnames veranderen niet: één keer downloaden
    e.respondWith(caches.open(AUDIO).then(async c => { const m = await c.match(e.request); if (m) return m; const r = await fetch(e.request); if (r.ok) c.put(e.request, r.clone()); return r; }));
    return;
  }
  // Eerst het net (zo krijg je updates), anders de opgeslagen versie
  e.respondWith(caches.open(V).then(async c => {
    try { const r = await fetch(e.request); if (r.ok) c.put(e.request, r.clone()); return r; }
    catch (err) { const r = await c.match(e.request, { ignoreSearch: true }); if (r) return r; throw err; }
  }));
});
