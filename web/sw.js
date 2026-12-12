// Çevrimdışı destek: uygulamanın kendi dosyaları telefonda saklanır, AlbumLog internetsiz de açılır.
// Google'daki sunucuya giden istekler asla saklanmaz (doğrudan ağa gider).
// Dosyalar değişince CACHE adındaki sürümü artır.
const CACHE = 'albumlog-v10';
const SHELL = [
  './', 'index.html', 'style.css', 'api.js', 'app.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'apple-touch-icon.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Aynı sitedeki GET istekleri: önce ağ (güncellemeler hemen görünsün), olmazsa önbellek.
// cache: 'no-cache' → tarayıcının kendi önbelleği (GitHub Pages 10 dk tutar) yerine sunucuya sorar.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
