'use client';
import {useEffect,useState} from 'react';
import Link from 'next/link';
import {AppShell} from '../../components/AppShell';
import {Avatar} from '../../components/ui';
import {listChats,ChatSummary,chatTool,ensureDirectChat} from '../../lib/api';
export default function Contacts(){
 const [found,results]=useState<{username:string;name:string}[]>([]),[searchError,searchFail]=useState('');
 const [opening,openBusy]=useState(false);
 const [items,set]=useState<ChatSummary[]>([]),[query,search]=useState(''),[error,fail]=useState(''),[loading,wait]=useState(true);
 useEffect(()=>{let live=true;listChats().then(rows=>{if(live)set(rows.filter(r=>r.kind==='direct'))}).catch(()=>{if(live)fail('Не удалось загрузить собеседников')}).finally(()=>{if(live)wait(false)});return()=>{live=false}},[]);
 useEffect(()=>{
  let live=true;results([]);searchFail('');
  if(query.trim().replace(/^@/,'').length<3)return;
  const timer=setTimeout(()=>{void chatTool<{items:{username:string;name:string}[]}>('contacts/search',{query}).then(r=>{if(live)results(r.items)}).catch(()=>{if(live)searchFail('Поиск временно недоступен')})},600);
  return()=>{live=false;clearTimeout(timer)}
 },[query]);
 async function start(username:string){if(opening)return;openBusy(true);try{const c=await ensureDirectChat(username);location.assign('/?chat='+encodeURIComponent(c.chat_id))}catch{searchFail('Не удалось открыть диалог');openBusy(false)}}
 return <AppShell><section className="mobileDirectory">
  <h1>Контакты</h1><p>Найдите пользователя по нику или началу имени</p>
  <input type="search" value={query} onChange={e=>search(e.target.value)} aria-label="Поиск собеседников" placeholder="Имя или ник"/>
  {searchError&&<p role="alert">{searchError}</p>}
  {query.trim().length>=3&&<section aria-label="Найденные пользователи"><h2>Пользователи</h2>{found.map(person=><button className="contactRow contactResult" key={person.username} disabled={opening} onClick={()=>void start(person.username)}><Avatar name={person.name}/><div><strong>{person.name}</strong><span>@{person.username} · Написать</span></div></button>)}</section>}
  {loading&&<p role="status">Загружаем…</p>}{error&&<p role="alert">{error}</p>}
  {!loading&&!error&&!items.length&&<p>Откройте новый чат, чтобы найти собеседника по нику.</p>}
  {items.filter(c=>(c.peer_display_name+' '+c.peer_username).toLowerCase().includes(query.toLowerCase())).map(c=><Link className="contactRow" key={c.chat_id} href={'/?chat='+encodeURIComponent(c.chat_id)}><Avatar name={c.peer_display_name||c.peer_username||'Собеседник'}/><div><strong>{c.peer_display_name||c.peer_username}</strong><span>@{c.peer_username}</span></div></Link>)}
  <Link className="uiButton" href="/">Открыть чаты</Link>
 </section></AppShell>
}
