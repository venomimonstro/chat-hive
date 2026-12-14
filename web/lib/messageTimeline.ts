import type { ChatMessage } from './api';
import type { OutboxItem } from './outbox';

export type TimelineMessage = ChatMessage & { local_status?: 'sending' | 'failed' };

// Client ids are unique per sender. A late queue snapshot must never replace
// a durable acknowledgement, deletion or a more recent edit.
export function reconcileTimeline(
  current: TimelineMessage[], fetchedNewestFirst: ChatMessage[], queued: OutboxItem[],
  userId: string, chatId: string, keepOlder = false
): TimelineMessage[] {
  const key = (message: ChatMessage) => (message.sender_id || userId) + ':' + message.client_message_id;
  const items = new Map<string, TimelineMessage>();
  const fetched = fetchedNewestFirst.filter(m => m.chat_id === chatId);
  const first = fetched.at(-1)?.sequence;
  for (const message of current) {
    if (message.chat_id !== chatId) continue;
    if (keepOlder || first === undefined || message.local_status || message.sequence >= first)
      items.set(key(message), message);
  }
  for (const message of fetched) {
    const old = items.get(key(message));
    if (old?.deleted_at || (!message.deleted_at && old?.edited_at &&
        (!message.edited_at || Date.parse(old.edited_at) > Date.parse(message.edited_at)))) continue;
    items.set(key(message), message);
  }
  for (const item of queued) {
    const id = userId + ':' + item.client_message_id;
    if (item.user_id !== userId || item.chat_id !== chatId || items.has(id)) continue;
    items.set(id, {
      id: 'local-' + item.client_message_id, chat_id: chatId, sender_id: userId,
      client_message_id: item.client_message_id, sequence: Number.MAX_SAFE_INTEGER,
      type: 'text', body: item.body, reply_to_id: item.reply_to_id,
      created_at: item.created_at, local_status: item.manual_retry ? 'failed' : 'sending'
    });
  }
  return [...items.values()].sort((a,b) => a.sequence - b.sequence || a.created_at.localeCompare(b.created_at));
}
