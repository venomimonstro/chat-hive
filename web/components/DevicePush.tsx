'use client';
import {useEffect,useState} from 'react';
import {enablePush,disablePush,pushAvailable} from '../lib/push';
export type InstallEvent=Event & {prompt:()=>Promise<void>;userChoice:Promise<{outcome:string}>};
export function DevicePush(){
 const [busy,wait]=useState(false),[text,note]=useState(''),[install,setInstall]=useState<InstallEvent>(),[installed,setInstalled]=useState(false);
 useEffect(()=>{
  setInstalled(matchMedia('(display-mode: standalone)').matches);
  setInstall((window as Window & {aiosayInstallPrompt?:InstallEvent}).aiosayInstallPrompt);
  const ready=(e:Event)=>{e.preventDefault();setInstall(e as InstallEvent)};
  const done=()=>{setInstalled(true);setInstall(undefined)};
  window.addEventListener('beforeinstallprompt',ready);window.addEventListener('appinstalled',done);
  if(pushAvailable())note(Notification.permission==='denied'?'Уведомления запрещены. Разрешите их в настройках браузера.':Notification.permission==='granted'?'Разрешение выдано. Нажмите «Включить», чтобы подключить этот аккаунт.':'');
  return()=>{window.removeEventListener('beforeinstallprompt',ready);window.removeEventListener('appinstalled',done)};
 },[]);
 async function change(on:boolean){wait(true);try{if(on)await enablePush();else await disablePush();note(on?'Уведомления включены на этом устройстве':'Уведомления отключены')}catch(e){note(e instanceof Error?e.message:'Проверьте разрешения браузера')}finally{wait(false)}}
 return <section><h2>AIOSAY на телефоне</h2>
 <p>{installed?'Приложение установлено.':'Добавьте AIOSAY на главный экран. На iPhone: Safari → «Поделиться» → «На экран Домой», затем откройте приложение с его значка.'}</p>
 {install&&!installed&&<button className="uiButton uiButton--primary" onClick={async()=>{await install.prompt();await install.userChoice;setInstall(undefined)}}>Установить AIOSAY</button>}
 <h3>Уведомления о сообщениях</h3><p>Разрешите уведомления на каждом устройстве. Текст переписки скрыт. После прочтения в этом приложении уведомление о чате удаляется.</p>
 <button className="uiButton uiButton--primary" disabled={busy} onClick={()=>change(true)}>Включить</button>{' '}
 <button className="uiButton" disabled={busy} onClick={()=>change(false)}>Отключить</button><p role="status">{text}</p></section>
}
