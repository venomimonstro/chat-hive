const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
function worker(){
 const handlers={},notes=[];let value,badges=0,opened;
 const state=()=>JSON.parse(JSON.stringify(value));
 const db={objectStoreNames:{contains:()=>true},close(){},transaction(){const tx={};const store={get(){const q={};queueMicrotask(()=>{q.result=value&&state();q.onsuccess();queueMicrotask(()=>tx.oncomplete())});return q},put(v){value=JSON.parse(JSON.stringify(v))}};tx.objectStore=()=>store;return tx}};
 const indexedDB={open(){const q={};queueMicrotask(()=>{q.result=db;q.onsuccess()});return q}};
 const self={location:{origin:'https://aiosay.test'},navigator:{async setAppBadge(n){badges=n},async clearAppBadge(){badges=0}},
  addEventListener(type,fn){handlers[type]=fn},
  registration:{async getNotifications(opts){return notes.filter(n=>!n.closed&&(!opts?.tag||n.tag===opts.tag))},async showNotification(title,opts){assert.equal(title,'AIOSAY');assert.equal(opts.body,'Новое сообщение');notes.push({...opts,close(){this.closed=true}})}},
  clients:{async matchAll(){return []},async openWindow(path){opened=path}}};
 vm.runInNewContext(fs.readFileSync('public/sw.js','utf8'),{self,indexedDB,URL,caches:{},Promise});
 async function event(type,data){let promise;const e={data:type==='push'?{json:()=>data}:data,notification:data,waitUntil(p){promise=p}};handlers[type](e);await promise}
 return {event,notes,state,badges:()=>badges,opened:()=>opened};
}
const user='11111111-1111-4111-8111-111111111111',chat='22222222-2222-4222-8222-222222222222';
const msg=sequence=>({type:'message',user_id:user,chat_id:chat,sequence});
test('push groups per chat, hides text, prevents stale replacement, closes on read and rejects late push',async()=>{
 const w=worker();await w.event('message',{type:'account',user_id:user});
 await w.event('push',msg(2));assert.equal(w.notes.length,1);
 await w.event('push',msg(1));assert.equal(w.notes.length,1);
 await w.event('message',{type:'read',user_id:'other',chat_id:chat,sequence:2});assert.equal(w.notes[0].closed,undefined);
 await w.event('message',{type:'read',user_id:user,chat_id:chat,sequence:2});assert.equal(w.notes[0].closed,true);
 await w.event('push',msg(2));assert.equal(w.notes.length,1);
 await w.event('push',msg(3));assert.equal(w.notes.length,2);
 await w.event('notificationclick',w.notes[1]);assert.equal(w.opened(),'/?chat='+chat);
});
test('account changes discard previous notifications and reject old account delivery',async()=>{
 const w=worker();await w.event('message',{type:'account',user_id:user});await w.event('push',msg(1));
 await w.event('message',{type:'account',user_id:'33333333-3333-4333-8333-333333333333'});assert.equal(w.notes[0].closed,true);
 await w.event('push',msg(2));assert.equal(w.notes.length,1);
 await w.event('message',{type:'reset'});assert.equal(w.state().user_id,'');
});
