'use client';
import {useEffect,useRef,useState} from 'react';
import {authenticatedRequest} from '../lib/api';
import {savePrivate,readPrivate} from '../lib/tabVault';
import {Content} from './Transfer';

type Entry={id:string;chat:string;body:string;position:string;created:string};
export function Favorites({scope,en,close,changed}:{scope:string;en:boolean;close:()=>void;changed:()=>void}){
 const [rows,set]=useState<Entry[]>([]),[text,write]=useState(''),[query,search]=useState('');
 const [busy,wait]=useState(false),[error,fail]=useState(false),[more,page]=useState(false);
 const ticket=useRef(0),noteID=useRef('');
 const touched=useRef(false);
 useEffect(()=>{
   let live=true;
   void readPrivate(scope,'note').then(v=>{if(live&&!touched.current)write(v)});
   return()=>{live=false};
 },[scope]);
 async function load(action='list',id='',before=''){
   const version=++ticket.current;
   wait(true);fail(false);
   try{
     const res=await authenticatedRequest('/api/v1/me/library',{method:'POST',body:JSON.stringify({action,id,before,query:query.trim(),body:action==='note'?text.trim():''})});
     if(!res.ok)throw Error();
     const data:Entry[]=await res.json();
     if(version!==ticket.current)return;
     page(data.length>30);
     set(old=>[...(before?old:[]),...data.slice(0,30)]);
     if(action==='note'){void savePrivate(scope,'note','');write('');noteID.current='';search('')}
     if(action==='remove')changed();
   }catch{if(version===ticket.current)fail(true)}
   finally{if(version===ticket.current)wait(false)}
 }
 useEffect(()=>{
   set([]);
   const timer=setTimeout(()=>void load(),query?250:0);
   return()=>{clearTimeout(timer);ticket.current++};
 },[query]);
 return <section className="favoritesView">
   <header><strong>★ {en?'Saved':'Избранное'}</strong><button onClick={close}>{en?'Chats':'К чатам'}</button></header>
   <form onSubmit={e=>{e.preventDefault();if(!busy&&text.trim()){noteID.current ||= crypto.randomUUID();void load('note',noteID.current)}}}>
     <textarea maxLength={4096} rows={2} disabled={busy} placeholder={en?'Private note or link':'Заметка или ссылка для себя'} value={text} onChange={e=>{touched.current=true;write(e.target.value);void savePrivate(scope,'note',e.target.value);noteID.current=''}}/>
     <button disabled={busy||!text.trim()}>{en?'Save':'Сохранить'}</button>
   </form>
   <input type="search" value={query} onChange={e=>search(e.target.value)} placeholder={en?'Search saved items':'Поиск в избранном'}/>
   {error?<button onClick={()=>load()}>{en?'Connection error. Retry':'Ошибка соединения. Повторить'}</button>:busy?<p role="status">…</p>:!rows.length?<p>{query?(en?'No results':'Ничего не найдено'):(en?'Save a message from its menu or add a note above.':'Добавьте заметку или выберите «В избранное» в меню сообщения.')}</p>:null}
   {rows.map(item=><article key={item.position}>
     <small>{item.chat?(en?'Message':'Сообщение'):(en?'Note':'Заметка')} · {new Date(item.created).toLocaleDateString(en?'en-GB':'ru-RU')}</small>
     <p>{item.chat?<Content scope={scope} created={item.created} chat={item.chat} text={item.body}/>:item.body.split(/(https?:\/\/[^\s]+)/gi).map((part,i)=>i%2?<a key={i} href={part} target="_blank" rel="noopener noreferrer">{part}</a>:part)}</p>
     <button disabled={busy} onClick={()=>{if(confirm(en?'Remove from Saved?':'Убрать из избранного?'))void load(item.chat?'remove':'delete',item.id)}}>{en?'Remove':'Убрать'}</button>
   </article>)}
   {more&&rows.length>0&&<button disabled={busy} onClick={()=>load('list','',rows.at(-1)?.position)}>{en?'More':'Показать ещё'}</button>}
 </section>
}
