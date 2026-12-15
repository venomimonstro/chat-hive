'use client';
import {useEffect,useRef,useState} from 'react';
import {request} from '../lib/api';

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

export function Attach({chat,onSend,disabled}:{chat:string;onSend:(body:string)=>void;disabled:boolean}){
 const [file,set]=useState<File>(),[busy,wait]=useState(false),[error,warn]=useState('');
 const input=useRef<HTMLInputElement>(null);
 const active=useRef(true);
 const latest=useRef(onSend);latest.current=onSend;
 useEffect(()=>{active.current=true;return()=>{active.current=false}},[]);
 const photo=file&&/\.(jpe?g|png|webp)$/i.test(file.name);
 async function send(small:boolean){
 if(!file||busy)return;
 wait(true);warn('');
 try{
 if(file.size>24*1024*1024)throw Error();
 const data=small?await optimize(file):file;
 if(!data.size||data.size>8388608||!active.current)throw Error();
 const r=await request('/api/v1/chats/'+chat+'/files',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:data,signal:AbortSignal.timeout(90000)});
 if(!r.ok)throw Error();
 const {id}=await r.json();
 if(active.current){latest.current('file:'+id+'\n'+(photo?'Фото':'Документ')+' · '+data.name.replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,'').slice(-150));set(undefined)}
 }catch{warn('Не удалось загрузить. Проверьте сеть и размер файла.')}finally{wait(false)}
 }
 return <div><input hidden type="file" ref={input} accept=".png,.jpg,.jpeg,.webp,.pdf,.docx,.xlsx,.pptx,.txt,.csv" onChange={e=>{set(e.target.files?.[0]);warn('');e.target.value=''}}/>
 <button className="attachFile" type="button" disabled={disabled} aria-label="Прикрепить файл" onClick={()=>input.current?.click()}>＋</button>
 {file&&<div className="filePanel"><strong>{file.name}</strong><p>До 8 МБ после обработки. Скачать можно в течение 72 часов.</p>
 {photo&&<button type="button" disabled={busy||disabled} onClick={()=>send(true)}>Сжать и отправить</button>}
 <button type="button" disabled={busy||disabled} onClick={()=>send(false)}>Отправить оригинал</button>
 <button type="button" disabled={busy} onClick={()=>set(undefined)}>Отмена</button>
 <p role="status">{busy?'Загрузка…':error}</p></div>}</div>
}

export function Content({chat,text}:{chat:string;text:string}){
 const [url,set]=useState(''),[note,status]=useState('');
 const file=/^file:([a-f0-9-]{36})\n(Фото|Документ) · ([^\n]+)$/.exec(text);
 useEffect(()=>()=>{if(url)URL.revokeObjectURL(url)},[url]);
 const alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[]);
 if(!file)return <>{text.split(/(https?:\/\/[^\s<>"']+)/ig).map((part,i)=>{
 if(i%2)try{const u=new URL(part);if(!u.username&&!u.password)return <a key={i} href={u.href} target="_blank" rel="noopener noreferrer nofollow" onClick={e=>e.stopPropagation()}>{part}</a>}catch{}
 return part;
 })}</>;
 async function open(){
 status('Загрузка…');
 try{
 const r=await request('/api/v1/chats/'+chat+'/files/'+file![1],{signal:AbortSignal.timeout(90000)});
 if(!r.ok)throw Error();
 const blob=await r.blob();
 if(!alive.current)return;
 set(URL.createObjectURL(blob));status('');
 }catch{status('Файл недоступен или срок хранения истёк')}
 }
 const name=file[3].replace(/[^\p{L}\p{N}_. -]/gu,'_');
 return <span className="downloadFile" onClick={e=>e.stopPropagation()}>{file[2]} · {name}
 {url?<>{file[2]==='Фото'&&<img src={url} alt={name}/>}<a href={url} download={/\.(png|jpe?g|webp|pdf|docx|xlsx|pptx|txt|csv)$/i.test(name)?name:name+'.bin'}>Сохранить на устройство</a></>:<button type="button" onClick={open} disabled={note==='Загрузка…'}>Получить файл · 72 ч</button>}{note}</span>
}
