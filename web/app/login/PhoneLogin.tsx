'use client';
import {FormEvent,useEffect,useRef,useState} from 'react';
import {Button} from '../../components/ui';
import {confirmCall,requestCall} from '../../lib/api';

export function PhoneLogin({en,close,disabled=false,beforeLogin}:{en:boolean;close:()=>void;disabled?:boolean;beforeLogin?:()=>Promise<void>}){
 const [phone,setPhone]=useState('');
 const [check,setCheck]=useState<Awaited<ReturnType<typeof requestCall>>>();
 const [error,setError]=useState('');
 const [pending,setPending]=useState(false);
 const [busy,setBusy]=useState(false);
 const [expires,setExpires]=useState(0);
 const [now,setNow]=useState(Date.now);
 const lock=useRef(false);
 useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer)},[]);
 const remaining=Math.max(0,Math.ceil((expires-now)/1000));
 async function submit(e?:FormEvent){
  e?.preventDefault();
  if(lock.current||disabled)return;
  lock.current=true;setBusy(true);setError('');setPending(false);
  try{
   await beforeLogin?.();
   if(!check){
    const result=await requestCall(phone);
    setCheck(result);setNow(Date.now());setExpires(Date.now()+result.expires_in*1000);
   }else if(await confirmCall(check.challenge)){
    window.location.assign('/onboarding');
   }else setPending(true);
  }catch(e){setError(e instanceof Error?e.message:'Ошибка соединения')}
  finally{lock.current=false;setBusy(false)}
 }
 const submitRef=useRef(submit);submitRef.current=submit;
 useEffect(()=>{
  if(!check)return;
  const verify=()=>{if(document.visibilityState==='visible'&&Date.now()<expires)void submitRef.current()};
  const timer=window.setInterval(verify,8000);
  window.addEventListener('focus',verify);
  window.addEventListener('pageshow',verify);
  document.addEventListener('visibilitychange',verify);
  return()=>{window.clearInterval(timer);window.removeEventListener('focus',verify);window.removeEventListener('pageshow',verify);document.removeEventListener('visibilitychange',verify)};
 },[check,expires]);
 return <form className="authForm" onSubmit={submit}>
  {!check?<label>{en?'Russian mobile number':'Мобильный телефон'}
   <input type="tel" autoComplete="tel" required maxLength={24} placeholder="+7 9XX XXX XX XX" value={phone} onChange={e=>setPhone(e.target.value)}/>
   <small>{en?'A new number creates a separate account.':'Если входили по почте, сначала добавьте номер в настройках своего аккаунта. Без привязки новый номер создаст отдельный аккаунт.'}</small>
  </label>:<div>
   <p>{en?'Call from':'Позвоните с номера'} <strong>{phone}</strong> {en?'to:':'на:'}</p>
   <p><a className="uiButton" href={'tel:'+check.call_phone}>{check.call_phone}</a></p>
   {check.call_phone2&&<p>{en?'Backup number:':'Если не получается дозвониться:'} <a href={'tel:'+check.call_phone2}>{check.call_phone2}</a></p>}
   <small>{en?'After calling, press Check. No code needed.':'После звонка вернитесь сюда. Проверка выполняется автоматически. Вводить код не нужно.'} {remaining>0?remaining+' с':(en?'Request expired':'Время проверки истекло')}</small>
  </div>}
  {pending&&<p role="status">{en?'Call not received yet. Wait a few seconds and check again.':'Звонок ещё не подтверждён. Подождите несколько секунд и проверьте снова.'}</p>}
  {error&&<div className="authError" role="alert">{error}</div>}
  <Button disabled={disabled||busy||!!check&&remaining===0} type="submit">{busy?'…':check?(en?'Check call':'Проверить звонок'):(en?'Get number to call':'Получить номер для звонка')}</Button>
  {check&&<Button type="button" variant="secondary" disabled={busy||remaining>240} onClick={()=>{setCheck(undefined);setError('');setPending(false)}}>{en?'Change number or retry':'Изменить номер или повторить'}</Button>}
  <Button type="button" variant="ghost" disabled={busy} onClick={close}>{en?'Other sign-in methods':'Другие способы входа'}</Button>
 </form>;
}
