'use client';

import { authenticatedRequest } from './api';

export type MessageRequest = {
  chat_id: string;
  requester_id: string;
  username: string;
  display_name: string;
  body: string;
  created_at: string;
  shared_interests: number;
  mutual_followers: number;
};

async function call(path: string, init: RequestInit = {}) {
  const response = await authenticatedRequest(path, init);
  return response;
}

export async function listMessageRequests(): Promise<MessageRequest[]> {
  const response = await call('/api/v1/message-requests?limit=100');
  if (!response.ok) throw new Error('Не удалось загрузить запросы');
  const payload = await response.json() as { items: MessageRequest[] };
  return payload.items;
}

export async function decideMessageRequest(chatId: string, accept: boolean) {
  const response = await call(`/api/v1/message-requests/${encodeURIComponent(chatId)}/${accept ? 'accept' : 'reject'}`, { method: 'POST' });
  if (!response.ok) throw new Error(response.status===404?'Запрос уже обработан или недоступен':'Не удалось обработать запрос');
}
