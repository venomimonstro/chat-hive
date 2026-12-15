'use client';

import { FormEvent, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {PhoneLogin} from './PhoneLogin';
import {phoneEnabled} from '../../lib/api';
import { Button, Surface } from '../../components/ui';
import { completeEmailLogin, startEmailLogin, startYandexLogin } from '../../lib/api';
import { rememberReturnTo } from '../../lib/returnTo';
import { loginWithPasskey } from '../../lib/passkeys';
import { recordGrowthEvent } from '../../lib/growth';
import { useLanguage } from '../../lib/language';

export function LoginForm() {
  const { t,language } = useLanguage();
  const [available,setAvailable]=useState(false);
  const [phone,setPhone]=useState(false);
  useEffect(()=>{void phoneEnabled().then(setAvailable).catch(()=>setAvailable(false));},[]);
  const params = useSearchParams();
  const [method,select]=useState('');
  const [code,setCode]=useState("");
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'yandex' | 'passkey'>('idle');
  const [error, setError] = useState('');

  useEffect(() => {
    rememberReturnTo(params.get('next'));
  }, [params]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (status !== 'idle') return;
    setStatus('sending');
    setError('');
    try {
      void recordGrowthEvent('login_started');
      const choice=(event.nativeEvent as SubmitEvent).submitter?.getAttribute('value')||'';
      select(choice);setCode('');await startEmailLogin(email,choice);
      setStatus('sent');
    } catch (err) {
      setStatus('idle');
      setError(err instanceof Error ? err.message : 'Не удалось отправить ссылку');
    }
  }

  async function passkeyLogin() {
    if (status !== 'idle') return;
    setStatus('passkey');
    setError('');
    try {
      void recordGrowthEvent('login_started');
      await loginWithPasskey();
      window.location.assign('/onboarding');
    } catch (err) {
      setStatus('idle');
      setError(err instanceof Error ? err.message : 'Вход с passkey временно недоступен');
    }
  }

  async function loginWithYandex() {
    if (status !== 'idle') return;
    setStatus('yandex');
    setError('');
    try {
      void recordGrowthEvent('login_started');
      const authorizationURL = await startYandexLogin();
      window.location.assign(authorizationURL);
    } catch (err) {
      setStatus('idle');
      setError(err instanceof Error ? err.message : 'Вход через Яндекс временно недоступен');
    }
  }

  if (status === 'sent') {
    return (
      <Surface className="authCard">
        <div className="authMark">✓</div>
        <span className="eyebrow">CHAT</span>
        <h1>{t.checkMail}</h1>
        <p>{method==='link'?'Откройте одноразовую ссылку из письма для':method==='code'?'Введите код из письма для':'Проверьте почту'} <strong>{email}</strong>.</p>
        {method!=='link'&&<form onSubmit={async e=>{e.preventDefault();try{await completeEmailLogin(code.trim().toUpperCase());window.location.replace('/onboarding')}catch{setError('Проверьте код или запросите новое письмо')}}}>
          <input required autoComplete="one-time-code" aria-label="Код из письма" placeholder="Код из письма" value={code} onChange={e=>setCode(e.target.value)} maxLength={13} minLength={13}/>
          <Button type="submit" fullWidth>Войти по коду</Button>
          <p role="alert">{error}</p>
        </form>}
        <Button variant="secondary" fullWidth onClick={() => setStatus('idle')}>{t.changeEmail}</Button>
      </Surface>
    );
  }

  return (
    <Surface className="authCard">
      <span className="eyebrow">CHAT</span>
      <h1>{t.login}</h1>
      {phone ? <PhoneLogin en={language==='en'} close={()=>setPhone(false)}/> : <>
      {available&&<Button fullWidth disabled={status!=='idle'} onClick={()=>setPhone(true)}>{language==='en'?'Sign in by phone':'Войти по номеру телефона'}</Button>}
      <p>{t.loginIntro}</p>
      <small>Для защиты от мошенничества сообщения проверяются по стоп-словам. Владелец сервиса может просматривать и искать переписку. Доступ регистрируется.</small>
      <form className="authForm" onSubmit={submit}>
        <label>
          <span>{t.email}</span>
          <input
            type="email"
            autoComplete="email"
            inputMode="email"
            required
            maxLength={254}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="name@example.com"
          />
        </label>
        {error ? <div className="authError" role="alert">{error}</div> : null}
        <Button type="submit" fullWidth disabled={status !== 'idle'}>
          {status === 'sending' ? t.sendingLink : t.continue}
        </Button>
        <button type="submit" className="uiButton" value="link" disabled={status!=='idle'}>Получить ссылку на почту</button>
        <button type="submit" className="uiButton" value="code" disabled={status!=='idle'}>Получить код на почту</button>
      </form>
      <div className="authDivider"><span>{t.or}</span></div>
      <Button variant="secondary" fullWidth disabled={status !== 'idle'} onClick={passkeyLogin}>
        {status === 'passkey' ? t.verifying : t.passkey}
      </Button>
      <Button variant="secondary" fullWidth disabled={status !== 'idle'} onClick={loginWithYandex}>
        {status === 'yandex' ? t.openingYandex : t.yandex}
      </Button>
      </>}
      <small>{t.terms}</small>
    </Surface>
  );
}
