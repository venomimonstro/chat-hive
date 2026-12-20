// Static assets only: never persist authenticated navigations or user data.
const CACHE_NAME = 'chat-static-v7';
const ASSETS = ['/icon.svg','/pwa-192.png','/pwa-512.png', '/manifest.webmanifest','/offline.html','/offline.js'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.allSettled(ASSETS.map(asset => cache.add(asset))))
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
    event.respondWith(fetch(request).then(response=>{if(response.status>=500)throw Error('upstream unavailable');return response}).catch(async()=>{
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

// Store only account scope and bounded read cursors, never tokens or message text.
function stateDB(){return new Promise((resolve,reject)=>{const q=indexedDB.open('aiosay-notifications',1);q.onupgradeneeded=()=>q.result.createObjectStore('state');q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)})}
async function state(change){const db=await stateDB();try{return await new Promise((resolve,reject)=>{const tx=db.transaction('state',change?'readwrite':'readonly'),s=tx.objectStore('state');let value;const q=s.get('current');q.onsuccess=()=>{value=q.result||{user_id:'',reads:{}};if(change){value=change(value);s.put(value,'current')}};tx.oncomplete=()=>resolve(value);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error)})}finally{db.close()}}
let work=Promise.resolve();
function serial(action){work=work.catch(()=>{}).then(action);return work}
async function closeMatching(test){for(const n of await self.registration.getNotifications())if(test(n))n.close()}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
self.addEventListener('message',event=>{
 const d=event.data||{};
 event.waitUntil(serial(async()=>{
  if(d.type==='account'||d.type==='reset'){
   const user=d.type==='reset'?'':String(d.user_id||'');
   const before=await state();
   if(before.user_id!==user||d.type==='reset'){
    await state(()=>({user_id:user,reads:{}}));await closeMatching(()=>true);
   }
  }else if(d.type==='read'&&uuid.test(d.chat_id)&&Number.isSafeInteger(d.sequence)&&d.sequence>=0){
   const before=await state();if(!d.user_id||before.user_id!==d.user_id)return;
   await state(s=>{s.reads[d.chat_id]=Math.max(s.reads[d.chat_id]||0,d.sequence);const keys=Object.keys(s.reads);if(keys.length>1000)delete s.reads[keys[0]];return s});
   await closeMatching(n=>n.data?.user_id===d.user_id&&n.data?.chat_id===d.chat_id&&n.data.sequence<=d.sequence);
  }
 }));
});
self.addEventListener('push',event=>{
 event.waitUntil(serial(async()=>{
  let d;try{d=event.data.json()}catch{return}
  if(d.type!=='message'||!uuid.test(d.chat_id)||!uuid.test(d.user_id)||!Number.isSafeInteger(d.sequence)||d.sequence<1)return;
  const s=await state().catch(()=>null);
  if(!s)return; // Never expose another account's notification when scope is unavailable.
  if(s.user_id!==d.user_id||(s.reads[d.chat_id]||0)>=d.sequence)return;
  // An out-of-order delivery must never replace a newer notification.
  const tag='aiosay:'+d.chat_id;
  const old=await self.registration.getNotifications({tag}).catch(()=>[]);
  if(old.some(n=>(n.data?.sequence||0)>=d.sequence))return;
  await self.registration.showNotification('AIOSAY',{body:'Новое сообщение',tag,icon:'/pwa-192.png',badge:'/pwa-192.png',data:d});

 }));
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 event.waitUntil(serial(async()=>{
const d=event.notification.data||{},s=await state().catch(()=>({user_id:''}));
  const path=d.user_id===s.user_id&&uuid.test(d.chat_id)?'/?chat='+encodeURIComponent(d.chat_id):'/';
  const tabs=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  for(const tab of tabs){if(new URL(tab.url).origin===self.location.origin){const navigated=await tab.navigate(path).catch(()=>null);if(navigated){await navigated.focus();return}}}
  await self.clients.openWindow(path);
 }));
});
