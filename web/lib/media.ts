'use client';

import { request, authenticatedRequest } from './api';

export type MediaObject = {
  id: string;
  mime_type: string;
  byte_size: number;
  width: number;
  height: number;
  url: string;
};

export async function uploadImage(file: File): Promise<MediaObject> {
  if (!['image/jpeg', 'image/png'].includes(file.type)) throw new Error('Поддерживаются JPEG и PNG.');
  if (file.size <= 0 || file.size > 8 * 1024 * 1024) throw new Error('Размер изображения должен быть не больше 8 МБ.');
  const form = new FormData();
  form.append('file', file, file.name);
  const response = await authenticatedRequest('/api/v1/media/images', { method: 'POST', body: form });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(payload?.error?.message ?? 'Не удалось загрузить изображение');
  }
  return response.json() as Promise<MediaObject>;
}

export async function fetchMediaBlob(url: string): Promise<Blob> {
  if (!/^\/api\/v1\/media\/[a-zA-Z0-9_-]+\/content$/.test(url)) {
    throw new Error('Недопустимый адрес изображения');
  }
  const response = await request(url);
  if (!response.ok) throw new Error('Изображение недоступно');
  return response.blob();
}
