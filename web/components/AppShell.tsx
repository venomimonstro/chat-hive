'use client';

import Link from 'next/link';
import {usePathname} from 'next/navigation';
import {ChatIcon} from './ChatIcon';
import {useEffect,useRef,type ReactNode} from 'react';
import { RealtimeBridge } from './RealtimeBridge';
import { useLanguage } from '../lib/language';

export function AppShell({ children, active = 'Чаты', wide = false }: {
  children: ReactNode; active?: 'Чаты' | 'Открыть' | 'Я'; wide?: boolean
}) {
  const { t,language } = useLanguage();
  const path=usePathname();
  const en=language==='en';
  const shell=useRef<HTMLElement>(null);
  useEffect(()=>{
    const node=shell.current;if(!node)return;
    const viewport=window.visualViewport;
    let frame=0;
    const sync=()=>{
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(()=>{
        if(!window.matchMedia('(max-width:820px)').matches|| (viewport&&Math.abs(viewport.scale-1)>.05)){
          node.style.removeProperty('--aio-visible-height');node.style.removeProperty('--aio-visible-top');return;
        }
        node.style.setProperty('--aio-visible-height',Math.round(viewport?.height||window.innerHeight)+'px');
        node.style.setProperty('--aio-visible-top',Math.max(0,Math.round(viewport?.offsetTop||0))+'px');
        node.dataset.keyboard=String(Boolean(viewport&&window.innerHeight-viewport.height>100));
      });
    };
    sync();
    viewport?.addEventListener('resize',sync);viewport?.addEventListener('scroll',sync);
    window.addEventListener('resize',sync);window.addEventListener('pageshow',sync);
    document.addEventListener('visibilitychange',sync);document.addEventListener('focusin',sync);document.addEventListener('focusout',sync);
    return()=>{cancelAnimationFrame(frame);viewport?.removeEventListener('resize',sync);viewport?.removeEventListener('scroll',sync);window.removeEventListener('resize',sync);window.removeEventListener('pageshow',sync);document.removeEventListener('visibilitychange',sync);document.removeEventListener('focusin',sync);document.removeEventListener('focusout',sync)};
  },[]);
  return (
    <main ref={shell} className={`appShell coreShell ${wide ? 'appShell--wide' : ''}`}>
      <RealtimeBridge />
      <section className={`appDevice ${wide ? 'appDevice--wide' : ''}`} aria-label="AIOSAY">
        <div className="coreTopbar">
          <a className="coreBrand" href="/" aria-label="AIOSAY — chats">
            <span className="coreBrandIcon">A</span><strong>AIOSAY</strong>
            <span className="coreBrandBeta">beta</span>
          </a>
          <div className="coreTopActions">
            <a className="topRequests" href="/requests" aria-label={t.messageRequests} title={t.messageRequests}><ChatIcon name="contacts"/><span>{t.messageRequests}</span></a>
            <a href="/settings/language" aria-label={t.language}>RU / EN</a>
          </div>
        </div>
        <div className="appContent">{children}</div>
        <nav className="appNav" aria-label={t.main}>
          {[
            {href:'/',label:t.chats,icon:'chat' as const,on:path==='/'},
            {href:'/contacts',label:en?'People':'Контакты',icon:'contacts' as const,on:path==='/contacts'},
            {href:'/settings',label:en?'Settings':'Настройки',icon:'settings' as const,on:path.startsWith('/settings')},
            {href:'/me',label:en?'Profile':'Профиль',icon:'user' as const,on:path==='/me'}
          ].map(item=><Link key={item.href} href={item.href} aria-current={item.on?'page':undefined} className={`appNav__item ${item.on?'isActive':''}`}><ChatIcon name={item.icon}/><b>{item.label}</b></Link>)}
        </nav>
      </section>
    </main>
  );
}
