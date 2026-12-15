'use client';
import {useEffect,useRef,useState} from 'react';
export function Voice({done}:{done:(f:File)=>void}){
 const rec=useRef<MediaRecorder|null>(null);
 const [seconds,time]=useState(0),[busy,wait]=useState(false),[error,warn]=useState('');
 const live=useRef(true);
 useEffect(()=>{live.current=true;return()=>{live.current=false;rec.current?.stream.getTracks().forEach(t=>t.stop())}},[]);
 async function start(){
 wait(true);warn('');
 let stream:MediaStream|undefined;
 try{
 stream=await navigator.mediaDevices.getUserMedia({audio:true});
 if(!live.current){stream.getTracks().forEach(t=>t.stop());return}
 const r=new MediaRecorder(stream,{audioBitsPerSecond:48000});
 rec.current=r;const parts:Blob[]=[];
 r.ondataavailable=e=>{if(e.data.size)parts.push(e.data)};
 r.start(1000);
 const start=Date.now();
 const timer=setInterval(()=>{
 const elapsed=Math.floor((Date.now()-start)/1000);
 if(live.current)time(elapsed);
 if(elapsed>=120&&r.state==='recording')r.stop();
 },500);
 r.onstop=()=>{
 clearInterval(timer);r.stream.getTracks().forEach(t=>t.stop());
 if(!live.current)return;
 rec.current=null;wait(false);time(0);
 if(parts.length)done(new File(parts,'voice.'+(r.mimeType.includes('mp4')?'m4a':r.mimeType.includes('ogg')?'ogg':'webm'),{type:r.mimeType}));
 else warn('Запись пуста');
 };
 }catch{stream?.getTracks().forEach(t=>t.stop());wait(false);warn('Проверьте доступ к микрофону')}
 }
 return <><button type="button" disabled={busy} onClick={start}>Записать голосовое</button>
 {busy&&<button type="button" onClick={()=>{if(rec.current?.state==='recording')rec.current.stop()}}>Стоп · {seconds} с</button>}{error}</>
}
