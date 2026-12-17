'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { ChatsCircle, ClockCounterClockwise, NotePencil, Trash, X } from '@phosphor-icons/react';

import { HELP_CHAT_LIMIT } from '@/domain/types';
import { formatDayAndTime, todayIn } from '@/lib/datetime';
import { useSession } from '@/session/SessionProvider';
import { useTheme } from '@/theme/ThemeProvider';
import { useBottomBarHeight } from '@/ui/bottomBar';
import { Button } from '@/ui/Button';
import { Notice } from '@/ui/States';
import { useReducedMotion } from '@/ui/useReducedMotion';

import { HelpDatePicker } from './HelpDatePicker';
import { allowsFuture } from './helpFunctions';
import { HelpMascot } from './HelpMascot';
import { Bubble, Message, TopicPicker, Typing } from './HelpParts';
import { LIMIT_TITLE, useHelpConversation } from './useHelpConversation';

/** Launcher size and its gap from the screen edge and from anything stuck to the bottom. */
const LAUNCHER = 60;
const GAP = 20;
const LIMIT_MESSAGE = 'Delete a chat you no longer need to start a new one.';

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
  const [open, setOpen] = useState(false);
  /** The area picked under "Questions About:", whose questions are listed. */
  const [module, setModule] = useState<string | null>(null);
  const [waveKey, setWaveKey] = useState(0);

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
  const titleId = useId();
  const panelId = useId();

  const followAgain = useCallback((jumpNext: boolean) => {
    stick.current = true;
    if (jumpNext) jump.current = true;
  }, []);
  const { view, setView, chat, typing, loadingChat, problem, limitHit, setLimitHit, pickerOpen, setPickerOpen, chats, savedChats, awaitingDates, startNew, openChat, remove, ask, pickDates } =
    useHelpConversation({
      open,
      reduced,
      follow: followAgain,
      focusPanel: () => panel.current?.focus({ preventScroll: true }),
    });

  const bottom = GAP + lift;
  const today = todayIn(session.facility.timezone);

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
