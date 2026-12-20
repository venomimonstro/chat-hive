'use client';
import {useEffect,useState} from 'react';
import {getCurrentSession} from '../../lib/api';
import {useLanguage} from '../../lib/language';
import {ChatIcon} from '../../components/ChatIcon';

export function WelcomeClient(){
 const en=useLanguage().language==='en';
 const [status,setStatus]=useState<'checking'|'guest'|'error'>('checking');
 useEffect(()=>{let live=true;void getCurrentSession().then(s=>{if(!live)return;if(s)location.replace('/');else setStatus('guest')}).catch(()=>{if(live)setStatus('error')});return()=>{live=false}},[]);
 if(status!=='guest')return <main className="loginCanvas"><section className="loginPanel" role="status"><h1>AIOSAY</h1><p>{status==='checking'?'Открываем ваш аккаунт…':'Не удалось проверить сессию. Проверьте соединение.'}</p>{status==='error'&&<button className="uiButton" onClick={()=>location.reload()}>Повторить</button>}</section></main>;
 return <main className="landing">
  <header><strong><ChatIcon name="chat"/> AIOSAY</strong><a href="/login">{en?'Sign in':'Войти'} ↗</a></header>
  <section>
    <div><small>{en?'PERSONAL MESSAGING':'ЛИЧНАЯ ПЕРЕПИСКА'}</small>
    <h1>{en?'One conversation.':'Один разговор.'}<br/><em>{en?'Any screen.':'Любой экран.'}</em></h1>
    <p>{en?'Start on your phone and continue on your computer. Just open the browser.':'Начните разговор на телефоне и продолжите на компьютере. Достаточно открыть браузер.'}</p>
    <a className="start" href="/login">{en?'Start chatting':'Начать общаться'} <ChatIcon name="send"/></a>
    </div>
    <aside aria-label={en?'Example chat':'Пример чата'}>
      <div><b>М</b><strong>{en?'Maria':'Мария'}</strong></div>
      <p>{en?'Coffee at five?':'В пять за кофе? ☕'} <time>14:26</time></p>
      <p>{en?'Sure! Just leaving the office':'Да! Как раз выхожу из офиса'} <time>14:27 ✓✓</time></p>
      <p>{en?'I’ll grab our usual table':'Займу наш столик у окна 💙'} <time>14:28</time></p>
      <a href="/login">{en?'Write a message':'Написать сообщение'} <ChatIcon name="send"/></a>
    </aside>
  </section>
  <footer>{(en?[['On the move','Offline messages wait on this device until you reconnect.'],['Find the details','Search your conversation by word or phrase.'],['Your choice','Phone lookup stays off until you enable it.']]:[['Даже в метро','Если сеть пропала, сообщение останется в очереди на устройстве до подключения.'],['Найдите нужное','Вспомните слово или фразу, чтобы найти сообщение в переписке.'],['Вы решаете, кто вас найдёт','Поиск по номеру телефона выключен, пока вы сами его не разрешите.']]).map(([title,copy])=><article key={title}><strong>{title}</strong><p>{copy}</p></article>)}</footer>
 </main>
}
