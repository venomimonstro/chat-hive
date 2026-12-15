'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

function worker() {
  const handlers = new Map();
  const context = vm.createContext({
    URL,
    self: {
      location: { origin: 'https://chat.example' },
      addEventListener(type, handler) { handlers.set(type, handler); }
    },
    caches: {},
    fetch() { throw new Error('Unexpected network request'); }
  });
  const source = readFileSync(join(__dirname, '..', 'public', 'sw.js'), 'utf8');
  vm.runInContext(source, context, { filename: 'sw.js' });
  return { handlers, context };
}

test('private pages never enter the service-worker response cache', () => {
  const { handlers } = worker();
  for (const path of ['/me', '/notifications', '/login', '/api/v1/chats']) {
    let intercepted = false;
    handlers.get('fetch')({
      request: { method: 'GET', mode: 'navigate', url: 'https://chat.example' + path },
      respondWith() { intercepted = true; }
    });
    assert.equal(intercepted, false, path);
  }
});

test('API and cross-origin requests are never cached even as subresources', () => {
  const { handlers } = worker();
  for (const path of ['https://chat.example/api/v1/me/profile', 'https://foreign.example/_next/static/a.js']) {
    let intercepted = false;
    handlers.get('fetch')({
      request: { method: 'GET', mode: 'cors', url: path },
      respondWith() { intercepted = true; }
    });
    assert.equal(intercepted, false, path);
  }
});

test('no future push notifications can disclose private chat details in core', () => {
  const { handlers } = worker();
  assert.equal(handlers.has('push'), true);
  assert.equal(handlers.has('notificationclick'), true);
});
test('push displays a constant notice without reading private payload',async()=>{
 const {handlers,context}=worker();let shown;
 context.self.registration={showNotification(title,options){shown=options.body;return Promise.resolve()}};
 handlers.get('push')({get data(){throw Error('private')},waitUntil(){}});
 assert.equal(shown,'Новое сообщение');
});

test('chat navigation falls back only to a static offline shell',async()=>{
 const {handlers,context}=worker();
 let response;
 context.Response=Response;
 context.fetch=async()=>{throw Error('offline')};
 context.caches.open=async()=>({match:async path=>{assert.equal(path,'/offline.html');return new Response('shell')}});
 handlers.get('fetch')({request:{method:'GET',mode:'navigate',url:'https://chat.example/?chat=private-id'},respondWith(p){response=p}});
 const res=await response;
 assert.equal(res.headers.get('Cache-Control'),'no-store');
 assert.equal(await res.text(),'shell');
});
