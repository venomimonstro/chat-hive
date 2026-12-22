import type { Metadata, Viewport } from 'next';
import { PWARegister } from '../components/PWARegister';
import './globals.css';
import './legal.css';
import './auth.css';
import './onboarding.css';
import './profile.css';
import './security.css';
import './messenger.css';
import './trust.css';
import './hive.css';
import './mobile.css';
import './people.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'AIOSAY — Личные сообщения',
  description: 'Лёгкий и безопасный мессенджер для личной переписки.',
  manifest: '/manifest.webmanifest',
  appleWebApp: { capable: true, title: 'AIOSAY', statusBarStyle: 'default' },
  formatDetection: { telephone: false },
  icons: { icon: '/icon.svg', apple: '/pwa-192.png' }
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#0b0d10' }
  ]
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ru">
      <body>
        <PWARegister />
        {children}
      </body>
    </html>
  );
}
