'use client';

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? '';
const LEGACY_ACCESS_KEY = 'chat_access_token';
// Access tokens are kept only in JS memory; session persistence uses the
// HttpOnly, Secure and SameSite=Strict rotating refresh cookie.
let memoryAccessToken: string | null = null;
let accessExpiry = 0;
let legacyPurged = false;
function purgeLegacyToken() {
  if (legacyPurged || typeof window === 'undefined') return;
  legacyPurged = true;
  try { window.sessionStorage.removeItem(LEGACY_ACCESS_KEY); } catch {}
}
// Increment on explicit login, logout and successful rotations so an older
// in-flight refresh cannot resurrect credentials after an account switch.
let credentialGeneration = 0;

// A typical route renders AppShell and page content separately. Share a short
// session lookup across these consumers instead of sending 2–4 identical
// authenticated GETs on every navigation. Explicit credential changes clear it.
type CurrentSession = {
  user_id: string; session_id: string; admin_entry?: boolean; admin_password_login?: boolean;
  auth_method: 'legacy' | 'email' | 'phone' | 'yandex' | 'passkey' | 'password'; expires_at: string
};
let sessionLookup: Promise<CurrentSession | null> | null = null;
let sessionUntil = 0;
let sessionGeneration = -1;
const SESSION_LOOKUP_TTL_MS = 8_000;

type SessionPayload = {
  user_id: string;
  session_id: string;
  auth_method: 'legacy' | 'email' | 'phone' | 'yandex' | 'passkey' | 'password';
  access_token: string;
  access_expires_at: string;
};

export type DeviceSession = {
  session_id: string;
  auth_method: 'legacy' | 'email' | 'phone' | 'yandex' | 'passkey' | 'password';
  user_agent: string;
  last_ip: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
};

export type Interest = { slug: string; label_ru: string; label_en: string };
export type Profile = {
  user_id: string;
  username: string;
  display_name: string;
  bio: string;
  interests: string[];
  completed: boolean;
};
export type PublicProfile = {
  user_id: string;
  username: string;
  display_name: string;
  bio: string;
  interests: string[];
  followers_count: number;
  following_count: number;
  is_following: boolean;
  is_blocked: boolean;
  is_self: boolean;
};

export type ChatMessage = {
  id: string;
  chat_id: string;
  sender_id?: string;
  client_message_id: string;
  sequence: number;
  type: 'text' | 'image' | 'system';
  body: string;
  reply_to_id?: string;
  created_at: string;
  edited_at?: string;
  deleted_at?: string;
};

export type ChatSummary = {
  chat_id: string;
  kind: 'direct' | 'group';
  title: string;
  peer_username?: string;
  peer_display_name?: string;
  last_message?: ChatMessage;
  last_read_sequence: number;
  peer_read_sequence?: number;
  request_pending?: boolean;
  unread_count: number;
  updated_at: string;
};

export type Group = {
  chat_id: string;
  title: string;
  description: string;
  role: 'owner' | 'admin' | 'member';
  members_count: number;
};

export type GroupInvitePreview = {
  title: string;
  description: string;
  members_count: number;
};

export type GroupMember = {
  user_id: string;
  username: string;
  display_name: string;
  role: 'owner' | 'admin' | 'member';
};

export function getAccessToken() {
  purgeLegacyToken();
  return memoryAccessToken;
}

