'use client';
import type {InstallEvent} from './DevicePush';
import {useEffect} from 'react';
import {enablePush,pushAvailable} from '../lib/push';
import {getCurrentSession} from '../lib/api';
export function PWARegister(){
 useEffect(()=>{
  if(!('serviceWorker' in navigator))return;
  let gone=false;
  const install=(event:Event)=>{event.preventDefault();(window as Window & {aiosayInstallPrompt?:InstallEvent}).aiosayInstallPrompt=event as InstallEvent};
  window.addEventListener('beforeinstallprompt',install);
  async function register(){try{
   const reg=await navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'});
   await navigator.serviceWorker.ready;if(gone)return;
   const session=await getCurrentSession();if(gone)return;
   if(session){reg.active?.postMessage({type:'account',user_id:session.user_id});
    if(pushAvailable()&&Notification.permission==='granted')await enablePush(false);
   }else reg.active?.postMessage({type:'reset'});
  }catch{}}
  void register();return()=>{gone=true;window.removeEventListener('beforeinstallprompt',install)};
 },[]);return null;
}
