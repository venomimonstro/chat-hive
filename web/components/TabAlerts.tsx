'use client';
import {useEffect,useRef,useState} from 'react';
import type {ChatSummary} from '../lib/api';

// No message content or sender names are copied to the OS notification centre.
export function TabAlerts({chats,scope,visible,userId}:{chats:ChatSummary[];scope:string;visible:boolean;userId:string}){
 const [enabled,toggle]=useState(false),[note,status]=useState('');
 const previous=useRef(new Map<string,number>());
 useEffect(()=>{previous.current.clear();toggle(false);status('')},[scope]);
 useEffect(()=>{
 const ids=previous.current;
 let changed:ChatSummary|undefined;
 for(const c of chats){
 const seq=c.last_message?.sequence||0;
 if(ids.has(c.chat_id)&&seq>ids.get(c.chat_id)!&&c.unread_count>0&&!c.request_pending&&!c.last_message?.deleted_at)changed=c;
 ids.set(c.chat_id,Math.max(seq,ids.get(c.chat_id)||0));
 }
 if(!changed||!enabled||!document.hidden||!scope||Notification.permission!=='granted')return;
 const opts={body:'Новое сообщение',tag:'aiosay:'+changed.chat_id,data:{type:'message',user_id:userId,chat_id:changed.chat_id,sequence:changed.last_message?.sequence||0},icon:'/pwa-192.png'};
 async function notify(){
 const reg=await navigator.serviceWorker?.getRegistration();
 if(reg)await reg.showNotification('AIOSAY',opts);
 else new Notification('AIOSAY',opts);
 }
 void notify().catch(()=>status('Браузер не разрешил уведомление'));
 },[chats,enabled,scope,userId]);
 if(!visible)return null;
 return <button onClick={async()=>{
 if(enabled){toggle(false);return}
 try{
 if(!('Notification' in window)||await Notification.requestPermission()!=='granted')throw Error();
 status('');toggle(true)
 }catch{status('Уведомления недоступны')}
 }}>{note||(enabled?'Отключить уведомления':'Уведомлять в этой вкладке')}</button>
}