let activeUser = '';
let accountEpoch = 0;
// A change of browser account invalidates other tabs. Only send a signal,
// never the account identifier, token or message data. Refreshes stay silent.
const sessionSignal = 'hive:session-boundary';
export function signalSessionBoundary() {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(sessionSignal, crypto.randomUUID());
  } catch {
    try {
      const channel = new BroadcastChannel(sessionSignal);
      channel.postMessage('reset');
      channel.close();
    } catch {}
  }
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  const reset = () => {
    if (!memoryAccessToken && !pendingRefresh) return;
    setAccessToken(null);
    window.location.replace('/login');
  };
  window.addEventListener('storage', event => {
    if (event.key === sessionSignal && event.newValue) reset();
  });
  try {
    const channel = new BroadcastChannel(sessionSignal);
    channel.onmessage = event => { if (event.data === 'reset') reset(); };
  } catch {}
  const resumeSession = () => {
    if(document.hidden || !navigator.onLine || !memoryAccessToken) return;
    if(accessExpiry && Date.now() >= accessExpiry - 60000) void refreshSession().catch(()=>undefined);
  };
  window.addEventListener('online',resumeSession);
  document.addEventListener('visibilitychange',resumeSession);
  window.addEventListener('pageshow', event => {
    resumeSession();
    if (event.persisted) {
      sessionLookup = null;
      sessionUntil = 0;
      const generation=credentialGeneration;
      void getCurrentSession().then(session => { if (!session && memoryAccessToken && generation===credentialGeneration) setAccessToken(null); }).catch(() => undefined);
    }
  });
}

export function currentAccountEpoch() { return accountEpoch; }
export function setAccessToken(token: string | null, user='') {
  const nextUser = token ? user : '';
  if (activeUser !== nextUser || (!token && memoryAccessToken)) accountEpoch++;
  activeUser = nextUser;
  if(typeof window!=='undefined' && typeof navigator!=='undefined' && 'serviceWorker' in navigator) {
    void navigator.serviceWorker.getRegistration().then(r=>{if(activeUser===nextUser)r?.active?.postMessage({type:'account',user_id:nextUser})}).catch(()=>{});
  }
  if(!token){try{for(const k of Object.keys(sessionStorage))if(k.startsWith('hive.vault.'))sessionStorage.removeItem(k);sessionStorage.removeItem("hive.photo.key");indexedDB.deleteDatabase("hive.photos")}catch{}}
  const changed = memoryAccessToken !== token;
  credentialGeneration += 1;
  memoryAccessToken = token;
  accessExpiry = 0;
  sessionLookup = null;
  sessionUntil = 0;
  sessionGeneration = -1;
  purgeLegacyToken();
  // Failed anonymous refresh must not endlessly restart language/session
  // bootstrapping by dispatching null-to-null "auth changed" events.
  if (changed && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event('chat:auth-changed'));
  }
}

async function parseError(response: Response) {
  try {
    const body = await response.json();
    return body?.error?.message ?? 'Request failed';
  } catch {
    return 'Request failed';
  }
}

export async function request(path: string, init: RequestInit = {}, retry = true): Promise<Response> {
  if (!path.startsWith('/api/v1/') || /[\\#\x00-\x1f]/.test(path) ||
      /(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(path.split('?')[0])) {
    throw new Error('Недопустимый адрес API');
  }
  const initialEpoch = accountEpoch;
  const initialOwner = activeUser;
  // A new document/tab has no in-memory token. Restore the persistent
  // HttpOnly cookie before sending concurrent requests with empty credentials.
  if (retry && !getAccessToken() && path !== '/api/v1/auth/refresh') {
    const restored = await refreshSession();
    if (initialOwner && initialEpoch !== accountEpoch) throw new Error('Сеанс изменился');
    // A second tab may rotate access again before this request reaches the API.
    // Permit one normal 401 recovery after a successful cold restoration.
    return request(path, init, !!restored);
  }
  if(retry && getAccessToken() && accessExpiry && Date.now() >= accessExpiry - 30000 && path !== '/api/v1/auth/refresh'){
    await refreshSession();
    if (initialEpoch !== accountEpoch) throw new Error('Сеанс изменился');
  }
  const epoch = accountEpoch;
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.body && !(typeof FormData !== 'undefined' && init.body instanceof FormData) && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');

  const generation=credentialGeneration;
  const owner=activeUser;
  const access = getAccessToken();
  if (access) headers.set('Authorization', `Bearer ${access}`);

  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    signal: init.signal ?? (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined),
    headers,
    credentials: 'include', redirect: 'error',
    cache: 'no-store'
  });

  if (access && epoch !== accountEpoch && response.status !== 401) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error('Сеанс изменился');
  }
  if (response.status === 401 && retry && path !== '/api/v1/auth/refresh') {
    if(generation!==credentialGeneration){
      if (epoch !== accountEpoch) return response;
      if(owner&&owner===activeUser&&getAccessToken())return request(path,init,false);
      return response;
    }
    const refreshed = await refreshSession();
    if (epoch !== accountEpoch) throw new Error('Сеанс изменился');
    if (refreshed && refreshed.access_token === getAccessToken()) return request(path, init, false);
  }
  return response;
}

