'use client';

import Link from 'next/link';
import {usePathname} from 'next/navigation';
import {ChatIcon} from './ChatIcon';
import type { ReactNode } from 'react';
import { RealtimeBridge } from './RealtimeBridge';
import { useLanguage } from '../lib/language';

export function AppShell({ children, active = 'Чаты', wide = false }: {
  children: ReactNode; active?: 'Чаты' | 'Открыть' | 'Я'; wide?: boolean
}) {
  const { t,language } = useLanguage();
  const path=usePathname();
  const en=language==='en';
  return (
    <main className={`appShell coreShell ${wide ? 'appShell--wide' : ''}`}>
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
