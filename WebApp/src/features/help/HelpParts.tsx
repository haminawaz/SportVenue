'use client';

import { useId, useState, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { ArrowRight, CalendarBlank, CaretRight } from '@phosphor-icons/react';

import type { HelpMessage } from '@/domain/types';
import { notePush } from '@/navigation/useAppRouter';
import { Button } from '@/ui/Button';
import { cn } from '@/ui/cn';

import { dataTopic, HELP_MODULES } from './helpFunctions';
import { HelpResult } from './HelpResult';
import { HELP_TOPICS, type HelpTopic } from './helpTopics';

/** The pieces the help assistant's conversation is drawn with. */

const howTo = new Map(HELP_TOPICS.map((t) => [t.id, t]));
export const questionOf = (topic: string) => dataTopic(topic)?.question ?? howTo.get(topic)?.question ?? topic;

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
export function TopicPicker({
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
export function Message({ m, onSettled, onGo }: { m: HelpMessage; onSettled: () => void; onGo: () => void }) {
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

export function Bubble({ from, wide, children }: { from: 'bot' | 'you'; wide?: boolean; children: ReactNode }) {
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

export function Typing() {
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