export async function authenticatedRequest(path: string, init: RequestInit = {}) {
  if (!getAccessToken()) {
    const session = await refreshSession();
    if (!session || session.access_token !== getAccessToken()) throw new Error('Требуется вход');
  }
  const response = await request(path, init);
  if (response.status === 401) throw new Error('Требуется вход');
  return response;
}

export async function startEmailLogin(email: string, method='') {
  const response = await request('/api/v1/auth/email/start', { method: 'POST', body: JSON.stringify({ email,method }) }, false);
  if (!response.ok) throw new Error(await parseError(response));
}

export async function completeEmailLogin(token: string, email = ""): Promise<SessionPayload> {
  const response = await request('/api/v1/auth/email/complete', { method: 'POST', body: JSON.stringify({ token, email }) }, false);
  if (!response.ok) throw new Error(await parseError(response));
  const payload = await response.json() as SessionPayload;
  setAccessToken(payload.access_token,payload.user_id);
    accessExpiry = Date.parse(payload.access_expires_at) || 0;
  signalSessionBoundary();
  return payload;
}

async function passwordAuth(path: string, body: Record<string,string>): Promise<SessionPayload> {
  const response = await request(path, { method: 'POST', body: JSON.stringify(body) }, false);
  if (!response.ok) throw new Error(await parseError(response));
  const payload = await response.json() as SessionPayload;
  setAccessToken(payload.access_token,payload.user_id);
    accessExpiry = Date.parse(payload.access_expires_at) || 0;
  signalSessionBoundary();
  return payload;
}
export function loginWithPassword(email: string,password: string) {
  return passwordAuth('/api/v1/auth/password/login',{email,password});
}
export function completePasswordRegistration(email: string,token: string,password: string) {
  return passwordAuth('/api/v1/auth/password/complete',{email,token,password});
}

export async function startYandexLogin(): Promise<string> {
  const response = await request('/api/v1/auth/yandex/start', {}, false);
  if (!response.ok) throw new Error(await parseError(response));
  const payload = await response.json() as { authorization_url: string };
  return payload.authorization_url;
}

// Refresh tokens rotate on every use. Concurrent API calls must share one
// refresh request or the second request can trigger replay revocation.
let pendingRefresh: Promise<SessionPayload | null> | null = null;

