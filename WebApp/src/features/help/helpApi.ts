import { useQuery } from '@tanstack/react-query';

import { apiRequest } from '@/api/client';
import { qk } from '@/api/queryKeys';
import type { HelpChat, HelpChatSummary, NewHelpMessage } from '@/domain/types';

const enc = encodeURIComponent;

/**
 * The help assistant's chat history. The backend stores each owner's chats
 * (at most HELP_CHAT_LIMIT) and only their structure: which questions, which
 * dates. Answers are run again from live data whenever a chat is shown.
 *
 *   GET    /api/help/chats                list, most recently used first
 *   POST   /api/help/chats                { title } -> the new chat; 409 HELP_CHAT_LIMIT when the owner already has the most
 *   GET    /api/help/chats/:id            one chat with its messages
 *   POST   /api/help/chats/:id/messages   { messages } -> the chat
 *   DELETE /api/help/chats/:id
 */
export const helpService = {
  list: () => apiRequest<HelpChatSummary[]>('/api/help/chats'),
  get: (id: string) => apiRequest<HelpChat>(`/api/help/chats/${enc(id)}`),
  create: (title: string) => apiRequest<HelpChat>('/api/help/chats', { method: 'POST', body: { title } }),
  append: (id: string, messages: NewHelpMessage[]) => apiRequest<HelpChat>(`/api/help/chats/${enc(id)}/messages`, { method: 'POST', body: { messages } }),
  remove: (id: string) => apiRequest<void>(`/api/help/chats/${enc(id)}`, { method: 'DELETE' }),
};

export const helpChatsKey = [...qk.help, 'chats'] as const;

/** The owner's chats, loaded once the assistant is opened. */
export function useHelpChats(enabled: boolean) {
  return useQuery({ queryKey: helpChatsKey, queryFn: helpService.list, enabled, staleTime: 30_000 });
}
