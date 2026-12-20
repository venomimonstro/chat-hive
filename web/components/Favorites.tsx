'use client';
import {useEffect,useRef,useState} from 'react';
import {authenticatedRequest} from '../lib/api';
import {savePrivate,readPrivate} from '../lib/tabVault';
import {Content} from './Transfer';
import {ChatIcon} from './ChatIcon';
type Entry={id:string;chat:string;body:string;position:string;created:string};
export function Favorites({scope,en,close,changed}:{scope:string;en:boolean;close:()=>void;changed:()=>void}){
 const [rows,set]=useState<Entry[]>([]),[text,write]=useState(''),[query,search]=useState(''),[finding,find]=useState(false);
 const [busy,wait]=useState(false),[error,fail]=useState(false),[more,page]=useState(false);
 const ticket=useRef(0),noteID=useRef(''),timeline=useRef<HTMLDivElement>(null),stick=useRef(true),sending=useRef(false);
 const touched=useRef(false);
 useEffect(()=>{let live=true;void readPrivate(scope,'note').then(v=>{if(live&&!touched.current)write(v)});return()=>{live=false}},[scope]);
 async function load(action='list',id='',before=''){
  const version=++ticket.current;wait(true);fail(false);
  if(before)stick.current=false;
  try{
   const res=await authenticatedRequest('/api/v1/me/library',{method:'POST',body:JSON.stringify({action,id,before,query:query.trim(),body:action==='note'?text.trim():''})});
   if(!res.ok)throw Error();
   const data:Entry[]=await res.json();
   if(version!==ticket.current)return;
   page(data.length>30);set(old=>[...(before?old:[]),...data.slice(0,30)]);
   if(action==='note'){void savePrivate(scope,'note','');write('');noteID.current='';search('');stick.current=true}
   if(action==='remove'||action==='delete')changed();
  }catch{if(version===ticket.current)fail(true)}
  finally{if(version===ticket.current)wait(false)}
 }
 useEffect(()=>{set([]);stick.current=true;const timer=setTimeout(()=>void load(),query?350:0);return()=>{clearTimeout(timer);ticket.current++}},[query]);
 useEffect(()=>{if(stick.current&&timeline.current)timeline.current.scrollTop=timeline.current.scrollHeight},[rows]);
 async function send(){
  if(sending.current||busy||!text.trim())return;
  sending.current=true;noteID.current ||= crypto.randomUUID();
  try{await load('note',noteID.current)}finally{sending.current=false}
 }
 return <section className="favoritesView savedConversation">
  <header><button type="button" onClick={close} aria-label={en?'Chats':'К чатам'}><ChatIcon name="back"/></button><div><strong>{en?'Saved messages':'Избранное'}</strong><small>{en?'Your private notes':'Личные заметки и сохранённые сообщения'}</small></div><button type="button" aria-label="Поиск в избранном" aria-expanded={finding} onClick={()=>{find(!finding);if(finding)search('')}}><ChatIcon name="search"/></button></header>
  {finding&&<input autoFocus type="search" value={query} onChange={e=>search(e.target.value)} placeholder={en?'Search saved items':'Поиск в избранном'}/>}
  {error&&<button type="button" className="savedRetry" onClick={()=>void load()}>{en?'Connection error. Retry':'Ошибка соединения. Повторить'}</button>}
  <div className="savedTimeline" ref={timeline} role="log" aria-label="Личные заметки">
   {more&&rows.length>0&&<button disabled={busy} onClick={()=>void load('list','',rows.at(-1)?.position)}>{en?'Earlier notes':'Ранние заметки'}</button>}
   {busy&&!rows.length&&<p role="status">Загружаем…</p>}
   {!busy&&!rows.length&&<p className="savedEmpty">{query?'Ничего не найдено':'Напишите себе заметку, ссылку или сохраните сообщение из чата.'}</p>}
   {[...rows].reverse().map(item=><article className="savedMessage" key={item.position}>
    <p>{item.chat?<Content scope={scope} created={item.created} chat={item.chat} text={item.body}/>:item.body.split(/(https?:\/\/[^\s]+)/gi).map((part,i)=>i%2?<a key={i} href={part} target="_blank" rel="noopener noreferrer">{part}</a>:part)}</p>
    <footer><time dateTime={item.created}>{new Date(item.created).toLocaleString(en?'en-GB':'ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}</time><button disabled={busy} aria-label="Удалить заметку" onClick={()=>{if(confirm(en?'Remove from Saved?':'Убрать из избранного?'))void load(item.chat?'remove':'delete',item.id)}}>×</button></footer>
   </article>)}
  </div>
  <form className="savedComposer" onSubmit={e=>{e.preventDefault();void send()}}>
   <textarea autoFocus maxLength={4096} rows={2} placeholder={en?'Message to yourself':'Написать себе'} aria-label="Написать себе заметку" value={text} onChange={e=>{touched.current=true;write(e.target.value);void savePrivate(scope,'note',e.target.value);noteID.current=''}} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&!matchMedia('(pointer:coarse)').matches){e.preventDefault();e.currentTarget.form?.requestSubmit()}}}/>
   <button type="submit" aria-label="Отправить заметку" disabled={busy||!text.trim()}><ChatIcon name="send"/></button>
  </form>
 </section>;
}
