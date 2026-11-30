// Solo guarda la pantalla sin datos. Las API, fotos, PIN y tokens nunca se cachean.
const CACHE = 'xecador-pantalla-v1';
const PAGINA = '/checador';
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.add(new Request(PAGINA, { cache: 'reload' }))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('xecador-pantalla-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || event.request.mode !== 'navigate'
      || !['/checador', '/checador.html'].includes(url.pathname)) return;
  event.respondWith(fetch(event.request).then(async response => {
    if (response.ok && response.headers.get('content-type')?.includes('text/html')) {
      const cache = await caches.open(CACHE);
      await cache.put(PAGINA, response.clone());
    }
    return response;
  }).catch(() => caches.match(PAGINA)));
});
