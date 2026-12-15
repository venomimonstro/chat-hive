const pane=document.querySelector('main');
const clear=()=>pane.replaceChildren();
const retry=()=>location.reload();
document.querySelector('button').onclick=retry;
addEventListener('online',retry);
addEventListener('pagehide',clear);
addEventListener('storage',e=>{if(e.key==='hive:session-boundary')clear()});
async function display(){
 const raw=sessionStorage.getItem('hive.vault.key');
 const k=JSON.parse(raw),entry=JSON.parse(sessionStorage.getItem('hive.vault.recent'));
 if(!entry||!k)return;
 const key=await crypto.subtle.importKey('raw',new Uint8Array(k.bytes),'AES-GCM',false,['decrypt']);
 const data=await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(entry.iv),additionalData:new TextEncoder().encode('hive.vault.recent')},key,Uint8Array.from(atob(entry.data),c=>c.charCodeAt(0)));
 const {chat,until,recent}=JSON.parse(new TextDecoder().decode(data));
 if(until<=Date.now()||chat!==new URL(location.href).searchParams.get('chat')||k.boundary!==localStorage.getItem('hive:session-boundary'))return;
 for(const m of recent){
   const el=document.createElement('article');
   if(m.mine)el.className='mine';
   el.textContent=m.body.startsWith('file:')?'Вложение доступно при подключении':m.body;
   const time=document.createElement('small');
   time.textContent=new Date(m.at).toLocaleString('ru');
   el.append(time);pane.append(el);
 }
 setTimeout(clear,until-Date.now());
 scrollTo(0,document.body.scrollHeight);
}
display().catch(clear);
