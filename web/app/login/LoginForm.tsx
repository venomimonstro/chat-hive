'use client';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {LegalAcceptance} from '../../components/LegalAcceptance';
import {loadLegal,prepareLegal,LegalBundle} from '../../lib/legal';
import {PhoneLogin} from './PhoneLogin';
import {phoneEnabled} from '../../lib/api';
import { Button, Surface } from '../../components/ui';
import { completeEmailLogin, startEmailLogin, loginWithPassword, completePasswordRegistration } from '../../lib/api';
import { rememberReturnTo } from '../../lib/returnTo';
import { loginWithPasskey } from '../../lib/passkeys';
import { recordGrowthEvent } from '../../lib/growth';

type Mode = 'password' | 'code' | 'register' | 'reset';

function friendlyError(err: unknown) {
  const message = err instanceof Error ? err.message : '';
  if (/Too many requests|Try again later/i.test(message)) return 'Сервис временно недоступен или слишком много попыток. Попробуйте позже.';
  if (/invalid|expired/i.test(message)) return 'Проверьте введённые данные или запросите новый код.';
  if (/[а-яё]/i.test(message)) return message;
  return 'Не удалось выполнить запрос. Повторите позже.';
}
export function LoginForm() {
  const [legal,setLegal]=useState<LegalBundle>();
  const [legalError,setLegalError]=useState('');
  const [terms,setTerms]=useState(true);
  const [consent,setConsent]=useState(false);
  const prepared=useRef(0);
  const canLogin=!!legal&&terms&&(!legal.active||consent);
  useEffect(()=>{loadLegal().then(setLegal).catch(e=>setLegalError(e.message))},[]);
  async function beforeLogin(){
    if(!canLogin||!legal)throw new Error('Примите условия и отдельно подтвердите согласие на обработку данных');
    if(Date.now()>prepared.current){await prepareLegal(legal);prepared.current=Date.now()+10*60*1000;}
  }
  const params=useSearchParams();
  const [callAvailable,setCallAvailable]=useState(false);
  const [phoneMode,setPhoneMode]=useState(false);
  useEffect(()=>{phoneEnabled().then(setCallAvailable).catch(()=>{});},[]);
  const [mode,setMode]=useState<Mode>('password');
  const [sent,setSent]=useState(false);
  const [email,setEmail]=useState('');
  const [code,setCode]=useState('');
  const [password,setPassword]=useState('');
  const [confirmation,setConfirmation]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [until,setUntil]=useState(0);
  const [now,setNow]=useState(Date.now());
  const lock=useRef(false);
  const remaining=Math.max(0,Math.ceil((until-now)/1000));
  const setup=mode==='register'||mode==='reset';
  useEffect(()=>{rememberReturnTo(params.get('next'));},[params]);
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return ()=>clearInterval(timer);},[]);
  function switchMode(next: Mode){
    if(lock.current)return;
    setMode(next);setSent(false);setCode('');setPassword('');setConfirmation('');setError('');
  }
  async function run(action:()=>Promise<void>){
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');
    try{await beforeLogin();await action();}catch(err){setError(friendlyError(err));}
    finally{lock.current=false;setBusy(false);}
  }
  async function send(){
    await run(async()=>{
      void recordGrowthEvent('login_started');
      await startEmailLogin(email,'code');
      setSent(true);setCode('');setNow(Date.now());setUntil(Date.now()+60000);
    });
  }
  async function submit(event: FormEvent){
    event.preventDefault();
    if(mode!=='password'&&!sent){await send();return;}
    if(setup&&password!==confirmation){setError('Пароли не совпадают');return;}
    await run(async()=>{
      if(mode==='password')await loginWithPassword(email,password);
      else if(setup)await completePasswordRegistration(email,code.trim().toUpperCase(),password);
      else await completeEmailLogin(code.trim(),email);
      window.location.replace('/onboarding');
    });
  }
  return <Surface className="authCard">
    <span className="eyebrow">AIOSAY</span>
    <LegalAcceptance bundle={legal} terms={terms} consent={consent} error={legalError} onTerms={v=>{setTerms(v);prepared.current=0}} onConsent={v=>{setConsent(v);prepared.current=0}}/>
    {phoneMode?<><h1>Вход по телефону</h1><PhoneLogin en={false} disabled={!canLogin} beforeLogin={beforeLogin} close={()=>setPhoneMode(false)}/></>:<>
    <h1>{mode==='register'?'Регистрация':mode==='reset'?'Новый пароль':'Вход'}</h1>
    <p>{sent?'Введите код из письма. Он действителен 5 минут.':setup?'Подтвердите электронную почту и создайте пароль.':mode==='code'?'Получите одноразовый код на почту.':'Войдите с электронной почтой и паролем.'}</p>
    <form className="authForm" onSubmit={submit}>
      <label><span>Электронная почта</span><input type="email" autoComplete="email" maxLength={254} required disabled={sent||busy} value={email} onChange={e=>setEmail(e.target.value)} placeholder="name@example.com"/></label>
      {sent&&<label><span>Код из письма</span><input autoComplete="one-time-code" required disabled={busy} inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,''))} placeholder="Введите код"/></label>}
      {(mode==='password'||(sent&&setup))&&<label><span>{setup?'Новый пароль (от 12 символов)':'Пароль'}</span><input type="password" autoComplete={setup?'new-password':'current-password'} required minLength={setup?12:undefined} maxLength={512} disabled={busy} value={password} onChange={e=>setPassword(e.target.value)}/></label>}
      {sent&&setup&&<label><span>Повторите пароль</span><input type="password" autoComplete="new-password" required minLength={12} maxLength={512} disabled={busy} value={confirmation} onChange={e=>setConfirmation(e.target.value)}/></label>}
      {error&&<div className="authError" role="alert">{error}</div>}
      <Button type="submit" fullWidth disabled={busy||!canLogin}>{busy?'Подождите…':mode==='password'?'Войти':!sent?'Получить код':setup?'Подтвердить и сохранить пароль':'Войти по коду'}</Button>
      {sent&&<Button type="button" variant="secondary" fullWidth disabled={busy||!canLogin||remaining>0} onClick={()=>void send()}>{remaining?'Повторная отправка через '+remaining+' сек.':'Отправить код повторно'}</Button>}
    </form>
    {mode!=='password'&&<Button variant="secondary" fullWidth disabled={busy||!canLogin} onClick={()=>switchMode('password')}>Назад ко входу</Button>}
    {mode==='password'&&<>
      <Button variant="secondary" fullWidth disabled={busy||!canLogin} onClick={()=>switchMode('code')}>Войти по коду из письма</Button>
      <Button variant="secondary" fullWidth disabled={busy||!canLogin} onClick={()=>switchMode('register')}>Создать аккаунт</Button>
      <button type="button" className="uiButton" disabled={busy||!canLogin} onClick={()=>switchMode('reset')}>Забыли пароль?</button>
      <Button variant="secondary" fullWidth disabled={busy||!canLogin} onClick={()=>void run(async()=>{await loginWithPasskey();window.location.assign('/onboarding');})}>Войти с ключом доступа</Button>
    </>}
    {callAvailable&&<Button variant="secondary" fullWidth disabled={busy||!canLogin} onClick={()=>setPhoneMode(true)}>Войти по звонку со своего телефона</Button>}
    </>}
    <small>Для защиты от мошенничества сообщения проверяются по стоп-словам. Владелец сервиса может просматривать и искать переписку. Доступ регистрируется.</small>
  </Surface>;
}
