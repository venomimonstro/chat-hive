'use client';
import { signalSessionBoundary } from './api';

import { authenticatedRequest, setAccessToken } from './api';

async function authorized(path: string, init: RequestInit = {}) {
  const response = await authenticatedRequest(path, init);
  return response;
}

async function message(response: Response) {
  const body = await response.json().catch(() => null);
  return body?.error?.message ?? 'Не удалось выполнить операцию';
}

export async function downloadAccountExport() {
  const response = await authorized('/api/v1/me/data-export');
  if (!response.ok) throw new Error(await message(response));
  const blob = await response.blob();
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = `chat-data-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 1000);
}

export async function deleteAccount(confirmation: string) {
  const response = await authorized('/api/v1/me/account', {
    method: 'DELETE',
    body: JSON.stringify({ confirmation })
  });
  if (!response.ok) throw new Error(await message(response));
  setAccessToken(null);
  signalSessionBoundary();
}
