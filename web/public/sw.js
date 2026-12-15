// Static assets only: never persist authenticated navigations or user data.
const CACHE_NAME = 'chat-static-v4';
const ASSETS = ['/icon.svg', '/manifest.webmanifest','/offline.html','/offline.js'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('chat-') && key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

function isStaticAsset(request, url) {
  if (request.method !== 'GET' || request.mode === 'navigate' || url.origin !== self.location.origin) return false;
  return url.pathname.startsWith('/_next/static/') || ASSETS.includes(url.pathname);
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if(request.method==='GET' && request.mode==='navigate' && url.origin===self.location.origin && url.pathname==='/'){
    event.respondWith(fetch(request).catch(async()=>{
      const cache=await caches.open(CACHE_NAME);
      const shell=await cache.match('/offline.html');
      if(!shell)return Response.error();
      return new Response(shell.body,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
        'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"}});
    }));
    return;
  }
  // Let navigation use the network. Caching HTML for / or /me can leak a prior
  // account's SSR payload after sign-out or when accounts share a device.
  if (!isStaticAsset(request, url)) return;
  event.respondWith(
    caches.match(request).then((cached) => cached || fetch(request).then((response) => {
      if (response.ok && response.type === 'basic' && !response.headers.has('set-cookie') &&
          !/no-store|private/i.test(response.headers.get('cache-control') || '')) {
        const copy = response.clone();
        event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)));
      }
      return response;
    }))
  );
});

self.addEventListener('push', event => {
  event.waitUntil(self.registration.showNotification('CHAT Hive', {
    body:'Новое сообщение',tag:'hive-unread',icon:'/icon.svg'
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow('/?inbox=1'));
});
