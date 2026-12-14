'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { completeEmailLogin } from '../../../lib/api';
import { useLanguage } from '../../../lib/language';

export function AuthCallback() {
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
    if (!value) return;
    token.current = '';
    setBusy(true);
    try {
      await completeEmailLogin(value);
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
      <h1>{en ? 'Sign in to CHAT Hive' : 'Войти в CHAT Hive'}</h1>
      <p>{en ? 'Continue only if you requested this link yourself.' : 'Продолжайте, только если сами запросили письмо на свою почту.'}</p>
      <button className="uiButton uiButton--primary" onClick={confirmLogin}>{en ? 'Continue' : 'Подтвердить вход'}</button>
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