export function refreshSession(): Promise<SessionPayload | null> {
  if (pendingRefresh) return pendingRefresh;
  const expectedGeneration = credentialGeneration;
  const rotate = async (): Promise<SessionPayload | null> => {
    if (credentialGeneration !== expectedGeneration) return null;
    const response = await fetch(`${API_BASE}/api/v1/auth/refresh`, {
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined,
      method: 'POST', credentials: 'include', redirect: 'error', headers: { Accept: 'application/json' }, cache: 'no-store'
    });
    // A different login/logout happened while this cookie rotation was
    // pending. Do not overwrite its local credentials with stale results.
    if (credentialGeneration !== expectedGeneration) return null;
    if (response.status === 401 || response.status === 403) {
      setAccessToken(null);
      return null;
    }
    // A temporary 5xx/outage is not a logout. Preserve the access token so
    // the app can recover without discarding a legitimate user's session.
    if (!response.ok) throw new Error('Сервис авторизации временно недоступен');
    const payload = await response.json() as SessionPayload;
    if (credentialGeneration !== expectedGeneration) return null;
    if(activeUser && activeUser!==payload.user_id){
      // A different account owns the shared cookie. Never replay this tab's writes.
      setAccessToken(null);
      if(typeof window!=='undefined'&&window.location)window.location.replace('/');
      return null;
    }
    setAccessToken(payload.access_token,payload.user_id);
    accessExpiry = Date.parse(payload.access_expires_at) || 0;
    return payload;
  };
  // Refresh cookies rotate on every request. An in-memory promise protects
  // one tab, while Web Locks serializes refresh across tabs in browsers where
  // it is available. Each lock holder reads the latest cookie when fetching.
  const ongoing = typeof navigator !== 'undefined' && typeof navigator.locks?.request === 'function'
    ? navigator.locks.request('chat-hive-session-refresh', { mode: 'exclusive' }, rotate)
    : rotate();
  pendingRefresh = ongoing;
  void ongoing.finally(() => { if (pendingRefresh === ongoing) pendingRefresh = null; }).catch(() => undefined);
  return ongoing;
}

export function getCurrentSession(): Promise<CurrentSession | null> {
  const now = Date.now();
  if (sessionLookup && sessionGeneration === credentialGeneration && now < sessionUntil) {
    return sessionLookup;
  }
  const generation = credentialGeneration;
  const lookup = (async (): Promise<CurrentSession | null> => {
    const response = await request('/api/v1/auth/session');
    if (response.status === 401 || response.status === 403) return null;
    if (!response.ok) throw new Error('Не удалось проверить сессию: сервер временно недоступен');
    return response.json() as Promise<CurrentSession>;
  })();
  sessionLookup = lookup;
  sessionUntil = now + SESSION_LOOKUP_TTL_MS;
  sessionGeneration = generation;
  // Never cache transient outages. A cookie refresh may increment the token
  // generation in flight; those old replies must never repopulate a new login.
  void lookup.catch(() => {
    if (sessionLookup === lookup) { sessionLookup = null; sessionUntil = 0; }
  });
  return lookup;
}

export async function listSessions(): Promise<{ items: DeviceSession[]; current_session_id: string }> {
  const response = await request('/api/v1/auth/sessions');
  if (!response.ok) throw new Error(await parseError(response));
  return response.json() as Promise<{ items: DeviceSession[]; current_session_id: string }>;
}

