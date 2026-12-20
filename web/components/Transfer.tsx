'use client';
import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {getEffectiveDataMode} from '../lib/dataSaver';
import {Voice} from './Voice';
import {Sticker,isSticker} from './Stickers';
import {localPhoto} from '../lib/photoVault';
import {request,currentAccountEpoch} from '../lib/api';

function subscribeAccount(refresh:()=>void) {
 window.addEventListener('chat:auth-changed',refresh);
 return ()=>window.removeEventListener('chat:auth-changed',refresh);
}
function useAccountEpoch(){
 return useSyncExternalStore(subscribeAccount,currentAccountEpoch,()=>0);
}

async function optimize(file:File){
 const image=await createImageBitmap(file);
 try{
 const scale=Math.min(1,1920/Math.max(image.width,image.height));
 const canvas=document.createElement('canvas');
 canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));
 canvas.getContext('2d')!.drawImage(image,0,0,canvas.width,canvas.height);
 const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/webp',.84));
 return blob&&blob.type==='image/webp'&&blob.size<file.size?new File([blob],file.name.replace(/\.[^.]+$/,'.webp'),{type:blob.type}):file;
 }finally{image.close()}
}

export function Attach(props:{chat:string;onSend:(body:string)=>void;disabled:boolean}){
 const epoch=useAccountEpoch();
 return <BoundAttach key={epoch+':'+props.chat} {...props}/>;
}
function BoundAttach({chat,onSend,disabled}:{chat:string;onSend:(body:string)=>void;disabled:boolean}){
 const [file,set]=useState<File>(),[busy,wait]=useState(false),[error,warn]=useState('');
 const [menu,toggle]=useState(false),[progress,advance]=useState(0);
 const resume=useRef<{file:File;small:boolean;upload:string;offset:number;data:File}|undefined>(undefined);
 const voice=file?.type.startsWith('audio/');
 const [preview,play]=useState('');
 useEffect(()=>{if(!file||(!voice&&!/\.(jpe?g|png|webp)$/i.test(file.name)))return;const u=URL.createObjectURL(file);play(u);return()=>URL.revokeObjectURL(u)},[voice,file]);
 const input=useRef<HTMLInputElement>(null);
 const active=useRef(true);
 const latest=useRef(onSend);latest.current=onSend;
 useEffect(()=>{active.current=true;return()=>{active.current=false}},[]);
 const photo=file&&/\.(jpe?g|png|webp)$/i.test(file.name);
 async function send(small:boolean){
 if(!file||busy)return;
 const epoch=currentAccountEpoch();
 wait(true);warn('');
 try{
 if(file.size>24*1024*1024)throw Error();
 if(resume.current?.file!==file||resume.current?.small!==small){
 advance(0);
 resume.current={file,small,upload:crypto.randomUUID(),offset:0,data:small?await optimize(file).catch(()=>file):file};
 }
 const state=resume.current,{data,upload}=state;
 if(!data.size||data.size>8388608)throw Error();
 let id='';
 while(state.offset<data.size){
 const chunk=data.slice(state.offset,state.offset+524288);
 for(let attempt=0;;attempt++){
 if(!active.current||epoch!==currentAccountEpoch())return;
 try{
 const r=await request('/api/v1/chats/'+chat+'/files?upload='+upload+'&offset='+state.offset+'&total='+data.size,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:chunk,signal:typeof AbortSignal.timeout==='function'?AbortSignal.timeout(30000):undefined});
 if(!r.ok)throw Error();
 id=(await r.json()).id;break;
 }catch{if(attempt>=2)throw Error();await new Promise(resolve=>setTimeout(resolve,1000*(attempt+1)))}
 }
 state.offset+=chunk.size;advance(Math.floor(100*state.offset/data.size));
 }
 resume.current=undefined;
  if(active.current&&epoch===currentAccountEpoch()){latest.current('file:'+id+'\n'+(voice?'Голосовое':photo?'Фото':'Документ')+' · '+data.name.replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,'').slice(-150));set(undefined);toggle(false);advance(0)}
 }catch{warn('Не удалось загрузить. Проверьте сеть и размер файла.')}finally{wait(false)}
 }
 return <div><input hidden type="file" ref={input} accept=".png,.jpg,.jpeg,.webp,.pdf,.docx,.xlsx,.pptx,.txt,.csv" onChange={e=>{set(e.target.files?.[0]);warn('');e.target.value=''}}/>
 <button className="attachFile" type="button" disabled={disabled} aria-label="Прикрепить файл" onClick={()=>toggle(true)}><svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M12 4v16M4 12h16"/></svg></button>
 {menu&&!file&&<div className="filePanel"><button type="button" onClick={()=>input.current?.click()}>Фото или документ</button>
 <Voice done={set}/><button type="button" onClick={()=>toggle(false)}>Закрыть</button></div>}
 {file&&<div className="filePanel"><strong>{voice?'Голосовое сообщение':photo?'Фотография':file.name}</strong>{voice&&preview&&<audio controls src={preview}/>} {photo&&preview&&<img className="uploadPhotoPreview" src={preview} alt="Предпросмотр фото"/>}<p>До 8 МБ после обработки. Скачать можно в течение 72 часов.</p>
 {photo&&<button type="button" disabled={busy||disabled} onClick={()=>send(true)}>Отправить фото</button>}
 <button type="button" disabled={busy||disabled} onClick={()=>send(false)}>Отправить оригинал</button>
 <button type="button" disabled={busy} onClick={()=>{resume.current=undefined;advance(0);set(undefined);toggle(false)}}>Отмена</button>
 {busy&&<progress max={100} value={progress}/>}<p role="status">{busy?'Загрузка '+progress+'%':error}</p></div>}</div>
}

