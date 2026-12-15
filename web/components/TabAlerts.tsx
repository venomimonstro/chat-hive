'use client';
import {useEffect,useRef,useState} from 'react';
import type {ChatSummary} from '../lib/api';

// No message content or sender names are copied to the OS notification centre.
export function TabAlerts({chats,scope,visible}:{chats:ChatSummary[];scope:string;visible:boolean}){
 const [enabled,toggle]=useState(false),[note,status]=useState('');
 const previous=useRef(new Map<string,number>());
 useEffect(()=>{previous.current.clear();toggle(false);status('')},[scope]);
 useEffect(()=>{
 const ids=previous.current;
 let changed=false;
 for(const c of chats){
 const seq=c.last_message?.sequence||0;
 if(ids.has(c.chat_id)&&seq>ids.get(c.chat_id)!&&c.unread_count>0&&!c.request_pending&&!c.last_message?.deleted_at)changed=true;
 ids.set(c.chat_id,Math.max(seq,ids.get(c.chat_id)||0));
 }
 if(!changed||!enabled||!document.hidden||!scope||Notification.permission!=='granted')return;
 const opts={body:'Есть новые сообщения',tag:'hive-unread'};
 async function notify(){
 const reg=await navigator.serviceWorker?.getRegistration();
 if(reg)await reg.showNotification('CHAT Hive',opts);
 else new Notification('CHAT Hive',opts);
 }
 void notify().catch(()=>status('Браузер не разрешил уведомление'));
 },[chats,enabled,scope]);
 if(!visible)return null;
 return <button onClick={async()=>{
 if(enabled){toggle(false);return}
 try{
 if(!('Notification' in window)||await Notification.requestPermission()!=='granted')throw Error();
 status('');toggle(true)
 }catch{status('Уведомления недоступны')}
 }}>{note||(enabled?'Отключить уведомления':'Уведомлять в этой вкладке')}</button>
}
