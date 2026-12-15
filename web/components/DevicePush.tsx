'use client';
import {useState} from 'react';
import {enablePush,disablePush} from '../lib/push';
export function DevicePush(){
 const [busy,wait]=useState(false),[text,note]=useState('');
 async function change(on:boolean){
 wait(true);try{if(on)await enablePush();else await disablePush();note(on?'Подписка на этом устройстве создана':'Уведомления отключены')}
 catch(e){note(e instanceof Error?e.message:'Проверьте разрешения браузера')}finally{wait(false)}
 }
 return <section><h2>Уведомления на устройстве</h2><p>Без текста сообщений. Для iPhone откройте сайт с домашнего экрана после добавления через «Поделиться».</p>
 <button className="uiButton uiButton--primary" disabled={busy} onClick={()=>change(true)}>Включить</button>
 <button className="uiButton" disabled={busy} onClick={()=>change(false)}>Отключить</button><p role="status">{text}</p></section>
}
