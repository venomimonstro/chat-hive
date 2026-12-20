'use client';
import {useEffect,useState} from 'react';
import Link from 'next/link';
import {AppShell} from '../../components/AppShell';
import {Avatar} from '../../components/ui';
import {listChats,ChatSummary} from '../../lib/api';
export default function Contacts(){
 const [items,set]=useState<ChatSummary[]>([]),[query,search]=useState(''),[error,fail]=useState(''),[loading,wait]=useState(true);
 useEffect(()=>{let live=true;listChats().then(rows=>{if(live)set(rows.filter(r=>r.kind==='direct'))}).catch(()=>{if(live)fail('Не удалось загрузить собеседников')}).finally(()=>{if(live)wait(false)});return()=>{live=false}},[]);
 return <AppShell><section className="mobileDirectory">
  <h1>Контакты</h1><p>Собеседники из последних диалогов</p>
  <input type="search" value={query} onChange={e=>search(e.target.value)} aria-label="Поиск собеседников" placeholder="Имя или ник"/>
  {loading&&<p role="status">Загружаем…</p>}{error&&<p role="alert">{error}</p>}
  {!loading&&!error&&!items.length&&<p>Откройте новый чат, чтобы найти собеседника по нику.</p>}
  {items.filter(c=>(c.peer_display_name+' '+c.peer_username).toLowerCase().includes(query.toLowerCase())).map(c=><Link className="contactRow" key={c.chat_id} href={'/?chat='+encodeURIComponent(c.chat_id)}><Avatar name={c.peer_display_name||c.peer_username||'Собеседник'}/><div><strong>{c.peer_display_name||c.peer_username}</strong><span>@{c.peer_username}</span></div></Link>)}
  <Link className="uiButton" href="/">Открыть чаты</Link>
 </section></AppShell>
}
