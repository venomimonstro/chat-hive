'use client';

import { authenticatedRequest } from './api';

export type GroupDetails = {
  chat_id: string;
  title: string;
  description: string;
  role: 'owner' | 'admin' | 'member';
  members_count: number;
};

async function apiFetch(path: string, init: RequestInit = {}) {
  const response = await authenticatedRequest(path, init);
  return response;
}

async function errorMessage(response: Response) {
  const payload = await response.json().catch(() => null);
  return payload?.error?.message ?? 'Request failed';
}

export async function getGroupDetails(chatId: string): Promise<GroupDetails> {
  const response = await apiFetch(`/api/v1/groups/${encodeURIComponent(chatId)}`);
  if (!response.ok) throw new Error(await errorMessage(response));
  return response.json() as Promise<GroupDetails>;
}

export async function transferGroupOwnership(chatId: string, username: string) {
  const response = await apiFetch(`/api/v1/groups/${encodeURIComponent(chatId)}/owner`, {
    method: 'POST', body: JSON.stringify({ username })
  });
  if (!response.ok) throw new Error(await errorMessage(response));
}

export async function moderateDeleteGroupMessage(chatId: string, messageId: string) {
  const response = await apiFetch(`/api/v1/groups/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}`, {
    method: 'DELETE'
  });
  if (!response.ok && response.status !== 404) throw new Error(await errorMessage(response));
}
