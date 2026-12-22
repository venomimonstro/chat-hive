'use client';

import {AdminEntry} from '../components/AdminEntry';
import {savePrivate,readPrivate} from '../lib/tabVault';
import {Favorites} from '../components/Favorites';
import { FormEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {TabAlerts} from '../components/TabAlerts';
import {Rooms} from '../components/Rooms';
import {GroupMember,listGroupMembers,getGroup} from '../lib/api';
import {Attach,Content} from '../components/Transfer';
import {Sticker,stickerPacks} from '../components/Stickers';
import {HistorySearch} from '../components/ChatTools';
import {chatTool} from '../lib/api';
import { ChatIcon } from '../components/ChatIcon';
import { AppShell } from '../components/AppShell';
import { Avatar, Badge, Button, IconButton, Skeleton } from '../components/ui';
import {
  ChatMessage, ChatSummary, ensureDirectChat, getAccessToken, getCurrentSession, listChats, listMessages,
  markChatRead, sendTextMessage
} from '../lib/api';
import { deleteChatMessage, editChatMessage } from '../lib/messageActions';
import {
  enqueueOutbox, findOutbox, listOutbox, OutboxItem, removeOutbox, pauseOutbox
} from '../lib/outbox';
import type { RealtimeEvent } from '../lib/realtime';
import { reconcileTimeline } from '../lib/messageTimeline';
import { nextOutboxRetry, readyForOutboxRetry, RetryState } from '../lib/outboxRetry';
import { useLanguage, type Language } from '../lib/language';
import { currentMessagePageSize as networkPageSize } from '../lib/networkBudget';
import { getEffectiveDataMode } from '../lib/dataSaver';
function currentMessagePageSize(){return getEffectiveDataMode()==='normal'?networkPageSize():24}
import { scopedChatMessages, canCacheChatMessages } from '../lib/chatIsolation';

type LocalMessage = ChatMessage & { local_status?: 'sending' | 'failed' };
// Adaptive limits reduce initial JSON cost on slow connections.
const HISTORY_CACHE_LIMIT = 8;
type CachedHistory = { messages: LocalMessage[]; hasOlder: boolean };

function chatName(chat: ChatSummary) {
  return chat.kind === 'direct' ? (chat.peer_display_name || chat.peer_username || 'Диалог') : (chat.title || 'Группа');
}

function formatTime(value?: string, language: Language = 'ru') {
  if (!value) return '';
  const date = new Date(value);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return date.toLocaleTimeString(language === 'en' ? 'en-US' : 'ru-RU', { hour: '2-digit', minute: '2-digit' });
  return date.toLocaleDateString(language === 'en' ? 'en-US' : 'ru-RU', { day: '2-digit', month: '2-digit' });
}

function replaceChatQuery(chatID?: string, push = false) {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (chatID) url.searchParams.set('chat', chatID);
  else url.searchParams.delete('chat');
  window.history[push ? 'pushState' : 'replaceState']({hiveChat: Boolean(chatID && (push || window.history.state?.hiveChat))}, '', `${url.pathname}${url.search}${url.hash}`);
}

export function ChatsClient() {
  const { language, t } = useLanguage();
  const [scope,setScope]=useState('');
  const [userId, setUserId] = useState('');
  const [moreChats,setMoreChats] = useState(false);
  const [paging,setPaging] = useState(false);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [selected, setSelected] = useState<ChatSummary | null>(null);
  const [messages, setMessages] = useState<LocalMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [messageLoading, setMessageLoading] = useState(false);
  const [olderLoading, setOlderLoading] = useState(false);
  const [hasOlder, setHasOlder] = useState(false);
  const [folder,setFolder]=useState('all');
  const [finding,find]=useState(false);
  const [emoji,pick]=useState(false);
  const [emojiCategory,setEmojiCategory]=useState(0);
  const [stickerPack,setStickerPack]=useState(0);
  const [recentEmoji,setRecentEmoji]=useState<string[]>([]);
  const emojiGroups=[['😀','😃','😄','😁','😆','😅','😂','🤣','😊','😉','😍','🥰','😘','😎','🥳','🤔','🙄','😏','😢','😭','😱','😴','😇','😡','🤩','😋','🤗','🫡'],['👍','👎','👏','🙌','🙏','👌','✌️','🤝','💪','👋','🤞','🫶'],['❤️','💙','💚','💜','🖤','🤍','💔','💕','💖','🔥','💯','✅','✨','🎉','🎁','🌹'],['☕','🍕','🍔','🍰','🍎','🐱','🐶','🌞','🌙','🌈','🚀','🚗','⚽','🎵','🏠','💻']];
  const emojiSelection=useRef({start:0,end:0});
  const [forward,share]=useState<LocalMessage|null>(null);
  const touch=useRef<{x:number;y:number}|null>(null);
  const [search, setSearch] = useState('');
  const [resolved,resolveContact]=useState<{owner:string;query:string;username:string;name:string}>();
  const [invitations,countRequests]=useState(0);
  useEffect(()=>{
    let active=true;
    if(!userId)return;
    async function check(){
      if(document.hidden||!navigator.onLine)return;
      try{
        const data=await chatTool<{items:unknown[]}>('message-requests?limit=50');
        if(active)countRequests(data.items?.length||0);
      }catch{}
    }
    void check();
    const timer=setInterval(check,30000);
    document.addEventListener('visibilitychange',check);
    return()=>{active=false;clearInterval(timer);document.removeEventListener('visibilitychange',check)};
  },[userId]);
  const [userMatches,setUserMatches]=useState<{username:string;name:string}[]>([]);
  const [userSearchBusy,setUserSearchBusy]=useState(false),[userSearchError,setUserSearchError]=useState('');
  useEffect(()=>{
    let live=true;setUserMatches([]);setUserSearchError('');
    if(!userId||search.trim().replace(/^@/,'').length<3){setUserSearchBusy(false);return}
    setUserSearchBusy(true);
    const timer=setTimeout(()=>{
      void chatTool<{items:{username:string;name:string}[]}>('contacts/search',{query:search.trim()})
        .then(data=>{if(live)setUserMatches(data.items||[])})
        .catch(()=>{if(live)setUserSearchError('Не удалось выполнить поиск пользователей. Повторите позже.')})
        .finally(()=>{if(live)setUserSearchBusy(false)});
    },600);
    return()=>{live=false;clearTimeout(timer)};
  },[search,userId]);
  async function openUser(username:string){
    if(createPendingRef.current)return;
    const owner=accountRef.current;
    createPendingRef.current=true;setCreatingChat(true);setError('');
    try{
      const chat=await ensureDirectChat(username);
      if(accountRef.current!==owner)return;
      setSearch('');setFolder('all');setShowNewChat(false);setChats(rows=>[chat,...rows.filter(c=>c.chat_id!==chat.chat_id)]);chooseChat(chat);
    }catch(e){setError(e instanceof Error?e.message:'Не удалось открыть диалог')}
    finally{createPendingRef.current=false;setCreatingChat(false)}
  }
  const [newUsername, setNewUsername] = useState('');
  const [showNewChat, setShowNewChat] = useState(false);
  const [creatingChat, setCreatingChat] = useState(false);
  const createPendingRef = useRef(false);
  const [networkOnline, setNetworkOnline] = useState(true);
  const [showOfflineWarning, setShowOfflineWarning] = useState(false);
  const [activeActions, setActiveActions] = useState('');
  const [listFailed,setListFailed]=useState(false);
  const [draft, setDraft] = useState('');
  const [replyingTo, setReplyingTo] = useState<LocalMessage | null>(null);
  const [editing, setEditing] = useState<LocalMessage | null>(null);
  const [error, setError] = useState('');
  const selectedIdRef = useRef('');
  const flushingRef = useRef(false);
  const flushAgain = useRef(false);
  const realtimeConnectedRef = useRef(false);
  const sendingIdsRef = useRef(new Set<string>());
  const outboxRetryRef = useRef(new Map<string, RetryState>());
  const accountRef = useRef('');
  const syncingChatsRef = useRef(new Set<string>());
  const refreshingChatsRef = useRef<Promise<void> | null>(null);
  const refreshTimerRef = useRef<number | null>(null);
  const historyCacheRef = useRef(new Map<string, CachedHistory>());
  const draftsRef = useRef(new Map<string,string>());
  const messageListRef = useRef<HTMLDivElement | null>(null);
  const shouldStickToBottomRef = useRef(true);
  const [unreadStart,setUnreadStart]=useState<{chat:string;after:number}|null>(null);
  const lastScrolledChatRef = useRef('');
  const olderScrollAnchorRef = useRef<{ chatID: string; height: number; top: number } | null>(null);
  const lastFetchErrorRef = useRef('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);


  const composer = useRef<HTMLTextAreaElement>(null);
  const saving = useRef(false);
  const draftVersion = useRef(0);
  const [away, setAway] = useState(false);
  const [menu, setMenu] = useState(false);
  const [details,setDetails]=useState(false);
  const en = language === 'en';
  const readThrough = useRef(new Map<string,number>());
  const pendingSync = useRef(new Set<string>());

  useLayoutEffect(() => {
    const box = composer.current;
    if (box) {
      box.style.height = 'auto';
      box.style.height = Math.min(140, box.scrollHeight) + 'px';
    }
  }, [draft, selected?.chat_id]);

  useLayoutEffect(() => {
    const pane = messageListRef.current;
    if (!pane || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (shouldStickToBottomRef.current && !olderScrollAnchorRef.current)
        pane.scrollTop = pane.scrollHeight;
    });
    observer.observe(pane);
    return () => observer.disconnect();
  }, [selected?.chat_id]);

  function chooseChat(chat: ChatSummary | null, navigating = false) {
    if (chat) setFolder(current => current === "favorites" ? "all" : current);
    // React effects run after render. Update the guard synchronously so
    // responses from the previous conversation cannot mutate the new view.
    openLibrary(false);setLabel("");setAway(false);find(false);pick(false);share(null);
    setMenu(false);setDetails(false);
    draftVersion.current++;
    const oldID = selectedIdRef.current;
    if (oldID && !editing) draftsRef.current.set(oldID, draft);
    const newID = chat?.chat_id ?? '';
    selectedIdRef.current = newID;
    olderScrollAnchorRef.current = null;
    shouldStickToBottomRef.current = true;
    lastScrolledChatRef.current = '';
    const cached = newID ? historyCacheRef.current.get(newID) : undefined;
    setMessages(cached?.messages ?? []);
    setHasOlder(cached?.hasOlder ?? false);
    setOlderLoading(false);
    setMessageLoading(Boolean(chat) && !cached);
    setUnreadStart(chat?.unread_count?{chat:chat.chat_id,after:chat.last_read_sequence}:null);
    setSelected(chat);
    setReplyingTo(null);
    setEditing(null);
    setActiveActions('');
    setDraft(draftsRef.current.get(newID) ?? '');
    setError('');
    if (!navigating) replaceChatQuery(newID, Boolean(!oldID && newID && window.matchMedia('(max-width:820px)').matches));
  }

  useEffect(() => {
    const back = () => {
      const id = new URLSearchParams(location.search).get('chat');
      chooseChat(chats.find(c=>c.chat_id === id) ?? null,true);
    };
    window.addEventListener('popstate',back);
    return () => window.removeEventListener('popstate',back);
  },[chats,draft,editing]);

  function refreshChats(): Promise<void> {
    if (!navigator.onLine) return Promise.resolve();
    if (refreshingChatsRef.current) return refreshingChatsRef.current;
    const owner = accountRef.current;
    if (!owner) return Promise.resolve();
    const pending = (async () => {
      try {
        const items = await listChats();
        if (accountRef.current !== owner) return;
        lastFetchErrorRef.current = '';
        setListFailed(false);
        if (items.length < 50) setMoreChats(false);
        setChats(old => {
          const fresh = new Set(items.map(c=>c.chat_id));
          const tail = items.length===50 ? old.filter(c=>!fresh.has(c.chat_id) && c.updated_at < items[49].updated_at) : [];
          return [...items,...tail].map(c => c.last_message && c.last_message.sequence <= (readThrough.current.get(c.chat_id) ?? 0)
            ? {...c, unread_count:0} : c);
        });
        if (selectedIdRef.current) {
          const fresh = items.find((item) => item.chat_id === selectedIdRef.current);
          if (fresh) setSelected(fresh);
        }
      } catch (err) {
        if (accountRef.current !== owner) return;
        const message = err instanceof Error ? err.message : 'Не удалось загрузить чаты';
        if (lastFetchErrorRef.current !== message) {
          setError(message);
          lastFetchErrorRef.current = message;
        }
      }
    })();
    refreshingChatsRef.current = pending;
    void pending.finally(() => {
      if (refreshingChatsRef.current === pending) refreshingChatsRef.current = null;
    });
    return pending;
  }

  async function syncLatest(chatID: string) {
    if (!chatID || !navigator.onLine) return;
    if (syncingChatsRef.current.has(chatID)) {
      pendingSync.current.add(chatID);
      return;
    }
    syncingChatsRef.current.add(chatID);
    const owner = accountRef.current;
    try {
      const [items, queued] = await Promise.all([listMessages(chatID, undefined, currentMessagePageSize()), listOutbox(owner, chatID).catch(() => [])]);
      if (selectedIdRef.current !== chatID || accountRef.current !== owner) return;
      // If more than a page arrived while asleep, restart from a contiguous
      // window. Older messages remain reachable via before_sequence.
      const cached = historyCacheRef.current.get(chatID);
      const previousEnd = cached?.messages.filter(m=>!m.local_status).at(-1)?.sequence ?? 0;
      if (items.length === currentMessagePageSize() && (!previousEnd || (items.at(-1)?.sequence ?? 0) > previousEnd + 1)) setHasOlder(true);
      setMessages(current => {
        const last = current.filter(m => !m.local_status).at(-1)?.sequence ?? 0;
        const contiguous = (items.at(-1)?.sequence ?? 0) <= last + 1;
        return reconcileTimeline(current, items, queued, owner, chatID, contiguous);
      });
    } catch {
      // REST polling/recovery will retry. Realtime never becomes the durable source of truth.
    } finally {
      syncingChatsRef.current.delete(chatID);
      if (pendingSync.current.delete(chatID) && accountRef.current === owner && selectedIdRef.current === chatID)
        void syncLatest(chatID);
    }
  }

  async function flushOutbox() {
    if(flushingRef.current){flushAgain.current=true;return}
    if (!accountRef.current || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
    flushingRef.current = true;
    try {
      // Reading an empty IndexedDB outbox should not trigger auth/session
      // requests every few seconds on slow or metered connections.
      const items = await listOutbox(accountRef.current);
      if (!items.some(item=>!item.manual_retry)) return;
      const session = await getCurrentSession();
      if (!session || session.user_id !== accountRef.current) return;
      let delivered = 0;
      const waiting = new Set<string>();
      for (const item of items) {
        if (item.user_id !== accountRef.current) break;
        if (!navigator.onLine || accountRef.current!==session.user_id) break;
        if (item.manual_retry || waiting.has(item.chat_id)) continue;
        if (sendingIdsRef.current.has(item.client_message_id)) { waiting.add(item.chat_id); continue; }
        if (!readyForOutboxRetry(outboxRetryRef.current.get(item.client_message_id), Date.now())) { waiting.add(item.chat_id); continue; }
        sendingIdsRef.current.add(item.client_message_id);
        try {
          const result = await sendTextMessage(item.chat_id, item.body, item.client_message_id, item.reply_to_id ?? '', item.user_id);
          await removeOutbox(item.user_id, item.client_message_id).catch(() => undefined);
          outboxRetryRef.current.delete(item.client_message_id);
          delivered++;
          if (accountRef.current === item.user_id && selectedIdRef.current === item.chat_id) {
            setMessages((current) => [
              ...current.filter((message) => message.sender_id !== item.user_id || message.client_message_id !== item.client_message_id),
              result.message
            ].sort((a, b) => a.sequence - b.sequence));
          }
        } catch (reason) {
          if ((reason as {permanent?:boolean})?.permanent) await pauseOutbox(item).catch(()=>undefined);
          if (accountRef.current === item.user_id && selectedIdRef.current === item.chat_id)
            setMessages(list=>list.map(m=>m.local_status && m.client_message_id === item.client_message_id ? {...m,local_status:'failed'} : m));
          waiting.add(item.chat_id);
          // Retain durable data, but avoid hammering a degraded API.
          outboxRetryRef.current.set(item.client_message_id,
            nextOutboxRetry(outboxRetryRef.current.get(item.client_message_id), Date.now()));
        } finally {
          sendingIdsRef.current.delete(item.client_message_id);
        }
      }
      // Bound ephemeral retry metadata to messages that remain durably queued.
      const pendingIDs = new Set(items.map((item) => item.client_message_id));
      for (const key of outboxRetryRef.current.keys()) {
        if (!pendingIDs.has(key)) outboxRetryRef.current.delete(key);
      }
      if (delivered > 0 && items[0]?.user_id === accountRef.current) await refreshChats();
    } catch {
      // IndexedDB failure must not crash the messenger shell.
    } finally {
      flushingRef.current = false;
      if(flushAgain.current){flushAgain.current=false;void flushOutbox()}
    }
  }

  useEffect(() => {
    let mounted = true;
    let running=false, ready=false, timer=0, attempts=0;
    const bootstrap=()=>{
      if(!mounted||running||ready||!navigator.onLine)return;
      running=true;
      window.clearTimeout(timer);
      void getCurrentSession()
      .then(async (session) => {
        if (!mounted) return;
        if (!session) {
          window.location.replace('/welcome');
          return;
        }
        // Establish account ownership BEFORE fetching chats. A transient
        // list failure must not leave the user in an uninitialized shell.
        if (accountRef.current !== session.user_id) {
          historyCacheRef.current.clear();
          draftsRef.current.clear();
        }
        accountRef.current = session.user_id;setScope(session.user_id+session.session_id);
        setUserId(session.user_id);
        void flushOutbox();
        const items = await listChats();
        if (!mounted || accountRef.current !== session.user_id) return;
        ready=true;setListFailed(false);
        setChats(items);
        setMoreChats(items.length === 50);
        const requested = new URLSearchParams(window.location.search).get('chat');
        if (requested) {
          const match = items.find((item) => item.chat_id === requested);
          if (match) chooseChat(match,true);
        } else if (new URLSearchParams(location.search).has('inbox')) {
          const unread=items.filter(c=>c.unread_count>0);
          if(unread.length===1)chooseChat(unread[0]);
          else if(unread.length>1)setFolder('unread');
          else {
            const pending=await chatTool<{items:unknown[]}>('message-requests?limit=1').catch(()=>null);
            if(mounted&&pending?.items?.length&&!selectedIdRef.current)location.replace('/requests');
          }
        }
      })
      .catch(() => { if (mounted) {setListFailed(true);if(!ready)timer=window.setTimeout(bootstrap,Math.min(30000,1000*2**Math.min(attempts++,5)));} })
      .finally(() => { running=false;if (mounted) setLoading(false); });
    };
    const resume=()=>{if(!document.hidden)bootstrap()};
    if(!navigator.onLine){setListFailed(true);setLoading(false)}else bootstrap();
    window.addEventListener('online',resume);window.addEventListener('pageshow',resume);document.addEventListener('visibilitychange',resume);
    return () => { mounted = false;window.clearTimeout(timer);window.removeEventListener('online',resume);window.removeEventListener('pageshow',resume);document.removeEventListener('visibilitychange',resume); };
  }, []);

  useEffect(() => {
    let valid = true;
    function clearPrivateState() {
      historyCacheRef.current.clear();
      draftsRef.current.clear();
      outboxRetryRef.current.clear();
      sendingIdsRef.current.clear();
      syncingChatsRef.current.clear();
      readThrough.current.clear();
      pendingSync.current.clear();
      accountRef.current = '';
      selectedIdRef.current = '';
      setSelected(null);
      setMessages([]);
      setChats([]);setExtra(undefined);setFolder("all");share(null);find(false);pick(false);resolveContact(undefined);setNewUsername('');setSearch('');
      setDraft('');
      setUserId('');
    }
    const reconcileAccount = () => {
      if (!getAccessToken()) {
        clearPrivateState();
        window.location.replace('/login');
        return;
      }
      void getCurrentSession().then((session) => {
        if (!valid) return;
        if (!session || (accountRef.current && session.user_id !== accountRef.current)) {
          clearPrivateState();
          window.location.replace(session ? '/' : '/login');
        }
      }).catch(() => {
        // Temporary API outages do not mean that an account was revoked.
      });
    };
    window.addEventListener('chat:auth-changed', reconcileAccount);
    return () => {
      valid = false;
      window.removeEventListener('chat:auth-changed', reconcileAccount);
    };
  }, []);

  useEffect(() => {
    const onConnection = (event: Event) => {
      realtimeConnectedRef.current = (event as CustomEvent<boolean>).detail === true;
    };
    const onForeground = (event:Event) => {
      if(event.type==="online")outboxRetryRef.current.clear();
      if (!navigator.onLine) return;
      void flushOutbox();
      if (document.visibilityState === 'visible') void refreshChats();
    };
    window.addEventListener('chat:connection', onConnection);
    window.addEventListener('online', onForeground);
    window.addEventListener('pageshow', onForeground);
    document.addEventListener('visibilitychange', onForeground);
    // Realtime events refresh immediately. Without a socket, REST is the
    // recovery path; periodically reconcile even when connected.
    const fast = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void flushOutbox();
      if (!realtimeConnectedRef.current) void refreshChats();
    }, 15000);
    const reconcile = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshChats();
    }, 60000);
    return () => {
      window.removeEventListener('chat:connection', onConnection);
      window.removeEventListener('online', onForeground);
      window.removeEventListener('pageshow', onForeground);
      document.removeEventListener('visibilitychange', onForeground);
      window.clearInterval(fast);
      window.clearInterval(reconcile);
    };
  }, []);

  useEffect(() => {
    const updateNetwork = () => setNetworkOnline(navigator.onLine);
    updateNetwork();
    window.addEventListener('online', updateNetwork);
    window.addEventListener('offline', updateNetwork);
    const onKey = (event: KeyboardEvent) => {
      const element = event.target as HTMLElement | null;
      const isTyping = element?.matches('input,textarea,[contenteditable="true"]') === true;
      if ((event.metaKey || event.ctrlKey) && event.code === 'KeyF' && selectedIdRef.current) {
        event.preventDefault();
        openLibrary(false);panel('');share(null);find(true);
        document.querySelector<HTMLInputElement>('.historyQuery')?.select();
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchInputRef.current?.focus();
      } else if (event.key === 'Escape') {
        setDetails(false);
        setMenu(false);pick(false);find(false);share(null);openLibrary(false);panel('');
        if (activeActions) setActiveActions('');
        if (showNewChat) setShowNewChat(false);
        if (!isTyping && selectedIdRef.current) searchInputRef.current?.blur();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('online', updateNetwork);
      window.removeEventListener('offline', updateNetwork);
      window.removeEventListener('keydown', onKey);
    };
  }, [activeActions, showNewChat]);

  useEffect(() => {
    const update = () => setShowOfflineWarning(!navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  useEffect(() => {
    const listener = (rawEvent: Event) => {
      const event = rawEvent as CustomEvent<RealtimeEvent>;
      const detail = event.detail;
      if (!detail || !detail.type.startsWith('message.') || !detail.chat_id) return;
      // Burst of realtime events -> one list reconciliation, not N requests.
      if (refreshTimerRef.current !== null) window.clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = window.setTimeout(() => {
        refreshTimerRef.current = null;
        void refreshChats();
      }, 280);
      if (detail.chat_id === selectedIdRef.current) void syncLatest(detail.chat_id);
    };
    window.addEventListener('chat:realtime', listener as EventListener);
    return () => {
      window.removeEventListener('chat:realtime', listener as EventListener);
      if (refreshTimerRef.current !== null) window.clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    };
  }, [userId]);

  useEffect(() => {
    selectedIdRef.current = selected?.chat_id ?? '';
    if (!selected) {
      setMessages([]);
      setHasOlder(false);
      return;
    }

    let active = true;
    const cached = historyCacheRef.current.get(selected.chat_id);
    setMessages(cached?.messages ?? []);
    setHasOlder(cached?.hasOlder ?? false);
    setMessageLoading(!cached);
    const pageSize = currentMessagePageSize();
    Promise.all([listMessages(selected.chat_id, undefined, pageSize), listOutbox(accountRef.current, selected.chat_id).catch(() => [])])
      .then(async ([items, queued]) => {
        if (!active || selectedIdRef.current !== selected.chat_id) return;
        setHasOlder(items.length === pageSize);
        setMessages((current) => reconcileTimeline(current, items, queued, userId, selected.chat_id));
      })
      .catch((err) => {
        if (active && selectedIdRef.current === selected.chat_id) {
          setError(err instanceof Error ? err.message : 'Не удалось загрузить сообщения');
        }
      })
      .finally(() => {
        if (active && selectedIdRef.current === selected.chat_id) setMessageLoading(false);
      });

    let elapsed = 0;
    const timer = window.setInterval(() => {
      if (!active || document.visibilityState !== 'visible') return;
      elapsed += 10;
      if (!realtimeConnectedRef.current || elapsed >= 60) {
        elapsed = 0;
        void syncLatest(selected.chat_id);
      }
    }, 10000);
    // Resume immediately after a sleeping tab, network recovery or a fresh
    // realtime handshake. The server remains authoritative for missed events.
    const resync = () => {
      if (active && document.visibilityState === 'visible') void syncLatest(selected.chat_id);
    };
    const onConnection = (event: Event) => {
      if ((event as CustomEvent<boolean>).detail === true) resync();
    };
    document.addEventListener('visibilitychange', resync);
    window.addEventListener('online', resync);
    window.addEventListener('pageshow', resync);
    window.addEventListener('chat:connection', onConnection);

    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', resync);
      window.removeEventListener('online', resync);
      window.removeEventListener('pageshow', resync);
      window.removeEventListener('chat:connection', onConnection);
    };
  }, [selected?.chat_id, userId]);

  // Cap private in-memory snapshots; never put chats in localStorage,
  // CacheStorage, shared service-worker caches, or sessionStorage.
  useEffect(() => {
    if (!selected?.chat_id) return;
    const key = selected.chat_id;
    // React effects see state from the previous render when the selected
    // chat changes. Never store another chat's history under this key.
    // A zero-message initial state must not overwrite a valid cached page.
    if (!canCacheChatMessages(messages, key)) return;
    const scoped = scopedChatMessages(messages, key);
    const previous = historyCacheRef.current.get(key);
    if (scoped.length === 0 && previous?.messages.length && messageLoading) return;
    historyCacheRef.current.delete(key);
    historyCacheRef.current.set(key, { messages: scoped.slice(-100), hasOlder: hasOlder || scoped.length > 100 });
    while (historyCacheRef.current.size > HISTORY_CACHE_LIMIT) {
      const oldest = historyCacheRef.current.keys().next().value;
      if (oldest === undefined) break;
      historyCacheRef.current.delete(oldest);
    }
  }, [selected?.chat_id, messages, hasOlder, messageLoading]);

  useLayoutEffect(() => {
    const pane = messageListRef.current;
    if (!pane || !selected?.chat_id) return;
    const anchor = olderScrollAnchorRef.current;
    if (anchor && anchor.chatID === selected.chat_id) {
      pane.scrollTop = anchor.top + (pane.scrollHeight - anchor.height);
      olderScrollAnchorRef.current = null;
      return;
    }
    if (lastScrolledChatRef.current !== selected.chat_id) {
      if(!messages.some(m=>m.chat_id===selected.chat_id))return;
      const marker=pane.querySelector<HTMLElement>('.unreadDivider');
      if(marker){
        pane.scrollTop+=marker.getBoundingClientRect().top-pane.getBoundingClientRect().top-10;
        shouldStickToBottomRef.current=pane.scrollHeight-pane.scrollTop-pane.clientHeight<=12;
        setAway(!shouldStickToBottomRef.current);
      }else pane.scrollTop = pane.scrollHeight;
      lastScrolledChatRef.current = selected.chat_id;
      return;
    }
    if (shouldStickToBottomRef.current) pane.scrollTop = pane.scrollHeight;
  }, [selected?.chat_id, messages]);

  const [groups,enableGroups]=useState(false),[rooms,panel]=useState<'new'|'members'|''>('');
  const [roomState,setRoomState]=useState<{id:string;banned:boolean}>();
  const [people,members]=useState<GroupMember[]>([]),[revision,update]=useState(0);
  const roomId=selected?.kind==='group'?selected.chat_id:'';
  useEffect(()=>{
    if(!userId)return;
    let live=true;
    members([]);panel('');
    async function check(){
      try{
        const {enabled}=await chatTool<{enabled:boolean}>('me/group-policy');
        if(!live)return;
        enableGroups(enabled);
        if(!enabled){
          setFolder(prev=>prev==='groups'?'all':prev);
          setChats(prev=>prev.some(c=>c.kind==='group')?prev.filter(c=>c.kind==='direct'):prev);panel('');
          if(roomId&&selectedIdRef.current===roomId){historyCacheRef.current.delete(roomId);chooseChat(null)}
        }else if(roomId){
          try{
            const g=await getGroup(roomId) as {banned?:boolean};
            if(live)setRoomState({id:roomId,banned:!!g.banned});
            const rows=await listGroupMembers(roomId);
            if(live)members(rows);
          }catch{if(live&&selectedIdRef.current===roomId){historyCacheRef.current.delete(roomId);chooseChat(null);setChats(prev=>prev.filter(c=>c.chat_id!==roomId))}}
        }
      }catch{if(live)enableGroups(false)}
    }
    void check();const timer=setInterval(check,15000);
    return()=>{live=false;clearInterval(timer)}
  },[userId,roomId,revision]);
  type Saved={id:string;body:string};
  type Marks={pinned?:string[];folders?:Record<string,string>;pin?:Saved;saved?:Saved[];reactions?:{id:string;reaction:string;n:number;mine:boolean}[]};
  const [meta,storeMeta]=useState<{owner:string;chat:string;data:Marks}>();
  const [library,openLibrary]=useState(false),[label,setLabel]=useState('');
  const markVersion=useRef(0);
  const current=selected?.chat_id||'';
  useEffect(()=>{
    if(!current||!scope||draftsRef.current.has(current))return;
    let live=true;
    const version=draftVersion.current;
    void readPrivate(scope,'draft.'+current).then(value=>{
      if(live&&value&&draftVersion.current===version&&selectedIdRef.current===current){
        draftsRef.current.set(current,value);setDraft(value);
      }
    });
    return()=>{live=false};
  },[current,scope]);
  const marks:Marks=meta?.owner===userId&&meta?.chat===current?meta.data:{};
  const folders=meta?.owner===userId?meta?.data.folders:undefined;
  const pinned=useMemo(()=>new Set(meta?.owner===userId?meta?.data.pinned:[]),[meta,userId]);
  const target=current||chats[0]?.chat_id;
  async function mark(action='',message='',value=''){
    if(!target||!userId)return;
    const version=++markVersion.current;
    try{
      const data=await chatTool<Marks>('me/marks',{chat:target,action,message,value});
      if(version!==markVersion.current||accountRef.current!==userId)return;
      storeMeta({owner:userId,chat:target,data});
      if(action==='chat-pin')openLibrary(false);
      if(action==='folder'){setFolder('all');openLibrary(false)}
    }catch{if(action)setError('Не удалось сохранить изменение')}
  }
  useEffect(()=>{
    openLibrary(false);setLabel('');void mark();
    const timer=setInterval(()=>{if(current&&!document.hidden&&navigator.onLine)void mark()},18000);
    return()=>{clearInterval(timer);markVersion.current++};
  },[target,userId,current]);
  // Fetch older organized chats separately so they do not move the normal paging cursor.
  const [extra,setExtra]=useState<{owner:string;items:ChatSummary[]}>();
  const extraIDs=useMemo(()=>{
    const loaded=new Set(chats.map(c=>c.chat_id));
    return [...new Set([...pinned,...Object.keys(folders||{})])].filter(id=>!loaded.has(id)).sort().join(',');
  },[pinned,folders,chats]);
  useEffect(()=>{
    let live=true;
    if(!extraIDs||!userId){setExtra(undefined);return}
    const fetchExtra=async()=>{
      try{
        const items=await chatTool<ChatSummary[]>('me/library',{action:'organized'});
        if(live&&accountRef.current===userId)setExtra({owner:userId,items});
      }catch{if(live)setExtra(undefined)}
    };
    void fetchExtra();
    window.addEventListener('online',fetchExtra);
    return()=>{live=false;window.removeEventListener('online',fetchExtra)};
  },[extraIDs,userId]);
  const filteredChats = useMemo(() => {
    const needle = search.trim().replace(/^@/,'').toLowerCase();
    const missing=new Set(extraIDs.split(','));
    const older=extra?.owner===userId?extra.items.filter(c=>missing.has(c.chat_id)&&(pinned.has(c.chat_id)||folder.startsWith('custom:'))):[];
    return [...chats,...older].filter(c => (c.kind === 'direct'||groups) && (folder==='all'||folder==='favorites'||(folder==='people'&&c.kind==='direct')||(folder.startsWith('custom:')&&folders?.[c.chat_id]===folder.slice(7))||(folder==='groups'&&c.kind==='group') || (folder==='unread'? c.unread_count>0 : folder==='pending'&&c.request_pending)) &&
      [chatName(c),c.peer_username].some(v=>v?.toLowerCase().includes(needle))).sort((a,b)=>Number(pinned.has(b.chat_id))-Number(pinned.has(a.chat_id)));
  },[chats,search,folder,groups,folders,pinned,extra,extraIDs,userId]);

  // Never render a previous conversation's messages during React's
  // transitional render before selection effects have applied.
  const visibleMessages = useMemo(
    () => scopedChatMessages(messages, selected?.chat_id),
    [messages, selected?.chat_id]
  );
  useEffect(()=>{
    if(!current||!scope||messageLoading||!visibleMessages.length)return;
    const recent=visibleMessages.slice(-30).map(m=>({mine:m.sender_id===userId,body:m.deleted_at?'Сообщение удалено':m.body,at:m.created_at}));
    void savePrivate(scope,'recent',JSON.stringify({chat:current,until:Date.now()+900000,recent}));
  },[scope,current,userId,messageLoading,visibleMessages]);
  const messageByID = useMemo(() => new Map(visibleMessages.filter((item) => !item.local_status).map((item) => [item.id, item])), [visibleMessages]);

  const [delivery,setDelivery]=useState<{scope:string;chat:string;ids:Set<string>}>();
  const receiptIDs=useMemo(()=>visibleMessages.filter(m=>!m.local_status&&!m.deleted_at).slice(-80).map(m=>m.id).join(','),[visibleMessages]);
  useEffect(()=>{
    if(!scope||!current||selected?.kind!=='direct'||selected.request_pending||!receiptIDs)return;
    let live=true,busy=false;
    const sync=async()=>{
      if(!live||busy||!navigator.onLine||document.hidden)return;
      busy=true;
      try{
        const ids=await chatTool<string[]>('me/receipts',{chat:current,ids:receiptIDs.split(',')});
        if(live&&selectedIdRef.current===current&&accountRef.current===userId)
          setDelivery({scope,chat:current,ids:new Set(ids)});
      }catch{ /* Absence of an acknowledgement must not imply delivery. */ }
      finally{busy=false}
    };
    const timer=setTimeout(sync,180);
    const poll=waitingReceipt()?setInterval(sync,12000):undefined;
    function waitingReceipt(){return (selected?.peer_read_sequence??0)<(selected?.last_message?.sequence??0)&&selected?.last_message?.sender_id===userId}
    window.addEventListener('online',sync);
    document.addEventListener('visibilitychange',sync);
    return()=>{live=false;clearTimeout(timer);clearInterval(poll);window.removeEventListener('online',sync);document.removeEventListener('visibilitychange',sync)};
  },[scope,current,userId,receiptIDs,selected?.kind,selected?.request_pending,selected?.last_message?.sequence,selected?.peer_read_sequence,selected?.last_message?.sender_id]);
  const dividerIndex=unreadStart?.chat===current?visibleMessages.findIndex(m=>!m.local_status&&!m.deleted_at&&m.sender_id!==userId&&m.sequence>unreadStart.after):-1;
  const newestIncoming = visibleMessages.filter(m => !m.local_status && !m.deleted_at && m.sender_id !== userId).at(-1)?.sequence;
  const waitingForRead = selected?.last_message?.sender_id === userId &&
    (selected?.peer_read_sequence ?? 0) < (selected?.last_message?.sequence ?? 0);
  useEffect(() => {
    if (!waitingForRead && !selected?.request_pending) return;
    const timer = window.setInterval(() => {
      if (navigator.onLine && document.visibilityState === 'visible') void refreshChats();
    }, 12000);
    return () => clearInterval(timer);
  }, [waitingForRead, selected?.request_pending, selected?.chat_id]);

  useEffect(() => {
    const id = selected?.chat_id;
    if (finding || forward || !id || !newestIncoming || messageLoading || away || !userId) return;
    let timer = 0, disposed = false, busy = false;
    const acknowledge = async () => {
      const pane = messageListRef.current;
      if (!pane || !pane.clientHeight || busy || disposed || !navigator.onLine ||
          accountRef.current !== userId || selectedIdRef.current !== id ||
          document.visibilityState !== 'visible' || !document.hasFocus() ||
          pane.scrollHeight - pane.clientHeight - pane.scrollTop > 12 ||
          Math.max(readThrough.current.get(id) ?? 0, selected?.last_read_sequence ?? 0) >= newestIncoming) return;
      busy = true;
      try {
        await markChatRead(id, newestIncoming);
        if (accountRef.current !== userId) return;
        readThrough.current.set(id, Math.max(newestIncoming,readThrough.current.get(id) ?? 0));
        setChats(list => list.map(c => c.chat_id === id && (c.last_message?.sequence ?? 0) <= newestIncoming
          ? {...c, unread_count:0, last_read_sequence:Math.max(c.last_read_sequence,newestIncoming)} : c));
      } catch {
        if (!disposed) timer = window.setTimeout(acknowledge, 8000);
      } finally { busy = false; }
    };
    const schedule = () => { clearTimeout(timer); timer = window.setTimeout(acknowledge,350); };
    schedule();
    window.addEventListener('focus',schedule);
    window.addEventListener('online',schedule);
    document.addEventListener('visibilitychange',schedule);
    return () => {
      disposed = true; clearTimeout(timer);
      window.removeEventListener('focus',schedule);
      window.removeEventListener('online',schedule);
      document.removeEventListener('visibilitychange',schedule);
    };
  },[selected?.chat_id, selected?.last_read_sequence, newestIncoming, userId, away, messageLoading, finding, forward]);

  async function loadOlder() {
    if (!selected || olderLoading || !hasOlder) return;
    const first = messages.find((item) => Number.isFinite(item.sequence) && item.sequence < Number.MAX_SAFE_INTEGER);
    if (!first) return;
    setOlderLoading(true);
    const pane = messageListRef.current;
    const owner = accountRef.current;
    try {
      const pageSize = currentMessagePageSize();
      const items = await listMessages(selected.chat_id, first.sequence, pageSize);
      if (selectedIdRef.current !== selected.chat_id) return;
      if (accountRef.current !== owner) return;
      if (pane && items.length) olderScrollAnchorRef.current = {
        chatID: selected.chat_id, height: pane.scrollHeight, top: pane.scrollTop
      };
      // The same page may already have arrived through realtime recovery:
      // dedupe by stable client ID rather than blindly prepending it.
      setMessages((current) => reconcileTimeline(current, items, [], userId, selected.chat_id, true));
      setHasOlder(items.length === pageSize);
      // Reactions belong to a later release.
    } catch (err) {
      olderScrollAnchorRef.current = null;
      if (selectedIdRef.current !== selected.chat_id) return;
      setError(err instanceof Error ? err.message : 'Не удалось загрузить старые сообщения');
    } finally {
      if (selectedIdRef.current === selected.chat_id) setOlderLoading(false);
    }
  }

  async function loadMoreChats() {
    const owner = accountRef.current;
    const before = chats.at(-1)?.updated_at;
    if (!owner || !before || paging) return;
    setPaging(true);
    try {
      const page = await listChats(before);
      if (accountRef.current !== owner) return;
      setChats(old => [...old,...page.filter(c=>!old.some(prev=>prev.chat_id===c.chat_id))]);
      setMoreChats(page.length===50);
    } catch {
      if (accountRef.current === owner) setError(en?'Retry loading chats':'Не удалось загрузить список чатов');
    } finally { setPaging(false); }
  }

  async function createChat(event: FormEvent) {
    event.preventDefault();
    const query = newUsername.trim();
    if (query.length<3 || createPendingRef.current) return;
    const owner = accountRef.current;
    createPendingRef.current = true;
    setError('');
    setCreatingChat(true);
    try {
      setError('');
      if(!resolved||resolved.query!==query||resolved.owner!==owner){
        const {username,name}=await chatTool<{username:string;name:string}>('contacts/resolve',{query});
        if(accountRef.current===owner)resolveContact({owner,query,username,name});
        return;
      }
      const chat = await ensureDirectChat(resolved.username);
      if (!owner || accountRef.current !== owner) return;
      setSearch('');setFolder('all');
      setChats((current) => [chat, ...current.filter((item) => item.chat_id !== chat.chat_id)]);
      chooseChat(chat);
      resolveContact(undefined);setNewUsername('');
      setShowNewChat(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось создать диалог');
    } finally {
      createPendingRef.current = false;
      setCreatingChat(false);
    }
  }

  async function deliver(item: OutboxItem) {
    if (!accountRef.current || item.user_id !== accountRef.current || sendingIdsRef.current.has(item.client_message_id)) return;
    sendingIdsRef.current.add(item.client_message_id);
    outboxRetryRef.current.delete(item.client_message_id); // Explicit user sends/retries bypass backoff.
    setMessages((current) => current.map((message) => message.local_status && message.sender_id === item.user_id && message.client_message_id === item.client_message_id ? { ...message, local_status: 'sending' } : message));
    try {
      const session = await getCurrentSession();
      if (!session || session.user_id !== item.user_id) throw new Error('Account changed');
      const result = await sendTextMessage(item.chat_id, item.body, item.client_message_id, item.reply_to_id ?? '', item.user_id);
      await removeOutbox(item.user_id, item.client_message_id).catch(() => undefined);
      outboxRetryRef.current.delete(item.client_message_id);
      if (accountRef.current === item.user_id && selectedIdRef.current === item.chat_id) {
        setMessages((current) => [...current.filter((message) => message.sender_id !== item.user_id || message.client_message_id !== item.client_message_id), result.message].sort((a, b) => a.sequence - b.sequence));
      }
      if (accountRef.current === item.user_id) await refreshChats();
    } catch (reason) {
      if ((reason as {permanent?:boolean})?.permanent) await pauseOutbox(item).catch(()=>undefined);
      if (accountRef.current !== item.user_id) return;
      outboxRetryRef.current.set(item.client_message_id,
        nextOutboxRetry(outboxRetryRef.current.get(item.client_message_id), Date.now()));
      if (accountRef.current === item.user_id && selectedIdRef.current === item.chat_id) {
        setMessages((current) => current.map((message) => message.local_status && message.sender_id === item.user_id && message.client_message_id === item.client_message_id ? { ...message, local_status: 'failed' } : message));
      }
    } finally {
      sendingIdsRef.current.delete(item.client_message_id);
    }
  }

  async function send(event?: FormEvent,attachment?:string) {
    event?.preventDefault();
    if(attachment && (selected?.chat_id!==selectedIdRef.current||editing))return;
    if (!selected || !accountRef.current || accountRef.current !== userId) return;
    const text = attachment || draft.trim();
    if (!text || saving.current) return;
    pick(false);
    if (selected.request_pending && selected.last_message && !editing) {
      setError(en ? 'Wait for your invitation to be accepted.' : 'Дождитесь принятия запроса на переписку.');
      return;
    }
    const version = attachment?-1:draftVersion.current;
    saving.current = true;
    setError('');

    if (editing) {
      try {
        const originalChat = selected.chat_id;
        const originalOwner = accountRef.current;
        const updated = await editChatMessage(editing.id, text);
        if (selectedIdRef.current === originalChat && accountRef.current === originalOwner) {
          setMessages((current) => current.map((item) => item.id === updated.id ? updated : item));
          if (version === draftVersion.current) {
            setDraft(draftsRef.current.get(originalChat)??'');
            setEditing(null);
          }
          void refreshChats();
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Не удалось изменить сообщение');
      } finally { saving.current = false; }
      return;
    }

    const item: OutboxItem = {
      user_id: accountRef.current,
      chat_id: selected.chat_id,
      client_message_id: crypto.randomUUID(),
      body: text,
      reply_to_id: replyingTo?.id,
      created_at: new Date().toISOString()
    };
    try {
      await enqueueOutbox(item);
      saving.current = false;
    } catch {
      saving.current = false;
      if (accountRef.current === item.user_id && selectedIdRef.current === item.chat_id) {
        setError('Не удалось сохранить сообщение. Проверьте свободное место и очередь неотправленных сообщений.');
      }
      return;
    }
    if (accountRef.current === item.user_id && selectedIdRef.current === item.chat_id) {
      if (version === draftVersion.current) {
        setDraft('');
        draftsRef.current.delete(item.chat_id);
        void savePrivate(scope,"draft."+item.chat_id,"");
      }
      if(version===draftVersion.current||attachment)setReplyingTo(null);
      shouldStickToBottomRef.current = true;
      setAway(false);
    }
    if (accountRef.current !== item.user_id) return;
    if (!attachment && selectedIdRef.current !== item.chat_id && draftsRef.current.get(item.chat_id) === draft){
      draftsRef.current.delete(item.chat_id);
      void savePrivate(scope,'draft.'+item.chat_id,'');
    }
    if (selectedIdRef.current === item.chat_id) {
      setMessages(current => reconcileTimeline(current, [], [item], userId, item.chat_id, true));
    }
    // The item is durably queued under the original chat even if the user
    // navigated away while IndexedDB was committing it.
    if (navigator.onLine) {
      // Process the durable queue in creation order, including older offline sends.
      await flushOutbox();
    }
  }

  async function retry(message: LocalMessage) {
    const item = await findOutbox(accountRef.current, message.client_message_id).catch(() => null);
    if (item) await deliver(item);
  }

  async function discard(message: LocalMessage) {
    const owner = accountRef.current;
    if (!owner || sendingIdsRef.current.has(message.client_message_id) ||
        !window.confirm(en?'Remove from the send queue?':'Убрать из очереди отправки?')) return;
    try {
      await removeOutbox(owner,message.client_message_id);
      if (owner === accountRef.current)
        setMessages(list => list.filter(m => !m.local_status || m.client_message_id !== message.client_message_id));
    } catch { setError(en?'Unable to update queue':'Не удалось обновить очередь'); }
  }

  function beginReply(message: LocalMessage) {
    if (message.local_status || message.deleted_at) return;
    if (editing) cancelComposerContext();
    setReplyingTo(message);
    composer.current?.focus();
  }

  function beginEdit(message: LocalMessage) {
    if (message.local_status || message.deleted_at || message.sender_id !== userId || message.body.startsWith('file:')) return;
    draftVersion.current++;
    setReplyingTo(null);
    setEditing(message);
    setDraft(message.body);
    composer.current?.focus();
  }

  async function removeMessage(message: LocalMessage) {
    if (message.local_status || message.sender_id !== userId) return;
    try {
      const originalChat = selected?.chat_id;
      const originalOwner = accountRef.current;
      const version = draftVersion.current;
      if (!window.confirm(en ? 'Delete this message?' : 'Удалить сообщение?')) return;
      await deleteChatMessage(message.id);
      void refreshChats();
      if (selectedIdRef.current !== originalChat || accountRef.current !== originalOwner) return;
      setMessages((current) => current.map((item) => item.id === message.id ? { ...item, body: '', deleted_at: new Date().toISOString() } : item));
      if (editing?.id === message.id && version === draftVersion.current) cancelComposerContext();
      if (replyingTo?.id === message.id) setReplyingTo(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось удалить сообщение');
    }
  }

  function cancelComposerContext() {
    setReplyingTo(null);
    setEditing(null);
    if (editing) {
      draftVersion.current++;
      setDraft(draftsRef.current.get(selectedIdRef.current) ?? '');
    }
  }

  return (
    <AppShell active="Чаты" wide>
      <div className={`messenger ${selected || folder==='favorites' ? 'hasConversation' : ''} ${details&&selected?'hasDetails':''}`}>
        <section className="conversationListPane">
          <div className="workspaceBrand"><a href="/" aria-label="AIOSAY — чаты"><span>A</span><strong>AIOSAY</strong></a><AdminEntry/></div>
          <header className="hiveBar">
            <IconButton aria-label={en ? 'Menu' : 'Меню'} aria-expanded={menu} onClick={() => setMenu(!menu)}><ChatIcon name={menu ? 'close':'menu'}/></IconButton>
            <label className="hiveSearch"><ChatIcon name="search"/><input ref={searchInputRef} type="search" value={search} onChange={e=>setSearch(e.target.value)} aria-label={t.searchChats} placeholder={en?'Name, @nick, phone':'Имя, @ник, телефон'} aria-keyshortcuts="Control+K Meta+K"/></label>
            <IconButton className="composeNew" aria-label={t.newChat} onClick={() => {setShowNewChat(!showNewChat);setMenu(false);}}><ChatIcon name={showNewChat ? 'close':'write'}/></IconButton>
          </header>
          <nav className="hiveMenu" style={{display:menu?'block':'none'}}><TabAlerts userId={userId} chats={chats} scope={scope} visible={menu}/><a href="/me">{t.account}</a><a href="/contacts">Контакты</a>{groups&&<a href="/groups/new">Создать группу</a>}<a href="/requests">{t.messageRequests}</a><a href="/settings/security">Уведомления</a><a href="/settings/security">{en?'Security':'Безопасность'}</a><a href="/settings/language">{t.language}</a></nav>
          <nav className="workspaceSections" aria-label={en?'Conversations':'Разделы переписки'}>
            <button aria-pressed={folder!=='favorites'&&folder!=='people'} onClick={()=>setFolder('all')}>{en?'Chats':'Чаты'}</button>
            <button aria-pressed={folder==='people'} onClick={()=>location.assign('/contacts')}>{en?'People':'Люди'}</button>
            <button aria-pressed={folder==='favorites'} onClick={()=>{chooseChat(null);setFolder('favorites')}}>{en?'Saved':'Избранное'}</button>
          </nav>
          <div className="listTitle"><h1>{folder==="people"?(en?"People":"Личные диалоги"):t.chats}</h1><button onClick={()=>{resolveContact(undefined);setShowNewChat(true);setNewUsername(search)}}>{en?'Find':'Найти'}</button>{groups&&<a className="newGroupLink" href="/groups/new">＋ Группа</a>}<a href="/requests">{en?'Requests':'Запросы'}{invitations>0&&<b className="inviteCount">{invitations===50?'50+':invitations}</b>}</a></div>
          {groups&&rooms==='new'&&<Rooms me={userId} members={[]} refresh={()=>{}} close={()=>panel('')}/>}
          <nav className="folders">{[['all',en?'All':'Все'],...Array.from(new Set(Object.values(folders||{}))).map(n=>['custom:'+n,n]),...(groups?[["groups","Группы"]]:[]),['unread',en?'Unread':'Непрочитанные'],['pending',en?'Invitations':'Ожидают ответа']].map(([key,title])=><button key={key} aria-pressed={folder===key} onClick={()=>setFolder(key)}>{title}</button>)}</nav>
          {showNewChat ? (
            <form className="newChatForm" onSubmit={createChat}>
              <input autoFocus value={newUsername} disabled={creatingChat} onChange={(e) => {resolveContact(undefined);setNewUsername(e.target.value)}} placeholder="@ник или +7 9XX XXX-XX-XX" maxLength={80} aria-label={t.username} />
              <Button type="submit" disabled={creatingChat || newUsername.trim().length<3}>{creatingChat?t.loading:resolved?.query===newUsername.trim()&&resolved?.owner===userId?(en?'Message':'Написать'):(en?'Find':'Найти')}</Button>
              {resolved?.query===newUsername.trim()&&resolved?.owner===userId&&<strong className="matchName">{resolved.name} · @{resolved.username}</strong>}
            </form>
          ) : null}
          {!selected && error ? <div className="messengerError" role="alert">{error}</div> : null}
          {showOfflineWarning ? <div className="networkBanner" role="status">{language === 'en' ? 'Offline. Messages will be queued on this device.' : 'Нет интернета. Сообщения будут сохранены в очереди на устройстве.'}</div> : null}

          <div className="chatList" aria-label={t.chats} role="region">
            {!search&&<button className="chatRow chatRowButton savedChatRow" onClick={()=>{chooseChat(null);setFolder('favorites')}}><Avatar name="Избранное"/><div className="chatCopy"><strong>Избранное</strong><span>Сообщения и заметки для себя</span></div></button>}
            {search.trim().replace(/^@/,'').length>=3&&<section className="userSearchResults" aria-label="Найденные пользователи">
              <strong>Пользователи</strong>
              {userSearchBusy&&<p role="status">Поиск…</p>}
              {userSearchError&&<p role="alert">{userSearchError}</p>}
              {!userSearchBusy&&!userSearchError&&!userMatches.length&&<p>Пользователи не найдены. Проверьте имя, @ник или полный номер телефона.</p>}
              {userMatches.map(person=><button className="chatRow chatRowButton" disabled={creatingChat} key={person.username} onClick={()=>void openUser(person.username)}><Avatar name={person.name}/><div className="chatCopy"><strong>{person.name}</strong><span>@{person.username} · Написать</span></div></button>)}
            </section>}

            <>
            {loading ? <div className="chatSkeletons"  aria-label={t.loadingChats}>
              {[1,2,3,4,5].map((item) => <div className="chatSkeletonRow" key={item}>
                <Skeleton width={44} height={44}/>
                <div><Skeleton width="75%" height={12}/><Skeleton width="55%" height={10}/></div>
              </div>)}
            </div> : null}
            {!loading && listFailed ? <div className="chatListState" role="alert"><strong>{en?'Could not load chats':'Не удалось загрузить чаты'}</strong><Button onClick={()=>window.location.reload()}>{en?'Try again':'Повторить'}</Button></div> : !loading && filteredChats.length === 0 ? <div className="chatListState"><ChatIcon name="chat"/><strong>{search ? (en?'No matches':'Ничего не найдено') : t.emptyChats}</strong><Button onClick={()=>{resolveContact(undefined);setShowNewChat(true);setNewUsername(search);}}>{t.newChat}</Button></div> : null}
            {filteredChats.map((chat) => (
              <button className={`chatRow chatRowButton ${selected?.chat_id === chat.chat_id ? 'isSelected' : ''}`} data-tone={(chatName(chat).codePointAt(0) ?? 0)%6} key={chat.chat_id} onClick={() => chooseChat(chat)}>
                <Avatar name={chatName(chat)} />
                <div className="chatCopy">
                  <div className="chatHeadline"><strong>{pinned.has(chat.chat_id)&&<span className="pinnedChat" aria-label="Закреплено">◆ </span>}{chatName(chat)}</strong><time>{formatTime(chat.last_message?.created_at ?? chat.updated_at, language)}</time></div>
                  <div className="chatPreview"><span>{chat.last_message?.body?.replace(/^file:[a-f0-9-]{36}\n/,'') || (chat.kind === 'direct' ? `@${chat.peer_username}` : 'Новый чат')}</span>{chat.unread_count > 0 ? <Badge>{chat.unread_count}</Badge> : null}</div>
                </div>
              </button>
            ))}
            {moreChats && <Button variant="ghost" fullWidth disabled={paging} onClick={loadMoreChats}>{paging?t.loading:(en?'More chats':'Ещё чаты')}</Button>}</>
          </div>
        </section>

        <section className="conversationPane" aria-label={en?'Conversation':'Переписка'}>
          {folder==='favorites' && userId ? (
            <Favorites key={userId} scope={scope} en={en} close={()=>setFolder('all')} changed={()=>void mark()}/>
          ) : !selected ? (
            <div className="conversationPlaceholder"><ChatIcon name="chat"/><strong>{t.chooseChat}</strong><span>{t.chooseChatHint}</span></div>
          ) : (
            <>
              <header className="conversationHeader" data-tone={(chatName(selected).codePointAt(0) ?? 0)%6}>
                <IconButton className="conversationBack" type="button" aria-label={t.back} onClick={() => history.state?.hiveChat ? history.back() : chooseChat(null)}><ChatIcon name="back"/></IconButton>
                <Avatar name={chatName(selected)} size="sm" />
                <button type="button" className="conversationIdentity peerDetailsTrigger" aria-expanded={details} onClick={()=>setDetails(!details)} title={chatName(selected)}><strong>{chatName(selected)}</strong>{selected.peer_username ? <span>@{selected.peer_username}</span> : null}</button>
                <IconButton aria-label="Информация и избранное" onClick={()=>{setLabel(folders?.[current]||'');openLibrary(!library);find(false);panel('')}}><svg width="22" height="22" viewBox="0 0 22 22" fill="currentColor" aria-hidden="true">{[4,11,18].map(y=><circle key={y} cx="11" cy={y} r="2"/>)}</svg></IconButton>
                <IconButton aria-label={en?'Search chat' :'Поиск по чату'} onClick={()=>{openLibrary(false);panel('');find(!finding)}}><ChatIcon name="search"/></IconButton>
                <span className="connectionStatus"  title={networkOnline ? '' : 'Offline'}>{networkOnline ? '' : (language === 'en' ? 'Offline' : 'Нет сети')}</span>
              </header>
              {error ? <div className="conversationError" role="alert">{error}</div> : null}
              {marks.pin&&<button className="pinnedText" onClick={()=>openLibrary(true)}>📌 {marks.pin.body.slice(0,90)}</button>}
              {library&&<section className="toolSheet roomPanel">
              <div className="listTitle"><strong>{chatName(selected)}</strong><button onClick={()=>openLibrary(false)}>Закрыть</button></div>
              {roomId&&groups&&<button onClick={()=>{openLibrary(false);panel('members')}}>Участники и приглашения</button>}
              <button className="togglePin" onClick={()=>mark('chat-pin','',pinned.has(current)?'no':'yes')}>{pinned.has(current)?'Открепить чат':'Закрепить чат'}</button>
              <div className="folderChoices">{Array.from(new Set(['Работа','Семья',...Object.values(folders||{})])).map(name=><button key={name} aria-pressed={folders?.[current]===name} onClick={()=>mark('folder','',name)}>{name}</button>)}</div>
              <label>Создать папку<input maxLength={24} value={label} placeholder="Например, Работа" onChange={e=>setLabel(e.target.value)}/></label>
              <button disabled={!label.trim()} onClick={()=>mark('folder','',label)}>Добавить чат в папку</button>
              {folders?.[current]&&<button onClick={()=>mark('folder')}>Убрать из папки</button>}
              {marks.pin&&<article><strong>Закреплено для меня</strong><p>{marks.pin.body}</p><button onClick={()=>mark('pin',marks.pin!.id)}>Открепить</button></article>}
              <h3>Избранное этого чата</h3>
              {!marks.saved?.length&&<p>Нажмите на сообщение и выберите «В избранное».</p>}
              {marks.saved?.map(m=><article key={m.id}><Content scope={scope} chat={current} text={m.body}/><button onClick={()=>mark('save',m.id)}>Убрать</button></article>)}
              </section>}
              {groups&&roomId&&rooms==='members' &&<Rooms id={roomId} me={userId} members={people} refresh={()=>update(v=>v+1)} close={()=>panel('')}/>}
              {finding&&<HistorySearch scope={scope} key={selected.chat_id} id={selected.chat_id} en={en} close={()=>find(false)} reply={beginReply}/>}
              {forward&&<section className="toolSheet"><div className="listTitle"><strong>{en?'Forward as draft':'Переслать как черновик'}</strong><button onClick={()=>share(null)} aria-label="Закрыть"><ChatIcon name="close"/></button></div>
                <p>{forward.body.slice(0,120)}</p>
                {chats.filter(c=>c.kind==='direct'&&c.chat_id!==selected.chat_id&&!c.request_pending).map(c=><button className="recipient" key={c.chat_id} onClick={async()=>{
                  const origin=selectedIdRef.current;
                  const saved=await readPrivate(scope,'draft.'+c.chat_id);
                  if(origin!==selectedIdRef.current||accountRef.current!==userId)return;
                  const old=draftsRef.current.get(c.chat_id)??saved;
                  if(old&&!window.confirm(en?'Replace the existing draft?':'Заменить существующий черновик?'))return;
                  draftsRef.current.set(c.chat_id,forward.body);
                  void savePrivate(scope,"draft."+c.chat_id,forward.body);
                  chooseChat(c);
                  composer.current?.focus();
                }}>{chatName(c)} · @{c.peer_username}</button>)}
                {moreChats&&<button onClick={loadMoreChats}>{en?'More':'Загрузить ещё'}</button>}
                {!chats.some(c=>c.chat_id!==selected.chat_id&&!c.request_pending)&&<p>{en?'No other accepted chats':'Нет других принятых диалогов'}</p>}
              </section>}
              <div className="messageList"  ref={messageListRef} role="log" aria-label={t.message} aria-relevant="additions" onScroll={(event) => {
                const pane = event.currentTarget;
                const gap = pane.scrollHeight - pane.scrollTop - pane.clientHeight;
                setAway(gap > 80);
                shouldStickToBottomRef.current = gap <= 80;
                if (pane.scrollTop < 55 && gap > 70 && hasOlder && !messageLoading && !olderLoading) void loadOlder();
              }}>
                {hasOlder ? <button className="loadOlderButton" type="button" onClick={loadOlder} disabled={olderLoading}>{olderLoading ? t.loading : t.older}</button> : null}
                {messageLoading && messages.length === 0 ? <div className="messageSkeleton" aria-label={t.loadingHistory}>
                  <Skeleton width="48%" height={36}/><Skeleton width="63%" height={48}/><Skeleton width="42%" height={36}/>
                </div> : null}
                {!messageLoading && !visibleMessages.length && !error && <div className="dayChip">{en?'Start the conversation':'Напишите первое сообщение'}</div>}
                {visibleMessages.map((message,index) => {
                  const date = new Date(message.created_at);
                  const startsDay = !index || new Date(visibleMessages[index-1].created_at).toDateString() !== date.toDateString();
                  const read = message.sequence <= (selected.peer_read_sequence ?? 0);
                  const delivered=delivery?.chat===current&&delivery.scope===scope&&delivery.ids.has(message.id);
                  const status = read ? (en?'Read':'Прочитано') : delivered ? (en?'Delivered':'Доставлено') : (en?'Accepted by server':'Принято сервером');
                  const mine = message.sender_id === userId;
                  const replied = message.reply_to_id ? messageByID.get(message.reply_to_id) : undefined;
                  return (
                    <div className="messageEntry" key={message.sender_id+':'+message.client_message_id}>
                    {startsDay && <div className="dayChip">{date.toDateString() === new Date().toDateString() ? (en?'Today':'Сегодня') : date.toLocaleDateString(en?'en-US':'ru-RU',{day:'numeric', month:'long',year:'numeric'})}</div>}
                    {index===dividerIndex&&<div className="unreadDivider"><span>{en?'Unread messages':'Непрочитанные сообщения'}</span></div>}
                    <div onTouchStart={e=>{const t=e.touches[0];touch.current=e.touches.length===1?{x:t.clientX,y:t.clientY}:null;}}
                      onTouchCancel={()=>{touch.current=null;}}
                      onTouchEnd={e=>{
                        const start=touch.current;touch.current=null;
                        if(!start||message.deleted_at||message.local_status)return;
                        const end=e.changedTouches[0], dx=end.clientX-start.x;
                        if(Math.abs(dx)<72||Math.abs(end.clientY-start.y)>32)return;
                        setActiveActions('');
                        if(dx>0)beginReply(message);else if(!message.body.startsWith('file:'))share(message);
                      }} className={`messageRow ${mine ? 'isMine' : ''}`}>
                      <div onClick={event=>{
                        if (!message.local_status && !message.deleted_at && !(event.target as Element).closest('button') && !window.getSelection()?.toString())
                          setActiveActions(prev=>prev===message.id?'':message.id);
                      }} className={`messageBubble ${message.local_status === 'failed' ? 'isFailed' : ''}`}>
                        {message.reply_to_id && !replied && <small>{en?'Reply to earlier message':'Ответ на более раннее сообщение'}</small>}
                        {replied ? <button className="messageReplyPreview" type="button" onClick={() => document.getElementById(`message-${replied.id}`)?.scrollIntoView({ block: 'center' })}>{replied.body || t.removed}</button> : null}
                        {roomId&&!mine&&<span className="roomSender">{people.find(p=>p.user_id===message.sender_id)?.display_name||'Участник'}</span>}
                        <p id={`message-${message.id}`}>{message.deleted_at ? t.removed : <Content created={message.created_at} scope={scope} key={message.chat_id+message.id+message.body.slice(0,42)} chat={message.chat_id} text={message.body}/>}</p>
                        {!message.deleted_at&&marks.reactions?.filter(r=>r.id===message.id).map(r=><button className="reactionChip" key={r.reaction} aria-pressed={r.mine} onClick={()=>mark('react',message.id,r.reaction)}>{r.reaction} {r.n}</button>)}
                        <div className="messageMeta">
                          <time dateTime={message.created_at}>{date.toLocaleTimeString(en?'en-GB':'ru-RU',{hour:'2-digit',minute:'2-digit'})}</time>
                          {mine && !message.local_status && <span className="receipt" data-state={read?'read':delivered?'delivered':'sent'} role="img"  aria-label={status} title={status}><ChatIcon name={read||delivered?'read':'sent'}/></span>}
                          {message.edited_at ? <span>{t.edited}</span> : null}
                          {message.local_status === 'sending' ? <span>{networkOnline ? t.sending : (en?'Queued':'В очереди')}</span> : null}
                          {message.local_status === 'failed' ? <><button type="button" onClick={() => void retry(message)}>{t.retry}</button><button type="button" onClick={()=>void discard(message)}>{en?'Remove':'Убрать'}</button></> : null}
                        </div>
                        {!message.local_status && !message.deleted_at ? (
                          <div className="messageActionContainer">
                            <button className="messageActionToggle" type="button" aria-label={language === 'en' ? 'Message actions' : 'Действия с сообщением'} aria-expanded={activeActions === message.id} onClick={() => setActiveActions((id) => id === message.id ? '' : message.id)}>···</button>
                            {activeActions === message.id ? <div className="messageActions">
                              {['👍','❤️','😂'].map(icon=><button key={icon} onClick={()=>{void mark('react',message.id,icon);setActiveActions('')}}>{icon}</button>)}
                              <button onClick={()=>{void mark('save',message.id);setActiveActions('')}}>{marks.saved?.some(m=>m.id===message.id)?'Убрать из избранного':'В избранное'}</button>
                              <button onClick={()=>{void mark('pin',message.id);setActiveActions('')}}>{marks.pin?.id===message.id?'Открепить':'Закрепить для меня'}</button>
                              <button type="button" onClick={() => { beginReply(message); setActiveActions(''); }}>{t.reply}</button>
                              <button type="button" disabled={message.body.startsWith("file:")} onClick={()=>{share(message);setActiveActions('');}}>{en?'Forward':'Переслать'}</button>
                              {mine && !message.body.startsWith("file:") ? <button type="button" onClick={() => { beginEdit(message); setActiveActions(''); }}>{t.edit}</button> : null}
                              {mine ? <button type="button" className="danger" onClick={() => { void removeMessage(message); setActiveActions(''); }}>{t.delete}</button> : null}
                            </div> : null}
                          </div>
                        ) : null}
                      </div>
                    </div></div>
                  );
                })}
              </div>
              {away && <div className="latestAnchor"><button className="toLatest" aria-label={en?'Latest messages':'К последним сообщениям'} onClick={()=>{shouldStickToBottomRef.current=true;setAway(false);const pane=messageListRef.current;if(pane) pane.scrollTop=pane.scrollHeight;}}><ChatIcon name="down"/>{selected.unread_count>0&&<b className="latestCount">{selected.unread_count}</b>}</button></div>}
              {roomId&&roomState?.id===roomId&&roomState.banned?<div className="pendingNotice" role="status">Группа заблокирована администрацией. История доступна для чтения.</div>:<>
              {selected.request_pending && selected.last_message && !editing && <div className="pendingNotice">{en?'Waiting for your invitation to be accepted':'Запрос отправлен. Дождитесь ответа собеседника.'}</div>}
              {(replyingTo || editing) ? (
                <div className="composerContext">
                  <div><strong>{editing ? t.editing : t.answer}</strong><span>{editing ? editing.body : replyingTo?.body}</span></div>
                  <button type="button" onClick={cancelComposerContext} aria-label={t.cancel}>✕</button>
                </div>
              ) : null}
              {emoji&&<div className="emojiPanel"><div className="emojiTabs">{['😀','👍','❤️','🌞','🕘','🐱'].map((tab,i)=><button type="button" key={tab} aria-label={['Лица','Жесты','Символы','Разное','Недавние','Стикеры'][i]} aria-pressed={emojiCategory===i} onMouseDown={e=>e.preventDefault()} onClick={()=>setEmojiCategory(i)}>{tab}</button>)}<button type="button" aria-label="Закрыть эмодзи" onClick={()=>pick(false)}>×</button></div>{emojiCategory===5?<div className="stickerPicker"><div className="stickerTabs">{stickerPacks.map((p,i)=><button type="button" key={p.name} aria-pressed={stickerPack===i} onClick={()=>setStickerPack(i)}>{p.name}</button>)}</div><div className="stickerGrid">{stickerPacks[stickerPack].items.map(id=><button type="button" key={id} disabled={!!editing||!!(selected.request_pending&&selected.last_message)} onClick={()=>void send(undefined,"sticker:"+id)}><Sticker id={id}/></button>)}</div></div>:<div className="emojiGrid">{(emojiCategory===4?recentEmoji:emojiGroups[emojiCategory]).map(icon=><button key={icon} type="button" onMouseDown={e=>e.preventDefault()} onClick={()=>{
                const box=composer.current;if(!box)return;
                const at=Math.min(draft.length,emojiSelection.current.start);
                const value=draft.slice(0,at)+icon+draft.slice(Math.min(draft.length,emojiSelection.current.end));
                if(value.length>4096)return;
                draftVersion.current++;setDraft(value);if(!editing){draftsRef.current.set(selected.chat_id,value);void savePrivate(scope,"draft."+selected.chat_id,value)}
                setRecentEmoji(old=>[icon,...old.filter(x=>x!==icon)].slice(0,24));
                emojiSelection.current={start:at+icon.length,end:at+icon.length};
                if(!window.matchMedia('(pointer:coarse)').matches)box.focus();requestAnimationFrame(()=>box.setSelectionRange(at+icon.length,at+icon.length));
              }}>{icon}</button>)}</div>}</div>}
              <form className="messageComposer"  onSubmit={send}>
                
                <Attach key={userId+selected.chat_id} chat={selected.chat_id} disabled={!!roomId||!!editing||!!selected.request_pending||saving.current} onSend={body=>send(undefined,body)}/>
                <button type="button" className="pickEmoji" aria-label={en?'Emoji':'Эмодзи'} aria-expanded={emoji} onMouseDown={e=>e.preventDefault()} onClick={()=>{const box=composer.current;if(!emoji&&box){emojiSelection.current={start:box.selectionStart,end:box.selectionEnd};if(window.matchMedia('(pointer:coarse)').matches)box.blur()}pick(!emoji)}}><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9 10v.5m6-.5v.5M8 14q4 5 8 0"/></svg></button>
                <textarea ref={composer} value={draft} onFocus={()=>pick(false)} autoCapitalize="sentences" autoCorrect="on" spellCheck={true} inputMode="text" onChange={(e) => {
                  const next = e.target.value;
                  draftVersion.current++;
                  setDraft(next);
                  if (!editing && selectedIdRef.current) {draftsRef.current.set(selectedIdRef.current, next);void savePrivate(scope,"draft."+selectedIdRef.current,next)}
                }} rows={1} maxLength={4096} enterKeyHint="enter" placeholder={editing ? t.edit : t.message} aria-label={t.message} onKeyDown={(e) => {
                  // Do not submit mid-composition for Cyrillic/Chinese IMEs.
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229 && !window.matchMedia('(pointer:coarse)').matches) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                  if(e.key==='Escape'&&emoji)pick(false);
                  else if (e.key === 'Escape' && (replyingTo || editing)) cancelComposerContext();
                }} />
                <button className="sendMessageButton" type="submit" onMouseDown={e=>e.preventDefault()} disabled={!draft.trim() || Boolean(selected.request_pending && selected.last_message && !editing)} aria-label={editing ? t.save : t.send}><ChatIcon name={editing?'sent':'send'}/></button>
              </form></>}
            </>
          )}
        </section>
        {details&&selected&&<aside className="peerDetails" aria-label={en?'Conversation details':'Информация о собеседнике'}>
          <header><strong>{en?'Conversation':'Собеседник'}</strong><button type="button" onClick={()=>setDetails(false)} aria-label={en?'Close details':'Закрыть информацию'}>×</button></header>
          <Avatar name={chatName(selected)}/>
          <h2>{chatName(selected)}</h2>
          {selected.peer_username&&<p>@{selected.peer_username}</p>}
          <a href={selected.peer_username?'/u/'+encodeURIComponent(selected.peer_username):'/groups/'+selected.chat_id}>{en?'Open profile':'Открыть профиль'}</a>
          <button type="button" onClick={()=>{setDetails(false);find(true)}}>{en?'Search messages':'Найти сообщение'}</button>
          <button type="button" onClick={()=>{setDetails(false);openLibrary(true)}}>{en?'Saved in this chat':'Избранное этого чата'}</button>
        </aside>}
      </div>
    </AppShell>
  );
}