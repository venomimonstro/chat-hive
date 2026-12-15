'use client';
import {useEffect,useRef,useState} from 'react';
import {ChatMessage,chatTool} from '../lib/api';
import {Content} from './Transfer';
import {ChatIcon} from './ChatIcon';

export function PhonePrivacy(){
  const [data,set]=useState<{linked:boolean;open:boolean}>();
  const [busy,wait]=useState(false);
  const [error,warn]=useState(false);
  async function load(change?:boolean){
    wait(true);warn(false);
    try {set(await chatTool('me/phone-privacy',change===undefined?undefined:{open:change},change===undefined?'GET':'PUT'));}
    catch{warn(true);}finally{wait(false);}
  }
  useEffect(()=>{void load();},[]);
  if(error)return <button onClick={()=>load()}>Повторить загрузку настроек телефона</button>;
  if(!data?.linked)return null;
  return <section className="securitySectionHeader"><div><h2>Поиск по телефону</h2><p>По точному номеру можно будет найти ваше имя и ник. Сам номер не показывается.</p></div>
    <label><input type="checkbox" checked={data.open} disabled={busy} onChange={e=>load(e.target.checked)}/> Разрешить</label></section>;
}

export function HistorySearch({id,close,reply,en,scope}:{scope:string;id:string;close:()=>void;reply:(m:ChatMessage)=>void;en:boolean}){
  const [query,set]=useState('');
  const [items,show]=useState<ChatMessage[]>([]);
  const [more,next]=useState(false);
  const [note,status]=useState('');
  const [busy,wait]=useState(false);
  const version=useRef(0);
  async function find(before=0,term=query){
    if(term.trim().length<2||busy)return;
    const run=++version.current;
    wait(true);status('');
    try{
      const data=await chatTool<{items:ChatMessage[]}>('chats/'+encodeURIComponent(id)+'/search',{query:term.trim(),before});
      if(run!==version.current)return;
      show(old=>before?[...old,...data.items]:data.items);
      next(data.items.length===25);
      if(!data.items.length&&!before)status(en?'No results':'Ничего не найдено');
    }catch{if(run===version.current)status(en?'Try again later':'Повторите поиск позже');}
    finally{if(run===version.current)wait(false);}
  }
  return <section className="toolSheet">
    <form className="hiveBar" onSubmit={e=>{e.preventDefault();void find();}}>
      <input type="search" aria-label={en?"Search this chat":"Поиск по переписке"} className="hiveSearch historyQuery" autoFocus maxLength={120} value={query} placeholder={en?'Search this chat':'Поиск по переписке'} onChange={e=>{version.current++;set(e.target.value);show([]);next(false);status('');wait(false);}}/>
      <button disabled={busy||query.trim().length<2} aria-label={en?'Search':'Найти'}><ChatIcon name="search"/></button>
      <button type="button" onClick={close} aria-label="Закрыть"><ChatIcon name="close"/></button>
    </form>
    <div className="filterTools">{[['Ссылки','http'],['Фото','Фото ·'],['Документы','Документ ·'],['Аудио','Голосовое ·']].map(([label,word])=><button key={word} aria-pressed={query===word} disabled={busy} onClick={()=>{set(word);show([]);next(false);void find(0,word)}}>{label}</button>)}</div>
    <div role="status">{busy?(en?'Searching…':'Идёт поиск…'):query.trim().length===1?(en?'Enter at least 2 characters':'Введите минимум 2 символа'):note}</div>
    <div className={query==='Фото ·'?'photoGrid':''}>{items.map(m=><article key={m.id}><small>{new Date(m.created_at).toLocaleString()}</small><p><Content scope={scope} chat={id} text={m.body}/></p>
      <button onClick={()=>{close();reply(m);}}>{en?'Reply':'Ответить'}</button></article>)}</div>
    {more&&<button disabled={busy} onClick={()=>find(items.at(-1)?.sequence)}>{en?'More':'Ещё результаты'}</button>}
  </section>;
}

export function Reminders(){
 const [opt,set]=useState<{enabled:boolean;available:boolean}>(),[busy,wait]=useState(false),[error,warn]=useState(false);
 async function load(enabled?:boolean){
 wait(true);warn(false);
 try{set(await chatTool('me/reminders',enabled===undefined?undefined:{enabled},enabled===undefined?'GET':'PUT'))}
 catch{warn(true)}finally{wait(false)}
 }
 useEffect(()=>{void load()},[]);
 if(error)return <button onClick={()=>load()}>Повторить загрузку уведомлений</button>;
 return opt?.available?<section><label><input type="checkbox" checked={opt.enabled} disabled={busy} onChange={e=>load(e.target.checked)}/> Напоминать по почте о непрочитанных сообщениях</label><p>Через 15 минут, без текста и имени отправителя. Не чаще одного раза за 6 часов.</p></section>:null;
}
