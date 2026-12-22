'use client';
import {useEffect,useRef,useState} from 'react';
import {Avatar,Button} from './ui';
import {getCurrentSession,getProfile,ensureDirectChat} from '../lib/api';
import {ProfileShare} from './ProfileShare';
type Preview={username:string;name:string};
const API_BASE=process.env.NEXT_PUBLIC_API_BASE_URL??'';
export function ContactPreview({username}:{username:string}){
 const [person,setPerson]=useState<Preview>(),[error,setError]=useState(''),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false);
 const started=useRef(false);
 async function message(allowLogin=true){
  if(started.current)return;started.current=true;setBusy(true);setError('');
  try{
   const session=await getCurrentSession();
   if(!session){if(allowLogin)location.assign('/login?next='+encodeURIComponent('/u/'+username+'?write=1'));return}
   const mine=await getProfile();
   if(!mine.completed){sessionStorage.setItem('chat:return-to','/u/'+username+'?write=1');location.assign('/onboarding');return}
   if(mine.username===username){location.assign('/me');return}
   const chat=await ensureDirectChat(username);location.assign('/?chat='+encodeURIComponent(chat.chat_id));
  }catch(e){setError(e instanceof Error?e.message:'Не удалось открыть диалог')}
  finally{started.current=false;setBusy(false)}
 }
 useEffect(()=>{
  let live=true;setLoading(true);setPerson(undefined);setError('');
  fetch(API_BASE+'/api/v1/contacts/profile/'+encodeURIComponent(username),{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(10000)})
   .then(async r=>{if(!r.ok)throw Error(r.status===404?'Пользователь не найден':'Профиль временно недоступен');return r.json() as Promise<Preview>})
   .then(p=>{if(live){setPerson(p);if(new URLSearchParams(location.search).get('write')==='1'){history.replaceState(null,'',location.pathname);void message(false)}}})
   .catch(e=>{if(live)setError(e.message)}).finally(()=>{if(live)setLoading(false)});
  return()=>{live=false};
 },[username]);
 return <main className="contactLanding"><header><a href="/">AIOSAY</a><a href="/login">Войти</a></header>
 <section className="contactCard">
  {loading?<p role="status">Открываем профиль…</p>:person?<><Avatar name={person.name} size="lg"/><h1>{person.name}</h1><p>@{person.username}</p>
   <Button fullWidth onClick={()=>void message()} disabled={busy}>{busy?'Открываем чат…':'Написать сообщение'}</Button>
   <ProfileShare username={person.username}/><a href="/contacts">Найти других друзей</a></>:<><h1>Профиль недоступен</h1><a href="/">Открыть AIOSAY</a></>}
  {error&&<p role="alert">{error}</p>}
 </section></main>
}
