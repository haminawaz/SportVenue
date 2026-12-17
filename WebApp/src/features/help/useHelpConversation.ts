import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { ApiError } from '@/api/client';
import { HELP_CHAT_LIMIT, type HelpMessage, type NewHelpMessage } from '@/domain/types';

import { helpChatsKey, helpService, useHelpChats } from './helpApi';
import { dataTopic, type DayRange } from './helpFunctions';
import { questionOf } from './HelpParts';

/** How long the mascot "types" before it replies. */
const TYPING_MS = 650;

/** What the owner is told when the history is full. */
export const LIMIT_TITLE = `You've reached the ${HELP_CHAT_LIMIT}-chat limit`;

type Chat = { id: string | null; title: string; messages: HelpMessage[] };
/** One conversation's identity, so a reply or a save that finishes late never lands in a chat opened since. */
type Conv = { id: string | null };

const EMPTY: Chat = { id: null, title: '', messages: [] };
let seq = 0;
const local = (m: NewHelpMessage): HelpMessage => ({ ...m, id: `local-${++seq}`, at: new Date().toISOString() }) as HelpMessage;

type Options = {
  open: boolean;
  reduced: boolean;
  /** The log should follow new messages again; with `jump`, its next move is a jump, not a glide (another chat opens). */
  follow: (jump: boolean) => void;
  focusPanel: () => void;
};

/**
 * The help assistant's conversation: the open chat, the saved history and the
 * replies. It saves in order, and a late answer never lands in another chat.
 */
