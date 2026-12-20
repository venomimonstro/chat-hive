'use client';
import Link from 'next/link';
import {AppShell} from '../../components/AppShell';
import {AdminEntry} from '../../components/AdminEntry';
import {ChatIcon} from '../../components/ChatIcon';
export default function Settings(){
 const items=[
  ['/settings/profile','Аккаунт','Имя, ник и информация о себе','user'],
  ['/settings/security','Конфиденциальность и устройства','Сеансы, пароль и безопасность','settings'],
  ['/settings/traffic','Данные и память','Экономия трафика и загрузка медиа','down'],
  ['/settings/language','Язык','Русский / English','chat'],
  ['/requests','Запросы сообщений','Новые собеседники','contacts']
 ] as const;
 return <AppShell><section className="mobileDirectory settingsDirectory">
  <h1>Настройки</h1><div className="settingsTiles">{items.map(([href,title,description,icon])=><Link key={href} href={href}><span><ChatIcon name={icon}/></span><div><strong>{title}</strong><small>{description}</small></div><b aria-hidden="true">›</b></Link>)}</div>
  <AdminEntry/>
 </section></AppShell>
}
