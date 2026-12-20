'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { completeEmailLogin } from '../../../lib/api';
import {LegalAcceptance} from '../../../components/LegalAcceptance';
import {loadLegal,prepareLegal,LegalBundle} from '../../../lib/legal';
import { useLanguage } from '../../../lib/language';

export function AuthCallback() {
  const [legal,setLegal]=useState<LegalBundle>();
  const [terms,setTerms]=useState(true);
  const [consent,setConsent]=useState(false);
  const [legalError,setLegalError]=useState('');
  useEffect(()=>{loadLegal().then(setLegal).catch(e=>setLegalError(e.message))},[]);
  const allowed=!!legal&&terms&&(!legal.active||consent);
  const { language } = useLanguage();
  const en = language === 'en';
  const token = useRef("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const [error, setError] = useState('');

  useEffect(() => {
    if (token.current) return;
    const url = new URL(window.location.href);
    token.current = new URLSearchParams(url.hash.slice(1)).get('token') || url.searchParams.get('token') || '';
    window.history.replaceState(window.history.state, '', url.pathname);
    if (!token.current) setError('Ссылка для входа некорректна.');
  }, []);

  async function confirmLogin() {
    const value = token.current;
    if (!value||!allowed||!legal) return;
    setBusy(true);
    try {
      await prepareLegal(legal);
      await completeEmailLogin(value);
      token.current = "";
      router.replace('/onboarding');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось войти');
    }
  }

  if (error) {
    return (
      <div className="authCallbackState">
        <div className="authMark authMark--error">!</div>
        <h1>{en ? 'Sign-in failed' : 'Не удалось войти'}</h1>
        <p>{error}</p>
        <a className="uiButton uiButton--primary" href="/login">{en ? 'Get a new link' : 'Получить новую ссылку'}</a>
      </div>
    );
  }

  if (!busy) return (
    <div className="authCallbackState">
      <h1>{en ? 'Sign in to AIOSAY' : 'Войти в AIOSAY'}</h1>
      <p>{en ? 'Continue only if you requested this link yourself.' : 'Продолжайте, только если сами запросили письмо на свою почту.'}</p>
      <LegalAcceptance bundle={legal} terms={terms} consent={consent} onTerms={setTerms} onConsent={setConsent} error={legalError}/>
      <button disabled={!allowed} className="uiButton uiButton--primary" onClick={confirmLogin}>{en ? 'Continue' : 'Подтвердить вход'}</button>
    </div>
  );

  return (
    <div className="authCallbackState" role="status" aria-live="polite">
      <div className="authSpinner" aria-hidden="true" />
      <h1>{en ? 'Signing in…' : 'Входим в CHAT…'}</h1>
      <p>{en ? 'Verifying your one-time link and creating a secure session.' : 'Проверяем одноразовую ссылку и создаём защищённую сессию.'}</p>
    </div>
  );
}