export async function revokeSession(sessionId: string, isCurrent = false) {
  const response = await request(`/api/v1/auth/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
  if (!response.ok && response.status !== 404) throw new Error(await parseError(response));
  if (isCurrent) { setAccessToken(null); signalSessionBoundary(); }
}

export async function listInterests(): Promise<Interest[]> {
  const response = await request('/api/v1/onboarding/interests', {}, false);
  if (!response.ok) throw new Error(await parseError(response));
  const payload = await response.json() as { items: Interest[] };
  return payload.items;
}

export async function getProfile(): Promise<Profile> {
  const response = await request('/api/v1/me/profile');
  // The backend returns a profile for every authenticated user, including
  // those who have not completed onboarding. A 503 or expired session must
  // not masquerade as a missing/empty profile and reset onboarding state.
  if (!response.ok) throw new Error(await parseError(response));
  return response.json() as Promise<Profile>;
}

export async function completeOnboarding(input: { username: string; display_name: string; bio: string; interests: string[] }): Promise<Profile> {
  const response = await request('/api/v1/me/onboarding', { method: 'PUT', body: JSON.stringify(input) });
  if (!response.ok) throw new Error(await parseError(response));
  return response.json() as Promise<Profile>;
}

export async function getPublicProfile(username: string): Promise<PublicProfile> {
  const response = await request(`/api/v1/profiles/${encodeURIComponent(username)}`);
  if (!response.ok) throw new Error(await parseError(response));
  return response.json() as Promise<PublicProfile>;
}

export async function setFollow(username: string, follow: boolean) {
  const response = await request(`/api/v1/profiles/${encodeURIComponent(username)}/follow`, { method: follow ? 'POST' : 'DELETE' });
  if (!response.ok) throw new Error(await parseError(response));
}

export async function setBlock(username: string, block: boolean) {
  const response = await request(`/api/v1/profiles/${encodeURIComponent(username)}/block`, { method: block ? 'POST' : 'DELETE' });
  if (!response.ok) throw new Error(await parseError(response));
}

export async function listChats(before = ''): Promise<ChatSummary[]> {
  const query = before ? `?before=${encodeURIComponent(before)}` : '';
  const response = await request(`/api/v1/chats${query}`);
  if (!response.ok) throw new Error(await parseError(response));
  const payload = await response.json() as { items: ChatSummary[] };
  return payload.items;
}

export async function ensureDirectChat(username: string): Promise<ChatSummary> {
  const response = await request('/api/v1/chats/direct', { method: 'POST', body: JSON.stringify({ username }) });
  if (!response.ok) throw new Error(await parseError(response));
  return response.json() as Promise<ChatSummary>;
}

export async function listMessages(chatId: string, beforeSequence?: number, limit = 50): Promise<ChatMessage[]> {
  const params = new URLSearchParams();
  if (beforeSequence) params.set('before_sequence', String(beforeSequence));
  params.set('limit', String(Math.min(100, Math.max(1, limit))));
  const response = await request(`/api/v1/chats/${encodeURIComponent(chatId)}/messages?${params.toString()}`);
  if (!response.ok) throw new Error(await parseError(response));
  const payload = await response.json() as { items: ChatMessage[] };
  return payload.items;
}

export async function sendTextMessage(chatId: string, text: string, clientMessageId = crypto.randomUUID(), replyToId = '', expectedSender?: string): Promise<{ message: ChatMessage; duplicate: boolean }> {
  const response = await request(`/api/v1/chats/${encodeURIComponent(chatId)}/messages`, {
    method: 'POST',
    body: JSON.stringify({ client_message_id: clientMessageId, text, reply_to_id: replyToId, expected_sender_id: expectedSender })
  });
  if (!response.ok) {
    const permanent = [400,403,404,409,413,422].includes(response.status);
    throw Object.assign(new Error(await parseError(response)), { permanent });
  }
  return response.json() as Promise<{ message: ChatMessage; duplicate: boolean }>;
}

export async function markChatRead(chatId: string, sequence: number) {
  const response = await request(`/api/v1/chats/${encodeURIComponent(chatId)}/read`, {
    method: 'POST', body: JSON.stringify({ sequence })
  });
  if (!response.ok) throw new Error(await parseError(response));
  const reader=activeUser;
  if(typeof navigator!=='undefined' && 'serviceWorker' in navigator) {
    void navigator.serviceWorker.getRegistration().then(r=>r?.active?.postMessage({type:'read',user_id:reader,chat_id:chatId,sequence})).catch(()=>{});
  }
}

export async function createGroup(input: { title: string; description: string }): Promise<Group> {
  const response = await request('/api/v1/groups', { method: 'POST', body: JSON.stringify(input) });
  if (!response.ok) throw new Error(await parseError(response));
  return response.json() as Promise<Group>;
}

export async function getGroup(chatId: string): Promise<Group> {
  const response = await request(`/api/v1/groups/${encodeURIComponent(chatId)}`);
  if (!response.ok) throw new Error(await parseError(response));
  return response.json() as Promise<Group>;
}

export async function listGroupMembers(chatId: string): Promise<GroupMember[]> {
  const response = await request(`/api/v1/groups/${encodeURIComponent(chatId)}/members`);
  if (!response.ok) throw new Error(await parseError(response));
  const payload = await response.json() as { items: GroupMember[] };
  return payload.items;
}

export async function setGroupMemberRole(chatId: string, username: string, role: 'admin' | 'member') {
  const response = await request(`/api/v1/groups/${encodeURIComponent(chatId)}/members/${encodeURIComponent(username)}/role`, { method: 'PUT', body: JSON.stringify({ role }) });
  if (!response.ok) throw new Error(await parseError(response));
}

export async function removeGroupMember(chatId: string, username: string) {
  const response = await request(`/api/v1/groups/${encodeURIComponent(chatId)}/members/${encodeURIComponent(username)}`, { method: 'DELETE' });
  if (!response.ok) throw new Error(await parseError(response));
}

export async function leaveGroup(chatId: string) {
  const response = await request(`/api/v1/groups/${encodeURIComponent(chatId)}/leave`, { method: 'POST' });
  if (!response.ok) throw new Error(await parseError(response));
}

export async function createGroupInvite(chatId: string, ttlHours = 168, maxUses = 0): Promise<string> {
  const response = await request(`/api/v1/groups/${encodeURIComponent(chatId)}/invites`, { method: 'POST', body: JSON.stringify({ ttl_hours: ttlHours, max_uses: maxUses }) });
  if (!response.ok) throw new Error(await parseError(response));
  const payload = await response.json() as { token: string };
  return payload.token;
}

export async function getGroupInvitePreview(token: string): Promise<GroupInvitePreview> {
  const response = await fetch(`${API_BASE}/api/v1/groups/invites/${encodeURIComponent(token)}/preview`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    credentials: 'omit',
    cache: 'no-store'
  });
  if (!response.ok) throw new Error(await parseError(response));
  return response.json() as Promise<GroupInvitePreview>;
}

export async function joinGroupByInvite(token: string): Promise<Group> {
  const response = await request('/api/v1/groups/join', { method: 'POST', body: JSON.stringify({ token }) });
  if (!response.ok) throw new Error(await parseError(response));
  return response.json() as Promise<Group>;
}
export type Language = 'ru' | 'en';
export async function getLanguagePreference(): Promise<Language> {
  const response = await request('/api/v1/me/preferences');
  if (!response.ok) throw new Error(await parseError(response));
  const data = await response.json() as { language: string };
  return data.language === 'en' ? 'en' : 'ru';
}
export async function saveLanguagePreference(language: Language): Promise<Language> {
  const response = await request('/api/v1/me/preferences', {
    method: 'PUT', body: JSON.stringify({ language })
  });
  if (!response.ok) throw new Error(await parseError(response));
  const data = await response.json() as { language: string };
  return data.language === 'en' ? 'en' : 'ru';
}

export async function phoneEnabled() {
  const res = await request('/api/v1/auth/phone', {}, false);
  return res.ok && (await res.json()).enabled === true;
}

export async function requestCall(phone: string): Promise<{challenge:string;call_phone:string;call_phone2?:string;expires_in:number}> {
  const res = await request('/api/v1/auth/phone/start', {method:'POST', body:JSON.stringify({phone})}, false);
  if (!res.ok) throw new Error(await parseError(res));
  return await res.json();
}

export async function confirmCall(challenge: string, code = "") {
  const res = await request('/api/v1/auth/phone/complete', {method:'POST',body:JSON.stringify({challenge,code})}, false);
  if (!res.ok) throw new Error(await parseError(res));
  if (res.status === 202) return false;
  const session=await res.json();
  setAccessToken(session.access_token,session.user_id);
  accessExpiry = Date.parse(session.access_expires_at) || 0;
  signalSessionBoundary();
  return true;
}

export async function chatTool<T>(path:string, body?:object, method=body?'POST':'GET'):Promise<T>{
  const response=await request('/api/v1/'+path,{method,body:body?JSON.stringify(body):undefined});
  if(!response.ok) throw new Error(response.status===429?'Слишком часто. Повторите позже.':await parseError(response));
  return response.json();
}
