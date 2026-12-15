// Per-tab ciphertext only. The session boundary invalidates all pending writes.
const prefix='hive.vault.';
const revisions=new Map<string,number>();
const encoder=new TextEncoder();
function keyFor(scope:string){
 const old=JSON.parse(sessionStorage.getItem(prefix+'key')||'null');
 if(old?.scope===scope)return old;
 for(const name of Object.keys(sessionStorage))if(name.startsWith(prefix))sessionStorage.removeItem(name);
 const key={scope,bytes:Array.from(crypto.getRandomValues(new Uint8Array(32))),boundary:localStorage.getItem('hive:session-boundary')};
 sessionStorage.setItem(prefix+'key',JSON.stringify(key));
 return key;
}
async function importKey(bytes:number[]){
 return crypto.subtle.importKey('raw',new Uint8Array(bytes),'AES-GCM',false,['encrypt','decrypt']);
}
export async function savePrivate(scope:string,name:string,value:string){
 if(!scope)return;
 const id=prefix+name;
 const revision=(revisions.get(id)||0)+1;
 revisions.set(id,revision);
 try{
   if(!value){sessionStorage.removeItem(id);return}
   const owner=keyFor(scope);
   const iv=crypto.getRandomValues(new Uint8Array(12));
   const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(id)},await importKey(owner.bytes),encoder.encode(value));
   if(revisions.get(id)!==revision||sessionStorage.getItem(prefix+'key')!==JSON.stringify(owner))return;
   const bytes=new Uint8Array(data);
   let raw='';
   for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
   sessionStorage.setItem(id,JSON.stringify({iv:Array.from(iv),data:btoa(raw)}));
 }catch{ /* Storage may be disabled or full. Never fall back to plaintext. */ }
}
export async function readPrivate(scope:string,name:string){
 try{
   if(!scope)return '';
   const owner=keyFor(scope),id=prefix+name;
   const entry=JSON.parse(sessionStorage.getItem(id)||'null');
   if(!entry)return '';
   const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(entry.iv),additionalData:encoder.encode(id)},await importKey(owner.bytes),Uint8Array.from(atob(entry.data),c=>c.charCodeAt(0)));
   return sessionStorage.getItem(prefix+'key')===JSON.stringify(owner)?new TextDecoder().decode(plain):'';
 }catch{return ''}
}
