'use client';

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { ArrowRight, CalendarBlank, CaretRight, ChatsCircle, ClockCounterClockwise, NotePencil, Trash, X } from '@phosphor-icons/react';

import { ApiError } from '@/api/client';
import { HELP_CHAT_LIMIT, type HelpMessage, type NewHelpMessage } from '@/domain/types';
import { formatDayAndTime, todayIn } from '@/lib/datetime';
import { notePush } from '@/navigation/useAppRouter';
import { useSession } from '@/session/SessionProvider';
import { useTheme } from '@/theme/ThemeProvider';
import { useBottomBarHeight } from '@/ui/bottomBar';
import { Button } from '@/ui/Button';
import { cn } from '@/ui/cn';
import { Notice } from '@/ui/States';
import { useReducedMotion } from '@/ui/useReducedMotion';

import { helpChatsKey, helpService, useHelpChats } from './helpApi';
import { HelpDatePicker } from './HelpDatePicker';
import { allowsFuture, dataTopic, HELP_MODULES, type DayRange } from './helpFunctions';
import { HelpMascot } from './HelpMascot';
import { HelpResult } from './HelpResult';
import { HELP_TOPICS, type HelpTopic } from './helpTopics';

/** How long the mascot "types" before it replies. */
const TYPING_MS = 650;
/** Launcher size and its gap from the screen edge and from anything stuck to the bottom. */
const LAUNCHER = 60;
const GAP = 20;

/** What the owner is told when the history is full. */
const LIMIT_TITLE = `You've reached the ${HELP_CHAT_LIMIT}-chat limit`;
const LIMIT_MESSAGE = 'Delete a chat you no longer need to start a new one.';

const howTo = new Map(HELP_TOPICS.map((t) => [t.id, t]));
const questionOf = (topic: string) => dataTopic(topic)?.question ?? howTo.get(topic)?.question ?? topic;

type Chat = { id: string | null; title: string; messages: HelpMessage[] };
/** One conversation's identity, so a reply or a save that finishes late never lands in a chat opened since. */
type Conv = { id: string | null };

const EMPTY: Chat = { id: null, title: '', messages: [] };
let seq = 0;
const local = (m: NewHelpMessage): HelpMessage => ({ ...m, id: `local-${++seq}`, at: new Date().toISOString() }) as HelpMessage;

/**
 * The help assistant in the signed-in app: the ball mascot in the bottom-right
 * corner, opening a conversation of prebuilt questions. Data questions run the
 * same API calls as the screens (asking for dates first where they need them);
 * how-to questions answer in steps that name the real buttons. The owner keeps
 * up to 10 chats (saved by the backend) and can reopen or delete them. It
 * floats above a form's save bar instead of covering it. Esc or the close
 * button closes it and puts focus back on the launcher; reduced motion drops
 * the animations and the typing pause.
 */
