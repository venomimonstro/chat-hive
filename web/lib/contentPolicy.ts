function origins() {
  const raw = process.env.NEXT_PUBLIC_API_BASE_URL || '';
  if (!raw) return { api: "'self'", ws: "'self'" };
  try {
    const api = new URL(raw);
    const ws = new URL(raw);
    ws.protocol = api.protocol === 'https:' ? 'wss:' : 'ws:';
    return { api: api.origin, ws: ws.origin };
  } catch {
    return { api: "'self'", ws: "'self'" };
  }
}

const { api: apiOrigin, ws: wsOrigin } = origins();
export function contentPolicy(nonce: string) {
return [
  "default-src 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "form-action 'self'",
  `connect-src 'self' ${apiOrigin} ${wsOrigin}`,
  `img-src 'self' data: blob: ${apiOrigin}`,
  "media-src 'self' blob:",
  "font-src 'self' data:",
  "manifest-src 'self'",
  "worker-src 'self' blob:",
  `script-src 'self' 'nonce-${nonce}'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'"
].join('; ');
}
