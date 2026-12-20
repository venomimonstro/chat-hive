'use client';
import {FormEvent,useEffect,useRef,useState} from 'react';
import {request} from '../lib/api';

type Identity={provider:string;value:string};
type Call={challenge:string;call_phone:string;call_phone2?:string;expires_in:number};
export function LinkedIdentities(){
 const [items,setItems]=useState<Identity[]>([]),[kind,setKind]=useState<'email'|'phone'>('email'),[value,setValue]=useState(''),[code,setCode]=useState('');
 const [stage,setStage]=useState(false),[call,setCall]=useState<Call>(),[expires,setExpires]=useState(0),[busy,setBusy]=useState(false),[note,setNote]=useState('');
 const pendingKey='aiosay.pendingPhoneLink';
 const checking=useRef(false);
 const [resume,setResume]=useState(false);
 useEffect(()=>{
  try{const p=JSON.parse(sessionStorage.getItem(pendingKey)||'null');if(p?.call?.challenge&&p.expires>Date.now()){setKind('phone');setValue(p.value);setCall(p.call);setExpires(p.expires);setStage(true);setNote('Проверяем подтверждение звонка…')}else sessionStorage.removeItem(pendingKey)}catch{}
  setResume(true);
 },[]);
 async function load(){const r=await request('/api/v1/me/identities');if(!r.ok)throw Error('Не удалось загрузить способы входа');setItems((await r.json()).items)}
 useEffect(()=>{void load().catch(e=>setNote(e.message))},[]);
 function reset(next:'email'|'phone'){sessionStorage.removeItem(pendingKey);setKind(next);setStage(false);setCall(undefined);setValue('');setCode('');setNote('')}
 async function submit(e?:FormEvent){
  e?.preventDefault();if(checking.current)return;checking.current=true;setBusy(true);setNote('');
  try{
   if(stage&&Date.now()>expires)throw Error('Подтверждение истекло. Нажмите «Отмена» и запросите новое.');
   const body=kind==='email'?{email:value,...(stage?{code}:{})}:stage?{challenge:call?.challenge}:{phone:value};
   const r=await request(`/api/v1/me/identities/${kind}/${stage?'complete':'start'}`,{method:'POST',body:JSON.stringify(body)});
   if(!r.ok){let message='Не удалось выполнить запрос';try{const b=await r.json();message=b.error?.message??b.message??message}catch{}throw Error(message)}
   if(r.status===202){setNote('Звонок ещё не подтверждён. Подождите несколько секунд и проверьте снова.');return}
   if(!stage){const result=await r.json();if(kind==='phone'){setCall(result);sessionStorage.setItem(pendingKey,JSON.stringify({call:result,value,expires:Date.now()+Math.min(result.expires_in||300,300)*1000}))}setExpires(Date.now()+Math.min(result.expires_in||300,300)*1000);setStage(true);setNote(kind==='email'?'На почту отправлен код из 4 цифр.':'Позвоните со своего номера на указанный номер, затем проверьте звонок.')}else{
    sessionStorage.removeItem(pendingKey);setStage(false);await load();setCall(undefined);setCode('');setValue('');setNote('Привязано. Теперь этот способ входа открывает ваш текущий аккаунт.');
   }
  }catch(e){setNote(e instanceof Error?e.message:'Ошибка сети')}finally{checking.current=false;setBusy(false)}
 }
 useEffect(()=>{
  if(!resume||!stage||kind!=='phone'||!call)return;
  const check=()=>{if(document.visibilityState==='visible'&&Date.now()<expires)void submit();};
  const timer=window.setInterval(check,8000);
  document.addEventListener('visibilitychange',check);
  window.addEventListener('focus',check);
  window.addEventListener('pageshow',check);
  return ()=>{window.clearInterval(timer);document.removeEventListener('visibilitychange',check);window.removeEventListener('focus',check);window.removeEventListener('pageshow',check)};
 },[resume,stage,kind,call,expires]);
 return <section className="linkedIdentities"><h2>Способы входа и восстановление</h2>
 <p>Добавьте почту и телефон, чтобы сохранить доступ к одному аккаунту. На странице входа можно использовать любой подтверждённый способ, а через почту — восстановить пароль.</p>
 <ul>{items.map(i=><li key={i.provider+i.value}>{i.provider==='email'?'Почта':'Телефон'}: <strong>{i.value}</strong> · подтверждено</li>)}</ul>
 <form onSubmit={submit} className="authForm">
 <label>Добавить<select value={kind} disabled={busy||stage} onChange={e=>reset(e.target.value as 'email'|'phone')}><option value="email">Почту</option><option value="phone">Телефон через SMS.ru</option></select></label>
 <label>{kind==='email'?'Адрес почты':'Мобильный номер'}<input required disabled={busy||stage} type={kind==='email'?'email':'tel'} autoComplete={kind==='email'?'email':'tel'} maxLength={kind==='email'?254:24} value={value} onChange={e=>setValue(e.target.value)} placeholder={kind==='phone'?'+7 9XX XXX XX XX':''}/></label>
 {stage&&kind==='email'&&<label>Код из письма<input required autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,''))}/></label>}
 {stage&&call&&<p>Позвоните с <strong>{value}</strong> на <a href={'tel:'+call.call_phone}>{call.call_phone}</a>{call.call_phone2&&<> или <a href={'tel:'+call.call_phone2}>{call.call_phone2}</a></>}. Подтверждение проверяется автоматически после возвращения. Вводить код не нужно.</p>}
 <div><button className="uiButton uiButton--primary" disabled={busy}>{busy?'Подождите…':stage?(kind==='email'?'Подтвердить почту':'Проверить звонок'):'Получить подтверждение'}</button>{stage&&<button type="button" className="uiButton" disabled={busy} onClick={()=>reset(kind)}>Отмена</button>}</div>
 <p role="status">{note}</p>
 </form></section>
}
