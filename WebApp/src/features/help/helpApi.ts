import { useQuery } from '@tanstack/react-query';

import { apiRequest } from '@/api/client';
import { qk } from '@/api/queryKeys';
import type { HelpChat, HelpChatSummary, NewHelpMessage } from '@/domain/types';

const enc = encodeURIComponent;

/** Saved chats keep only questions and dates (max HELP_CHAT_LIMIT, else 409); answers rerun from live data. */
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
