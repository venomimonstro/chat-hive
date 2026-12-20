'use client';
import {usePathname} from 'next/navigation';

export function AdminNav({roles}:{roles:string[]}) {
  const active = usePathname();
  const owner = roles.includes('owner');
  const links = [
    ['/admin/control','Пользователи и проверки',owner],
    ['/admin/integrations','Интеграции',owner],
    ['/admin/legal','Документы и реквизиты',owner || roles.includes('legal')],
    ['/admin/product','Обзор',owner],
    ['/admin/security','Безопасность',owner || roles.includes('security')],
    ['/admin/moderation','Модерация',owner || roles.some(role=>['moderator','senior_moderator','legal','security'].includes(role))],
    ['/','Вернуться в чат',true]
  ] as const;
  return <aside className="adminSidebar">
    <a className="adminBrand" href="/admin">AIOSAY <span>Управление</span></a>
    <nav aria-label="Разделы управления">{links.map(([href,title,allowed])=>allowed &&
      <a key={href} href={href} aria-current={active===href?'page':undefined} className={active===href?'isActive':''}>{title}</a>)}</nav>
    <div className="adminRoles">{roles.map(role=><span key={role}>{role==='owner'?'Владелец':role}</span>)}</div>
  </aside>;
}