export function Content(props:{chat:string;text:string;scope?:string;created?:string}){
 const epoch=useAccountEpoch();
 return <BoundContent key={epoch+':'+JSON.stringify([props.scope,props.chat,props.text])} {...props}/>;
}
function BoundContent({chat,text,scope="",created}:{chat:string;text:string;scope?:string;created?:string}){
 const [url,set]=useState(''),[note,status]=useState(''),[expanded,expand]=useState(false);
 const loading=useRef(false);
 const file=/^file:([a-f0-9-]{36})\n(Фото|Документ|Голосовое) · ([^\n]+)$/.exec(text);
 useEffect(()=>()=>{if(url)URL.revokeObjectURL(url)},[url]);
 const alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[]);
 const node=useRef<HTMLSpanElement>(null);
 useEffect(()=>{
 if(!scope||file?.[2]!=='Фото'||!node.current||!window.IntersectionObserver)return;
 const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){observer.disconnect();if(getEffectiveDataMode()!=='maximum')void open()}},{rootMargin:'240px'});
 observer.observe(node.current);return()=>observer.disconnect();
 },[scope,chat,text]);
 if(text.startsWith('sticker:')&&isSticker(text.slice(8)))return <span className="chatSticker"><Sticker id={text.slice(8)}/></span>;
 if(!file)return <>{text.split(/(https?:\/\/[^\s<>"']+)/ig).map((part,i)=>{
 if(i%2)try{const u=new URL(part);if(!u.username&&!u.password)return <a key={i} href={u.href} target="_blank" rel="noopener noreferrer nofollow" onClick={e=>e.stopPropagation()}>{part}</a>}catch{}
 return part;
 })}</>;
 async function open(){
 if(loading.current||url)return;
 loading.current=true;
 const epoch=currentAccountEpoch();
 status('Загрузка…');
 try{
 const key=scope+'|'+chat+'|'+file![1];
 const photo=file![2]==='Фото'&&scope;
 const cached=photo?await localPhoto(scope,key).catch(()=>undefined):undefined;
 if(!alive.current||epoch!==currentAccountEpoch())return;
 if(cached){set(URL.createObjectURL(cached));status('');return}
 const r=await request('/api/v1/chats/'+chat+'/files/'+file![1],{signal:typeof AbortSignal.timeout==='function'?AbortSignal.timeout(90000):undefined});
 if(!r.ok)throw Error();
 const blob=await r.blob();
 if(!alive.current||epoch!==currentAccountEpoch())return;
 if(photo)void localPhoto(scope,key,blob).catch(()=>{});
 const audio=file![2]==='Голосовое';
 set(URL.createObjectURL(audio?blob.slice(0,blob.size,file![3].endsWith('.m4a')?'audio/mp4':file![3].endsWith('.ogg')?'audio/ogg':'audio/webm'):blob));status('');
 }catch{status('Не удалось загрузить. Повторите попытку')}finally{loading.current=false}
 }
 const expiry=created?Date.parse(created)+72*3600000:0;
 const downloadLabel=!expiry?'Получить файл':expiry<Date.now()?'Проверить доступность':'Скачать · до '+new Date(expiry).toLocaleString('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
 const name=file[3].replace(/[^\p{L}\p{N}_. -]/gu,'_');
 if(file[2]==='Фото')return <span ref={node} className="chatPhoto" onClick={e=>e.stopPropagation()}>
 {url?<><button type="button" className="chatPhotoOpen" onClick={()=>expand(true)} aria-label="Открыть фотографию"><img src={url} alt="Фотография" decoding="async"/></button>{expanded&&<span className="chatPhotoViewer" role="dialog" aria-modal="true" aria-label="Фотография" onClick={()=>expand(false)}><button type="button" aria-label="Закрыть" onClick={()=>expand(false)}>×</button><img src={url} alt="Фотография" onClick={e=>e.stopPropagation()}/><a href={url} download={name} onClick={e=>e.stopPropagation()}>Сохранить</a></span>}</>:<button className="chatPhotoPlaceholder" type="button" onClick={open} disabled={note==='Загрузка…'}>{note||'Открыть фото'}</button>}
 </span>;
 return <span ref={node} className="downloadFile" onClick={e=>e.stopPropagation()}>{file[2]} · {name}
 {url?<>{file[2]==='Голосовое'&&<audio controls src={url}/>}{file[2]==='Фото'&&<img src={url} alt={name}/>}<a href={url} download={/\.(png|jpe?g|webp|pdf|docx|xlsx|pptx|txt|csv|ogg|webm|m4a)$/i.test(name)?name:name+'.bin'}>Сохранить на устройство</a></>:<button type="button" onClick={open} disabled={note==='Загрузка…'}>{downloadLabel}</button>}{note}</span>
}
