'use client';
import {useEffect,useState} from 'react';
import {getCurrentSession} from '../lib/api';
import {loginWithPasskey} from '../lib/passkeys';
export function AdminEntry(){
 const [visible,show]=useState(false),[busy,wait]=useState(false),[error,fail]=useState('');
 useEffect(()=>{
  let active=true;
  async function check(){try{const s=await getCurrentSession();if(active)show(!!s?.admin_entry)}catch{if(active)show(false)}}
  void check();
  window.addEventListener('chat:auth-changed',check);
  return()=>{active=false;window.removeEventListener('chat:auth-changed',check)};
 },[]);
 if(!visible)return null;
 return <div className="adminEntry">
  <button disabled={busy} onClick={async()=>{
   wait(true);fail('');
   try{
    const session=await getCurrentSession();
    if(session?.admin_password_login){
     if(session.auth_method!=='password'&&session.auth_method!=='passkey'){
      location.assign('/login?next=/admin/integrations');return;
     }
    }else if(session?.auth_method!=='passkey')await loginWithPasskey();
    location.assign('/admin/integrations');
   }catch{fail('Вход не подтверждён. Войдите заново подходящим способом.')}
   finally{wait(false)}
  }}>{busy?'Вход…':'Админка'}</button>
  {error&&<p role="alert">{error} <a href="/settings/security">Открыть настройки</a></p>}
 </div>
}