export function HelpAssistant() {
  const { session } = useSession();
  const { scheme } = useTheme();
  const reduced = useReducedMotion();
  const lift = useBottomBarHeight();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'chat' | 'history'>('chat');
  const [chat, setChat] = useState<Chat>(EMPTY);
  const [typing, setTyping] = useState(false);
  const [loadingChat, setLoadingChat] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** The owner tried to start an 11th chat: the history says why, and turns into "Start a new chat" once they delete one. */
  const [limitHit, setLimitHit] = useState(false);
  /** The area picked under "Questions About:", whose questions are listed. */
  const [module, setModule] = useState<string | null>(null);
  /** "Choose a topic" is open on an empty chat and folds once a question is asked, so the answer stays in view. */
  const [pickerOpen, setPickerOpen] = useState(true);
  const [waveKey, setWaveKey] = useState(0);
  const chats = useHelpChats(open);
  const savedChats = chats.data ?? [];

  const launcher = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  /** Follow new messages to the bottom; off while the owner has scrolled up to read, back on at the bottom or when they ask. */
  const stick = useRef(true);
  /** The next move to the bottom is a jump, not a glide (a chat just opened). */
  const jump = useRef(true);
  /** When the owner last scrolled by hand (wheel, touch, keys, scrollbar). */
  const handScrollAt = useRef(0);
  const conv = useRef<Conv>({ id: null });
  const saving = useRef<Promise<void>>(Promise.resolve());
  const restored = useRef(false);
  const timer = useRef(0);
  const titleId = useId();
  const panelId = useId();

  const bottom = GAP + lift;
  const today = todayIn(session.facility.timezone);
  const last = chat.messages[chat.messages.length - 1];
  const awaitingDates = !typing && last?.kind === 'ask-dates' ? last.topic : null;

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const close = () => {
    setOpen(false);
    launcher.current?.focus();
  };
  const show = () => {
    stick.current = true;
    jump.current = true;
    setLimitHit(false);
    setOpen(true);
  };

  /** An empty conversation, wherever the owner is in the panel. */
  const reset = () => {
    window.clearTimeout(timer.current);
    conv.current = { id: null };
    setTyping(false);
    setChat(EMPTY);
    setProblem(null);
    setPickerOpen(true);
    stick.current = true;
    jump.current = true;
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
      stick.current = true;
      jump.current = true;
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
    [queryClient],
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
    stick.current = true;
    setChat((cur) => ({ ...cur, title: cur.title || title, messages: [...cur.messages, local(owner)] }));
    persist([owner, reply], title);
    const answer = () => {
      if (conv.current !== c) return;
      setTyping(false);
      setChat((cur) => ({ ...cur, messages: [...cur.messages, local(reply)] }));
    };
    // the question's button leaves the screen: keep focus in the panel, not lost on the page
    panel.current?.focus({ preventScroll: true });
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

  /**
   * Keep the newest message in view: whenever the conversation grows (a
   * question, the typing dots, an answer, its figures arriving) it scrolls to
   * the bottom, unless the owner has scrolled up to read; then it stays put
   * until they scroll back down or ask something.
   */
  const follow = useCallback(() => {
    const el = log.current;
    if (!el || !stick.current) return;
    const instant = jump.current || reduced;
    jump.current = false;
    el.scrollTo?.({ top: el.scrollHeight, behavior: instant ? 'auto' : 'smooth' });
  }, [reduced]);
  useEffect(() => {
    const body = content.current;
    if (!open || view !== 'chat' || !body) return;
    follow();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => follow());
    ro.observe(body);
    return () => ro.disconnect();
  }, [open, view, follow]);
  useEffect(() => {
    follow();
  }, [chat.messages.length, typing, loadingChat, module, pickerOpen, follow]);

  const handScroll = () => {
    handScrollAt.current = Date.now();
  };
  const onLogScroll = () => {
    const el = log.current;
    if (!el) return;
    const fromBottom = el.scrollHeight - el.clientHeight - el.scrollTop;
    // back at the bottom: follow again; scrolled up by hand: stop following (a glide we started never counts)
    if (fromBottom < 48) stick.current = true;
    else if (Date.now() - handScrollAt.current < 1000) stick.current = false;
  };

  // focus the panel when it opens, so screen readers announce it and Tab reaches the questions
  useEffect(() => {
    if (open) panel.current?.focus();
  }, [open]);

  // Esc closes from anywhere while the panel is open
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      setOpen(false);
      launcher.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const goTo = () => setOpen(false);
  const iconButton = 'inline-flex h-9 w-9 items-center justify-center rounded-control text-on-ink-muted hover:bg-white/10 hover:text-on-ink aria-pressed:bg-white/10 aria-pressed:text-on-ink';
  const list = savedChats;
  const full = list.length >= HELP_CHAT_LIMIT;

  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence>
        {open && (
          <motion.div
            ref={panel}
            id={panelId}
            role="dialog"
            aria-labelledby={titleId}
            tabIndex={-1}
            initial={{ opacity: 0, y: 12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            style={{ bottom: `calc(env(safe-area-inset-bottom) + ${bottom + LAUNCHER + 12}px)`, transformOrigin: 'bottom right' }}
            // one fixed height for the chat and the history alike, however much either holds
            className="fixed right-3 left-3 z-40 flex h-[min(600px,calc(100dvh-140px))] flex-col overflow-hidden rounded-hero border border-border bg-surface shadow-raised outline-none sm:right-5 sm:left-auto sm:w-100"
          >
            <header className="flex items-center gap-2 border-b border-border bg-ink py-3 pr-2 pl-4 text-on-ink">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white/5">
                <HelpMascot size={40} still />
              </span>
              <div className="flex min-w-0 flex-1 flex-col">
                <h2 id={titleId} className="t-text-strong">
                  SportVenue help
                </h2>
                <p className="t-small truncate text-on-ink-muted">{view === 'history' ? `Your last ${HELP_CHAT_LIMIT} chats` : 'Numbers and how-tos'}</p>
              </div>
              <button type="button" aria-label="Chat history" aria-pressed={view === 'history'} onClick={() => setView((v) => (v === 'history' ? 'chat' : 'history'))} className={iconButton}>
                <ClockCounterClockwise size={18} aria-hidden />
              </button>
              <button type="button" aria-label="New chat" onClick={startNew} className={iconButton}>
                <NotePencil size={18} aria-hidden />
              </button>
              <button type="button" onClick={close} aria-label="Close help" className={iconButton}>
                <X size={18} weight="bold" aria-hidden />
              </button>
            </header>

            {view === 'history' ? (
              <div className="flex min-h-0 flex-1 flex-col">
                {limitHit && (
                  <div className="border-b border-border p-3">
                    {full ? (
                      <Notice tone="warning" title={LIMIT_TITLE} message={LIMIT_MESSAGE} />
                    ) : (
                      <Notice
                        title="There's room for a new chat"
                        message="Your new question will start a fresh chat."
                        action={<Button label="Start a new chat" size="sm" variant="accent" onPress={startNew} />}
                      />
                    )}
                  </div>
                )}
                <div className="min-h-0 flex-1 overflow-y-auto p-3">
                  {chats.isPending ? (
                    <p className="t-body-sm px-1 py-2 text-text-muted">Loading your chats…</p>
                  ) : list.length === 0 ? (
                    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
                      <span aria-hidden className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-muted text-text-subtle">
                        <ChatsCircle size={24} />
                      </span>
                      <div className="flex flex-col gap-1">
                        <p className="t-text-strong text-text">No chats yet</p>
                        <p className="t-body-sm text-text-muted">Ask a question and the chat is kept here, up to {HELP_CHAT_LIMIT} chats.</p>
                      </div>
                      <Button label="Start a chat" size="sm" variant="secondary" onPress={() => setView('chat')} />
                    </div>
                  ) : (
                    <ul className="flex flex-col gap-1">
                      {list.map((c) => (
                        <li key={c.id} className="group flex items-center gap-1 rounded-card hover:bg-surface-muted">
                          <button
                            type="button"
                            onClick={() => void openChat(c.id)}
                            aria-current={c.id === chat.id ? 'true' : undefined}
                            className="flex min-w-0 flex-1 flex-col rounded-card px-3 py-2 text-left aria-[current]:bg-accent-soft"
                          >
                            <span className="t-body-sm truncate font-medium text-text">{c.title}</span>
                            <span className="t-small text-text-muted">
                              {formatDayAndTime(c.updatedAt, session.facility.timezone, today)} · {c.messageCount} {c.messageCount === 1 ? 'message' : 'messages'}
                            </span>
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete chat: ${c.title}`}
                            onClick={() => void remove(c.id)}
                            className="mr-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-control text-text-subtle hover:bg-danger-soft hover:text-danger"
                          >
                            <Trash size={16} aria-hidden />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {problem && <p className="t-small px-1 pt-2 text-danger">{problem}</p>}
                </div>
                <p className="t-small border-t border-border px-4 py-2.5 text-text-subtle">
                  {list.length} of {HELP_CHAT_LIMIT} chats saved{full ? '. Delete one to start a new chat.' : ''}
                </p>
              </div>
            ) : (
              <div
                ref={log}
                role="log"
                aria-live="polite"
                aria-busy={loadingChat}
                onScroll={onLogScroll}
                onWheel={handScroll}
                onTouchMove={handScroll}
                onKeyDown={(e) => ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key) && handScroll()}
                onPointerDown={(e) => e.target === e.currentTarget && handScroll()}
                className="relative min-h-0 flex-1 overflow-y-auto px-4 py-4"
              >
                <div ref={content} className="flex flex-col gap-3">
                  <Bubble from="bot">
                    <p>Hi {session.user.firstName}! Ask me for your numbers, or how to do something.</p>
                  </Bubble>

                  {loadingChat && <p className="t-small text-text-muted">Opening your chat…</p>}

                  {chat.messages.map((m) => (
                    <div key={m.id} className="flex flex-col">
                      <Message m={m} onSettled={follow} onGo={goTo} />
                    </div>
                  ))}

                  {typing && <Typing />}

                  {awaitingDates && <HelpDatePicker today={today} future={allowsFuture(awaitingDates)} onPick={(r) => pickDates(awaitingDates, r)} />}

                  {!typing && !awaitingDates && !loadingChat && (
                    <TopicPicker open={pickerOpen} onToggle={() => setPickerOpen((o) => !o)} module={module} onModule={setModule} onAsk={ask} />
                  )}
                  {problem && <p className="t-small text-danger">{problem}</p>}
                </div>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      <button
        ref={launcher}
        type="button"
        aria-label={open ? 'Close help' : 'Help'}
        title={open ? undefined : 'Help'}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => (open ? close() : show())}
        onPointerEnter={() => setWaveKey((k) => k + 1)}
        onFocus={() => setWaveKey((k) => k + 1)}
        style={{ bottom: `calc(env(safe-area-inset-bottom) + ${bottom}px)`, width: LAUNCHER, height: LAUNCHER }}
        // soft brand green in light appearance, ink in dark, like the login screen's panel
        className="group fixed right-4 z-40 inline-flex items-center justify-center rounded-full bg-accent-soft shadow-raised ring-1 ring-accent/20 transition-[transform,bottom] duration-200 hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:right-5 dark:bg-ink dark:ring-white/10"
      >
        <span className="overflow-hidden rounded-full">
          <HelpMascot size={LAUNCHER} waveKey={waveKey} tone={scheme === 'dark' ? 'ink' : 'light'} />
        </span>
        {open && (
          <span aria-hidden className="absolute -top-1 -left-1 flex h-6 w-6 items-center justify-center rounded-full border border-border bg-surface text-text shadow-card">
            <X size={12} weight="bold" />
          </span>
        )}
      </button>
    </MotionConfig>
  );
}

const CHIP = 't-small rounded-full border border-border-strong bg-surface px-3 py-1.5 text-left text-text transition-colors hover:border-accent hover:bg-accent-soft hover:text-accent';

/** A heading that folds its section away: the arrow points right when closed, down when open. */
function Fold({ label, count, open, onToggle, strong, children }: { label: string; count?: number; open: boolean; onToggle: () => void; strong?: boolean; children: ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={onToggle}
        className={cn(
          'inline-flex w-fit items-center gap-1.5 rounded-badge hover:text-text',
          strong ? 't-label font-semibold text-text' : 't-mini font-semibold tracking-wide text-text-subtle uppercase',
        )}
      >
        {label}
        {count !== undefined && <span className="font-normal tracking-normal text-text-subtle normal-case">({count})</span>}
        <CaretRight size={strong ? 13 : 11} weight="bold" aria-hidden className={cn('transition-transform duration-150', open && 'rotate-90')} />
      </button>
      {open && <div id={id}>{children}</div>}
    </div>
  );
}

/**
 * "Choose a topic": the areas of the app. Picking one shows its questions in
 * two folds, records to look up (open) and how to do things (folded); picking
 * a question asks it straight away. The whole picker folds into one line once
 * a question is asked, so the answer stays in view.
 */
function TopicPicker({
  open,
  onToggle,
  module,
  onModule,
  onAsk,
}: {
  open: boolean;
  onToggle: () => void;
  module: string | null;
  onModule: (id: string | null) => void;
  onAsk: (topic: string) => void;
}) {
  const picked = HELP_MODULES.find((m) => m.id === module);
  const records = picked?.questions.filter((q) => dataTopic(q)) ?? [];
  const howtos = picked?.questions.filter((q) => howTo.has(q)) ?? [];
  // a newly picked area opens its records and folds its how-tos
  const [folds, setFolds] = useState({ for: module, records: true, howto: false });
  const shown = folds.for === module ? folds : { for: module, records: true, howto: false };
  const toggle = (key: 'records' | 'howto') => setFolds({ ...shown, [key]: !shown[key] });
  const list = (ids: string[]) => (
    <ul className="flex flex-wrap gap-2">
      {ids.map((id) => (
        <li key={id}>
          <button type="button" onClick={() => onAsk(id)} className={CHIP}>
            {questionOf(id)}
          </button>
        </li>
      ))}
    </ul>
  );
  return (
    <div className="pt-1">
      <Fold label="Choose a topic" open={open} onToggle={onToggle} strong>
        <div className="flex flex-col gap-3">
          <ul role="group" aria-label="Topics" className="flex flex-wrap gap-2">
            {HELP_MODULES.map((m) => {
              const on = m.id === module;
              return (
                <li key={m.id}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => onModule(on ? null : m.id)}
                    className={cn(
                      't-small rounded-full border px-3 py-1.5 font-medium transition-colors',
                      on ? 'border-ink bg-ink text-on-ink' : 'border-border-strong bg-surface text-text hover:border-accent hover:text-accent',
                    )}
                  >
                    {m.label}
                  </button>
                </li>
              );
            })}
          </ul>
          {picked && (
            <div className="flex flex-col gap-3 border-t border-border pt-3">
              {records.length > 0 && (
                <Fold label="Look up records" count={records.length} open={shown.records} onToggle={() => toggle('records')}>
                  {list(records)}
                </Fold>
              )}
              {howtos.length > 0 && (
                <Fold label="How to" count={howtos.length} open={shown.howto} onToggle={() => toggle('howto')}>
                  {list(howtos)}
                </Fold>
              )}
            </div>
          )}
        </div>
      </Fold>
    </div>
  );
}

/** One stored message, drawn from its structure: the figures come from live data each time. */
function Message({ m, onSettled, onGo }: { m: HelpMessage; onSettled: () => void; onGo: () => void }) {
  if (m.from === 'owner' && m.kind === 'question') return <Bubble from="you">{questionOf(m.topic)}</Bubble>;
  if (m.from === 'owner' && m.kind === 'dates') {
    return (
      <Bubble from="you">
        <span className="inline-flex items-center gap-1.5">
          <CalendarBlank size={14} aria-hidden />
          {m.label}
        </span>
      </Bubble>
    );
  }
  if (m.from === 'assistant' && m.kind === 'ask-dates') return <Bubble from="bot">Which dates should I look at?</Bubble>;
  if (m.from === 'assistant' && m.kind === 'answer') {
    const steps = howTo.get(m.topic);
    if (steps) return <HowToAnswer topic={steps} onGo={onGo} />;
    return (
      <Bubble from="bot" wide>
        <HelpResult topic={m.topic} startDate={m.startDate} endDate={m.endDate} onSettled={onSettled} onGo={onGo} />
      </Bubble>
    );
  }
  return null;
}

function Bubble({ from, wide, children }: { from: 'bot' | 'you'; wide?: boolean; children: ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className={cn(
        't-body-sm rounded-card px-3.5 py-2.5',
        wide ? 'w-full' : 'max-w-[88%]',
        from === 'bot' ? 'self-start rounded-bl-badge bg-surface-muted text-text' : 'self-end rounded-br-badge bg-ink text-on-ink',
      )}
    >
      {from === 'you' && <span className="sr-only">You: </span>}
      {children}
    </motion.div>
  );
}

function Typing() {
  return (
    <div aria-hidden className="flex w-fit items-center gap-1 self-start rounded-card rounded-bl-badge bg-surface-muted px-3.5 py-3">
      {[0, 1, 2].map((i) => (
        <span key={i} className="h-1.5 w-1.5 animate-pulse rounded-full bg-text-subtle" style={{ animationDelay: `${i * 160}ms` }} />
      ))}
    </div>
  );
}

function HowToAnswer({ topic, onGo }: { topic: HelpTopic; onGo: () => void }) {
  return (
    <Bubble from="bot">
      <div className="flex flex-col gap-2">
        {topic.intro && <p>{topic.intro}</p>}
        <ol className="flex list-decimal flex-col gap-1.5 pl-4 marker:text-text-subtle">
          {topic.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
        <Button
          label={topic.link.label}
          variant="secondary"
          size="sm"
          trailingIcon={ArrowRight}
          href={topic.link.href}
          onPress={() => {
            notePush();
            onGo();
          }}
          className="mt-1 self-start"
        />
      </div>
    </Bubble>
  );
}
