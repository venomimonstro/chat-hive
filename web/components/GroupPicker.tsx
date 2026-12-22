'use client';
import {useEffect,useState} from 'react';
import {Avatar} from './ui';
import {listChats} from '../lib/api';
import {conversationPeople,matchesPerson,type Person} from '../lib/people';
export function GroupPicker({selected,onChange,limit,exclude=[]}:{selected:string[];onChange:(value:string[])=>void;limit:number;exclude?:string[]}){
 const [rows,setRows]=useState<Person[]>([]),[query,setQuery]=useState(''),[loading,setLoading]=useState(true),[error,setError]=useState(''),[cursor,setCursor]=useState('');
 async function load(before=''){
  setLoading(true);setError('');
  try{
   const next=await listChats(before);
   setRows(old=>{const unique=new Map((before?old:[]).map(p=>[p.username,p]));for(const p of conversationPeople(next,true))unique.set(p.username,p);return [...unique.values()].sort((a,b)=>a.name.localeCompare(b.name,'ru'))});
   setCursor(next.length>=50?next.at(-1)?.updated_at||'':'');
  }catch{setError('Не удалось загрузить собеседников')}
  finally{setLoading(false)}
 }
 useEffect(()=>{void load()},[]);
 const visible=rows.filter(p=>!exclude.includes(p.username)&&matchesPerson(p,query));
 return <div className="groupPick">
  <strong>Участники · {selected.length} из {limit}</strong>
  <input type="search" aria-label="Найти участника" placeholder="Имя или @ник" value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault()}}/>
  <div className="pickList">{visible.map(p=><label className="pickRow" key={p.username}>
   <input type="checkbox" checked={selected.includes(p.username)} disabled={!selected.includes(p.username)&&selected.length>=limit} onChange={e=>onChange(e.target.checked?[...selected,p.username]:selected.filter(n=>n!==p.username))}/>
   <Avatar name={p.name} size="sm"/><span>{p.name}<small>@{p.username}</small></span>
  </label>)}{loading&&<p role="status">Загружаем…</p>}{!loading&&!visible.length&&<p>Нет подходящих собеседников.</p>}</div>
  {cursor&&<button type="button" onClick={()=>void load(cursor)} disabled={loading}>Ещё собеседники</button>}
  {error&&<p role="alert">{error}</p>}
  <p>Добавляйте людей из принятых личных диалогов. Остальным можно отправить приглашение в группу.</p>
 </div>
}
