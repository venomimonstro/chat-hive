import { contentPolicy } from './lib/contentPolicy';
import { NextRequest, NextResponse } from 'next/server';
import { corePageAllowed } from './lib/coreRoutes';

// The API has its own independent core-launch gate. This navigation gate is
// only for clarity: users must not discover unlaunched screens via deep links.
export function middleware(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (path.startsWith('/api/')) return NextResponse.next();
  if (process.env.CHAT_LAUNCH_MODE !== 'full' && !corePageAllowed(path)) {
    const target = request.nextUrl.clone();
    target.pathname = '/';
    target.search = '';
    return NextResponse.redirect(target, 307);
  }

  // Next extracts the nonce from the forwarded CSP during dynamic rendering.
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
  const policy = contentPolicy(nonce);
  const headers = new Headers(request.headers);
  headers.set('Content-Security-Policy', policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', policy);
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}
export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|pwa-192.png|pwa-512.png|icon.svg|manifest.webmanifest|sw.js).*)']
};
