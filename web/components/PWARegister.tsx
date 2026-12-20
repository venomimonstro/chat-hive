'use client';
import type {InstallEvent} from './DevicePush';
import {useEffect,useRef,useState} from 'react';
import {usePathname} from 'next/navigation';
import {enablePush,pushAvailable} from '../lib/push';
import {getCurrentSession} from '../lib/api';
export function PWARegister(){
 const path=usePathname();
 const [prompt,setPrompt]=useState<InstallEvent>(),[account,setAccount]=useState(''),[installed,setInstalled]=useState(false),[mobile,setMobile]=useState(false),[ios,setIOS]=useState(false),[hidden,setHidden]=useState(false),[connected,setConnected]=useState(false),[busy,setBusy]=useState(false),[note,setNote]=useState('');
 const lock=useRef(false);
 const currentAccount=useRef('');
 useEffect(()=>{
  const standalone=()=>matchMedia('(display-mode: standalone)').matches||Boolean((navigator as Navigator & {standalone?:boolean}).standalone);
  setInstalled(standalone());setMobile(matchMedia('(pointer: coarse)').matches||/Android|iPhone|iPad/i.test(navigator.userAgent));setIOS(/iPhone|iPad|iPod/i.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1));
  const install=(event:Event)=>{event.preventDefault();(window as Window & {aiosayInstallPrompt?:InstallEvent}).aiosayInstallPrompt=event as InstallEvent;setPrompt(event as InstallEvent)};
  const done=()=>{setInstalled(true);setPrompt(undefined);delete (window as Window & {aiosayInstallPrompt?:InstallEvent}).aiosayInstallPrompt};
  window.addEventListener('beforeinstallprompt',install);window.addEventListener('appinstalled',done);
  if('serviceWorker' in navigator)void navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'}).catch(()=>{});
  return()=>{window.removeEventListener('beforeinstallprompt',install);window.removeEventListener('appinstalled',done)};
 },[]);
 useEffect(()=>{
  let gone=false;
  async function sync(){try{
   const session=await getCurrentSession();if(gone)return;
   const uid=session?.user_id||'';if(currentAccount.current!==uid){currentAccount.current=uid;setConnected(false);setNote('');try{setHidden(sessionStorage.getItem('aiosay:pwa-dismiss:'+uid)==='1')}catch{setHidden(false)}}setAccount(uid);
   if(!('serviceWorker' in navigator))return;
   const reg=await Promise.race([navigator.serviceWorker.ready,new Promise<undefined>(resolve=>setTimeout(resolve,10000))]);if(gone)return;
   if(uid){reg?.active?.postMessage({type:'account',user_id:uid});
    if(pushAvailable()&&Notification.permission==='granted'&&!lock.current){lock.current=true;try{const sub=await enablePush(false);if(!gone&&currentAccount.current===uid)setConnected(Boolean(sub))}finally{lock.current=false}}
   }else{setConnected(false);reg?.active?.postMessage({type:'reset'})}
   if(uid&&pushAvailable()&&Notification.permission==='denied'){setConnected(false);setNote('Разрешите уведомления в системных настройках устройства.')}
  }catch{}}
  const resume=()=>{if(document.visibilityState==='visible')void sync()};
  void sync();window.addEventListener('focus',resume);window.addEventListener('online',resume);window.addEventListener('chat:auth-changed',resume);window.addEventListener('pageshow',resume);document.addEventListener('visibilitychange',resume);navigator.serviceWorker?.addEventListener('controllerchange',resume);
  return()=>{gone=true;window.removeEventListener('focus',resume);window.removeEventListener('online',resume);window.removeEventListener('chat:auth-changed',resume);window.removeEventListener('pageshow',resume);document.removeEventListener('visibilitychange',resume);navigator.serviceWorker?.removeEventListener('controllerchange',resume)};
 },[path]);

 async function notifications(){if(lock.current){setNote('Проверяем подписку. Повторите через несколько секунд.');return}lock.current=true;setBusy(true);try{await enablePush();setConnected(true);setNote('Уведомления подключены')}catch(e){setNote(e instanceof Error?e.message:'Не удалось подключить уведомления')}finally{lock.current=false;setBusy(false)}}
 function dismiss(){setHidden(true);try{sessionStorage.setItem('aiosay:pwa-dismiss:'+account,'1')}catch{}}
 if(!mobile||(!account&&(!ios||installed||path!=='/login'))||hidden||(installed&&connected)||path?.startsWith('/admin'))return null;
 return <aside aria-label="Установка AIOSAY" style={{position:'fixed',bottom:'calc(90px + env(safe-area-inset-bottom))',left:12,right:12,maxWidth:420,margin:'auto',zIndex:1000,maxHeight:'65dvh',overflowY:'auto',background:'var(--color-surface, #fff)',color:'var(--color-text, #172033)',border:'1px solid #dce4ef',borderRadius:20,padding:16,boxShadow:'0 8px 32px #0002'}}>
 <button aria-label="Позже" onClick={dismiss} style={{float:'right',background:'transparent',border:0,fontSize:22,color:'inherit'}}>×</button>
 <strong>AIOSAY на телефоне</strong>
 {!installed&&<p>{ios?'В Safari нажмите «Поделиться» (квадрат со стрелкой вверх) → «На экран Домой» → «Добавить». Если есть переключатель «Открывать как веб-приложение», включите его. Откройте AIOSAY с нового значка и при необходимости войдите снова.':'Установите мессенджер на главный экран для быстрого доступа.'}</p>}
 {!installed&&prompt&&<button className="uiButton uiButton--primary" onClick={async()=>{try{await prompt.prompt();const choice=await prompt.userChoice;if(choice.outcome==='accepted')setInstalled(true)}catch{}finally{setPrompt(undefined);delete (window as Window & {aiosayInstallPrompt?:InstallEvent}).aiosayInstallPrompt}}}>Установить AIOSAY</button>}
 {!installed&&!prompt&&!ios&&<p>В меню браузера выберите «Установить приложение» или «Добавить на главный экран».</p>}
 {ios&&installed&&!pushAvailable()&&<p>Для push-уведомлений требуется iOS/iPadOS 16.4 или новее и запуск с главного экрана.</p>}
 {account&&(!ios||installed)&&!connected&&<><p>Получайте сообщения, даже когда мессенджер закрыт.</p><button className="uiButton uiButton--primary" disabled={busy||!pushAvailable()} onClick={notifications}>Включить уведомления</button></>}
 <p role="status">{note}</p><button className="uiButton" onClick={dismiss}>Позже</button>
 </aside>;
}
