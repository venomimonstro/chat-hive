// The key is scoped to the current authenticated tab. Only ciphertext goes to disk.
async function vault(scope:string){
 if(!scope)throw Error();
 const stored=JSON.parse(sessionStorage.getItem('hive.photo.key')||'null');
 const bytes=stored?.scope===scope?new Uint8Array(stored.bytes):crypto.getRandomValues(new Uint8Array(32));
 sessionStorage.setItem('hive.photo.key',JSON.stringify({scope,bytes:[...bytes]}));
 const key=await crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['encrypt','decrypt']);
 const db=await new Promise<IDBDatabase>((resolve,reject)=>{
 const req=indexedDB.open('hive.photos',1);
 req.onupgradeneeded=()=>req.result.createObjectStore('photos');
 req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
 });
 return {db,key};
}
export async function localPhoto(scope:string,id:string,blob?:Blob){
 const {db,key}=await vault(scope);
 const additionalData=new TextEncoder().encode(id);
 try{
 if(blob){
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},key,await blob.arrayBuffer());
 const store=db.transaction('photos','readwrite').objectStore('photos');
 store.put({iv,data},id);
 const keys=store.getAllKeys();
 keys.onsuccess=()=>{for(const k of keys.result.filter(k=>k!==id).slice(0,Math.max(0,keys.result.length-24)))store.delete(k)};
 return;
 }
 const entry=await new Promise<{iv:Uint8Array<ArrayBuffer>;data:ArrayBuffer}|undefined>((resolve,reject)=>{
 const req=db.transaction('photos').objectStore('photos').get(id);
 req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
 });
 if(entry)return new Blob([await crypto.subtle.decrypt({name:'AES-GCM',iv:entry.iv,additionalData},key,entry.data)]);
 }finally{db.close()}
}
