// Solo guarda la pantalla sin datos. Las API, fotos, PIN y tokens nunca se cachean.
const CACHE = 'xecador-pantalla-v2';
const PAGINA = '/checador';
const RECURSO='/checador-ausencias.js';
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll([PAGINA,RECURSO].map(url=>new Request(url,{cache:'reload'})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('xecador-pantalla-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  const navegacion=event.request.mode==='navigate' && ['/checador','/checador.html'].includes(url.pathname);
  const recurso=event.request.method==='GET' && url.pathname===RECURSO;
  if(url.origin!==self.location.origin || (!navegacion&&!recurso))return;
  const clave=navegacion?PAGINA:RECURSO;
  event.respondWith(fetch(event.request).then(async response => {
    if (response.ok && (recurso || response.headers.get('content-type')?.includes('text/html'))) {
      const cache = await caches.open(CACHE);
      await cache.put(clave, response.clone());
    }
    return response;
  }).catch(() => caches.match(clave)));
});
