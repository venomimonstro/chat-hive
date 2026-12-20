'use client';

import { getAccessToken, refreshSession } from './api';

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? '';

function base64UrlToBytes(value: string) {
  const padding = '='.repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

async function accessToken() {
  let token = getAccessToken();
  if (!token) token = (await refreshSession())?.access_token ?? null;
  return token;
}

async function authRequest(path: string, init: RequestInit) {
  let token = await accessToken();
  if (!token) return null;
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  headers.set('Content-Type', 'application/json');
  let response = await fetch(`${API_BASE}${path}`, { ...init, headers, credentials: 'include' });
  if (response.status === 401) {
    const refreshed = await refreshSession();
    if (!refreshed) return null;
    token = refreshed.access_token;
    headers.set('Authorization', `Bearer ${token}`);
    response = await fetch(`${API_BASE}${path}`, { ...init, headers, credentials: 'include' });
  }
  return response;
}

export function pushAvailable() {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export async function enablePush(ask=true) {
  if (!pushAvailable()) throw new Error('Push-уведомления пока недоступны');
  const permission = ask ? await Notification.requestPermission() : Notification.permission;
  if (permission !== 'granted') throw new Error('Разрешение на уведомления не выдано');
  const keyResponse=await authRequest('/api/v1/notifications/key',{method:'GET'});
  if(!keyResponse?.ok)throw Error(keyResponse?.status===401?'Требуется авторизация':'Сервер push-уведомлений недоступен');
  const keyData=await keyResponse.json();
  const publicKey=keyData.key;
  if(typeof publicKey!=='string'||!publicKey)throw Error('На сервере не настроен ключ push-уведомлений');
  const registration = await Promise.race([navigator.serviceWorker.ready,new Promise<never>((_,reject)=>setTimeout(()=>reject(Error('Обновите страницу')),10000))]);
  let subscription = await registration.pushManager.getSubscription();
  const existing=subscription?.options.applicationServerKey;
  if(subscription&&existing&&new Uint8Array(existing).join()!==base64UrlToBytes(publicKey).join()){
    await subscription.unsubscribe();subscription=null;
  }
  if (!subscription && !ask) return null;
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: base64UrlToBytes(publicKey)
    });
  }
  const json = subscription.toJSON();
  if(!json.keys?.p256dh||!json.keys?.auth)throw Error('Браузер не создал ключи подписки. Повторите подключение.');
  const response = await authRequest('/api/v1/notifications/push-subscription', {
    method: 'PUT',
    body: JSON.stringify({ endpoint: subscription.endpoint, keys: { p256dh: json.keys?.p256dh ?? '', auth: json.keys?.auth ?? '' } })
  });
  if (!response) throw new Error('Требуется вход');
  if (!response.ok) throw new Error('Не удалось включить push-уведомления');
  registration.active?.postMessage({type:'account',user_id:keyData.user_id});
  return subscription;
}

export async function disablePush() {
  if (!('serviceWorker' in navigator)) return;
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return;
  const endpoint = subscription.endpoint;
  const response = await authRequest('/api/v1/notifications/push-subscription', { method: 'DELETE', body: JSON.stringify({ endpoint }) });
  // Do not unsubscribe only in the browser if the backend has not revoked
  // the stored endpoint. Otherwise the UI would claim success while the
  // account still has an active server-side notification subscription.
  if (!response) throw new Error('Для отключения push-уведомлений необходимо войти в аккаунт');
  if (!response.ok && response.status !== 404) throw new Error('Не удалось отключить push-уведомления');
  registration.active?.postMessage({type:'reset'});
  const unsubscribed = await subscription.unsubscribe();
  if (!unsubscribed) throw new Error('Не удалось удалить push-подписку из браузера');
}
