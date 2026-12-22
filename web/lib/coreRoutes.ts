// Shared, auditable policy for the deliberately small first commercial release.
const pages = new Set([
 '/contacts', '/settings', '/', '/login', '/welcome', '/onboarding', '/me', '/requests',
 '/settings/profile', '/settings/traffic', '/settings/security', '/settings/language'
]);
export function corePageAllowed(path: string): boolean {
 if(path==='/pwa-192.png'||path==='/pwa-512.png')return true;
 if (path==='/offline.html' || path==='/offline.js')return true;
 if(['/legal/offer','/legal/terms','/legal/privacy','/legal/consent'].includes(path))return true;
 if (/^\/u\/[a-zA-Z0-9_]{3,32}$/.test(path)||path==='/groups/new'||/^\/groups\/[a-f0-9-]{36}$/.test(path)||/^\/join\/[A-Za-z0-9_-]{43}$/.test(path))return true;
 if (pages.has(path)) return true;
 if (path.startsWith('/auth/')) return true;
 if (path === '/hive-lines.svg' || path === '/admin' || path.startsWith('/admin/')) return true; // Admin has independent passkey gate.
 if (path === '/manifest.webmanifest' || path === '/sw.js' || path === '/icon.svg') return true;
 return false;
}
