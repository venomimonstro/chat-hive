import '../admin.css';
import type { ReactNode } from 'react';
export default function AdminLayout({ children }: {children:ReactNode}) { return <><a className="adminReturn" href="/">← Вернуться в чат</a>{children}</>; }