export function useHelpConversation({ open, reduced, follow, focusPanel }: Options) {
  const queryClient = useQueryClient();
  const [view, setView] = useState<'chat' | 'history'>('chat');
  const [chat, setChat] = useState<Chat>(EMPTY);
  const [typing, setTyping] = useState(false);
  const [loadingChat, setLoadingChat] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** The owner tried to start an 11th chat: the history says why, and turns into "Start a new chat" once they delete one. */
  const [limitHit, setLimitHit] = useState(false);
  /** "Choose a topic" is open on an empty chat and folds once a question is asked, so the answer stays in view. */
  const [pickerOpen, setPickerOpen] = useState(true);
  const chats = useHelpChats(open);
  const savedChats = chats.data ?? [];

  const conv = useRef<Conv>({ id: null });
  const saving = useRef<Promise<void>>(Promise.resolve());
  const restored = useRef(false);
  const timer = useRef(0);

  useEffect(() => () => window.clearTimeout(timer.current), []);


  /** An empty conversation, wherever the owner is in the panel. */
  const reset = () => {
    window.clearTimeout(timer.current);
    conv.current = { id: null };
    setTyping(false);
    setChat(EMPTY);
    setProblem(null);
    setPickerOpen(true);
    follow(true);
  };
  /** With HELP_CHAT_LIMIT chats saved, a new one has to wait until the owner deletes one: show why, and the list to delete from. */
  const blockedByLimit = () => {
    if (savedChats.length < HELP_CHAT_LIMIT) return false;
    setLimitHit(true);
    setView('history');
    return true;
  };
  const startNew = () => {
    // a chat that hasn't been asked anything yet is already a new one
    if (conv.current.id === null && chat.messages.length === 0) return setView('chat');
    if (blockedByLimit()) return;
    reset();
    setLimitHit(false);
    setView('chat');
  };

  const openChat = useCallback(
    async (id: string) => {
      window.clearTimeout(timer.current);
      const c: Conv = { id };
      conv.current = c;
      setTyping(false);
      setProblem(null);
      setView('chat');
      setLoadingChat(true);
      // an earlier chat opens on its last answer, with the topics folded below it
      setPickerOpen(false);
      follow(true);
      try {
        const saved = await queryClient.fetchQuery({ queryKey: [...helpChatsKey, id], queryFn: () => helpService.get(id), staleTime: 0 });
        if (conv.current === c) setChat({ id: saved.id, title: saved.title, messages: saved.messages });
      } catch {
        if (conv.current === c) {
          setChat(EMPTY);
          conv.current = { id: null };
          setProblem("That chat couldn't be opened.");
        }
      } finally {
        if (conv.current === c || conv.current.id === null) setLoadingChat(false);
      }
    },
    [queryClient, follow],
  );

  // the first time the assistant opens, pick up the most recent chat where it left off
  useEffect(() => {
    if (!open || restored.current || !chats.data) return;
    restored.current = true;
    if (chats.data[0] && conv.current.id === null && chat.messages.length === 0) void openChat(chats.data[0].id);
  }, [open, chats.data, chat.messages.length, openChat]);

  const remove = async (id: string) => {
    try {
      await helpService.remove(id);
      // deleting the open chat empties it, but the owner stays in the list
      if (conv.current.id === id) reset();
    } catch {
      setProblem("That chat couldn't be deleted.");
    }
    void queryClient.invalidateQueries({ queryKey: helpChatsKey });
  };

  /** Save to the backend in order; the chat is created with its first question as the title. */
  const persist = (messages: NewHelpMessage[], title: string) => {
    const c = conv.current;
    saving.current = saving.current.then(async () => {
      try {
        if (!c.id) {
          const created = await helpService.create(title);
          c.id = created.id;
          if (conv.current === c) setChat((cur) => ({ ...cur, id: created.id }));
        }
        await helpService.append(c.id, messages);
        if (conv.current === c) setProblem(null);
      } catch (e) {
        if (conv.current !== c) return;
        // the history filled up in the meantime (another tab, say): say so, plainly
        if (e instanceof ApiError && e.code === 'HELP_CHAT_LIMIT') {
          setLimitHit(true);
          setProblem(`This chat wasn't saved: ${LIMIT_TITLE.toLowerCase()}. Delete an old chat in Chat history to keep new ones.`);
        } else setProblem("This chat couldn't be saved.");
      }
      void queryClient.invalidateQueries({ queryKey: helpChatsKey });
    });
  };

  /** The owner says something; the mascot "types", then replies. Both are saved together. */
  const exchange = (owner: NewHelpMessage, reply: NewHelpMessage, title: string) => {
    const c = conv.current;
    // asking always brings the conversation back to its newest message
    follow(false);
    setChat((cur) => ({ ...cur, title: cur.title || title, messages: [...cur.messages, local(owner)] }));
    persist([owner, reply], title);
    const answer = () => {
      if (conv.current !== c) return;
      setTyping(false);
      setChat((cur) => ({ ...cur, messages: [...cur.messages, local(reply)] }));
    };
    // the question's button leaves the screen: keep focus in the panel, not lost on the page
    focusPanel();
    if (reduced) return answer();
    setTyping(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(answer, TYPING_MS);
  };

  const ask = (topic: string) => {
    if (typing || loadingChat) return;
    const data = dataTopic(topic);
    const reply: NewHelpMessage = data?.dates ? { from: 'assistant', kind: 'ask-dates', topic } : { from: 'assistant', kind: 'answer', topic };
    // the first question of a new chat saves it, so it needs room in the history
    if (conv.current.id === null && blockedByLimit()) return;
    setPickerOpen(false);
    exchange({ from: 'owner', kind: 'question', topic }, reply, questionOf(topic));
  };

  const pickDates = (topic: string, r: DayRange) => {
    exchange(
      { from: 'owner', kind: 'dates', startDate: r.startDate, endDate: r.endDate, label: r.label },
      { from: 'assistant', kind: 'answer', topic, startDate: r.startDate, endDate: r.endDate },
      chat.title || questionOf(topic),
    );
  };

  const last = chat.messages[chat.messages.length - 1];
  const awaitingDates = !typing && last?.kind === 'ask-dates' ? last.topic : null;

  return { view, setView, chat, typing, loadingChat, problem, limitHit, setLimitHit, pickerOpen, setPickerOpen, chats, savedChats, awaitingDates, startNew, openChat, remove, ask, pickDates };
}
