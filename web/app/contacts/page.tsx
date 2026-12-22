'use client';
import {FormEvent,useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import {AppShell} from '../../components/AppShell';
import {Avatar} from '../../components/ui';
import {listChats,ensureDirectChat,chatTool} from '../../lib/api';
import {conversationPeople,searchPeople,matchesPerson,contactPicker,pickPhone,type Person} from '../../lib/people';
import {ChatIcon} from '../../components/ChatIcon';

export default function Contacts(){
 const [contacts,setContacts]=useState<Person[]>([]),[found,setFound]=useState<Person[]>([]);
 const [query,setQuery]=useState(''),[error,setError]=useState(''),[loading,setLoading]=useState(true),[searched,setSearched]=useState(false),[searching,setSearching]=useState(false),[opening,setOpening]=useState('');
 const [picker,setPicker]=useState(false),[groups,setGroups]=useState(false);
 const version=useRef(0);
 useEffect(()=>{
  let live=true;setPicker(!!contactPicker());
  listChats().then(rows=>{if(live)setContacts(conversationPeople(rows))}).catch(()=>{if(live)setError('Не удалось загрузить контакты')}).finally(()=>{if(live)setLoading(false)});
  chatTool<{enabled:boolean}>('me/group-policy').then(data=>{if(live)setGroups(data.enabled)}).catch(()=>{});
  return()=>{live=false;version.current++};
 },[]);
 function change(value:string){version.current++;setQuery(value);setFound([]);setSearched(false);setSearching(false);setError('')}
 async function find(value=query){
  if(value.trim().replace(/^@/,'').length<3)return;
  const run=++version.current;setSearching(true);setSearched(false);setError('');
  try{const data=await searchPeople(value);if(run===version.current){setFound(data.items);setSearched(true)}}
  catch(e){if(run===version.current)setError(e instanceof Error?e.message:'Поиск недоступен')}
  finally{if(run===version.current)setSearching(false)}
 }
 async function start(username:string){
  if(opening)return;setOpening(username);setError('');
  try{const c=await ensureDirectChat(username);location.assign('/?chat='+encodeURIComponent(c.chat_id))}
  catch(e){setError(e instanceof Error?e.message:'Не удалось открыть диалог');setOpening('')}
 }
 const local=contacts.filter(p=>matchesPerson(p,query));
 const remote=found.filter(p=>!local.some(c=>c.username===p.username));
 function row(person:Person){return <article className="peopleRow" key={person.username}>
  <Link href={'/u/'+encodeURIComponent(person.username)} className="peopleIdentity"><Avatar name={person.name}/><span><strong>{person.name}</strong><small>@{person.username}</small></span></Link>
  <button className="peopleWrite" disabled={!!opening} onClick={()=>void start(person.username)} aria-label={'Написать '+person.name}><ChatIcon name="chat"/></button>
 </article>}
 return <AppShell><section className="peopleDirectory">
  <header className="peopleHeader"><div><h1>Контакты</h1><p>Найдите друзей и начните переписку.</p></div><Link href="/me" className="peopleLink">Мой профиль</Link></header>
  <form className="peopleSearch" onSubmit={(e:FormEvent)=>{e.preventDefault();void find()}}>
   <label><ChatIcon name="search"/><input type="search" value={query} onChange={e=>change(e.target.value)} aria-label="Имя, ник или номер телефона" placeholder="Имя, @ник или +7…" maxLength={80}/></label>
   <button className="uiButton uiButton--primary" disabled={searching||query.trim().replace(/^@/,'').length<3}>{searching?'Ищем…':'Найти'}</button>
  </form>
  <div className="peopleShortcuts">{picker&&<button onClick={()=>void pickPhone().then(phone=>{if(phone){change(phone);void find(phone)}}).catch(e=>{if(e?.name!=='AbortError')setError(e.message)})}>Из телефона</button>}{groups&&<Link href="/groups/new">Создать группу</Link>}<Link href="/settings/security">Кто может найти меня</Link></div>
  {error&&<p className="messengerError" role="alert">{error}</p>}
  {query&&<section aria-label="Результаты поиска"><h2>Поиск в AIOSAY</h2>{remote.map(row)}{searched&&!remote.length&&!local.length&&<p role="status">Никого не нашли. Проверьте ник или полный номер. Поиск по телефону работает, если пользователь разрешил его.</p>}{!searched&&!searching&&!error&&<p>Нажмите «Найти», чтобы искать среди всех пользователей.</p>}</section>}
  <section><h2>{query?'Ваши собеседники':'Недавние собеседники'}</h2>{loading?<p role="status">Загружаем…</p>:local.map(row)}
  {!loading&&!local.length&&<p>{query?'Нет совпадений':'Здесь появятся люди, с которыми вы начали общаться.'}</p>}</section>
 </section></AppShell>
}
