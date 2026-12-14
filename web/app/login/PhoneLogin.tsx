'use client';
import {FormEvent,useEffect,useRef,useState} from 'react';
import {Button} from '../../components/ui';
import {confirmCall,requestCall} from '../../lib/api';

export function PhoneLogin({en,close}:{en:boolean;close:()=>void}){
  const [phone,setPhone]=useState('');
  const [challenge,setChallenge]=useState('');
  const [code,setCode]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [until,setUntil]=useState(0);
  const [now,setNow]=useState(Date.now);
  const lock=useRef(false);
  useEffect(()=>{
    if(!until)return;
    const id=setInterval(()=>setNow(Date.now()),1000);
    return ()=>clearInterval(id);
  },[until]);
  const wait=Math.max(0,Math.ceil((until-now)/1000));
  async function submit(e:FormEvent){
    e.preventDefault();
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');
    try{
      if(!challenge){
        const id=await requestCall(phone);
        setChallenge(id);setNow(Date.now());setUntil(Date.now()+60000);
      }else{
        await confirmCall(challenge,code);
        window.location.assign('/onboarding');
      }
    }catch(e){setError(e instanceof Error?e.message:'Ошибка соединения');}
    finally{lock.current=false;setBusy(false);}
  }
  return <form className="authForm" onSubmit={submit}>
    {challenge?<label key="code">
      {en?'Enter the last four digits of the number calling':'Последние 4 цифры номера, с которого звонят на'} {phone}
      <input type="text" inputMode="numeric" autoComplete="one-time-code" autoFocus required pattern="[0-9]{4}" maxLength={4} value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,''))}/>
      <small>{en?'No need to answer. Valid for 3 minutes.':'Отвечать не нужно. Код действует 3 минуты.'}</small>
    </label>:<label key="phone">
      {en?'Russian mobile number':'Мобильный телефон'}
      <input type="tel" inputMode="tel" autoComplete="tel" autoFocus required maxLength={24} placeholder="+7 9XX XXX XX XX" value={phone} onChange={e=>setPhone(e.target.value)}/>
      <small>{en?'A new number creates a separate account.':'Новый номер создаст отдельный аккаунт. Если раньше входили по почте, используйте её.'}</small>
    </label>}
    {error&&<div className="authError" role="alert">{error}</div>}
    <Button disabled={busy} type="submit">{busy?'…':challenge?(en?'Verify':'Подтвердить'):(en?'Call me':'Получить звонок')}</Button>
    {challenge&&<Button type="button" variant="secondary" disabled={busy||wait>0} onClick={()=>{setChallenge('');setCode('');setError('');}}>{en?'Change number or retry':'Изменить номер или повторить'} {wait>0?wait+' с':''}</Button>}
    <Button type="button" variant="ghost" disabled={busy} onClick={close}>{en?'Other sign-in methods':'Другие способы входа'}</Button>
  </form>;
}
