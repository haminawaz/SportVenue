'use client';

import { useState } from 'react';
import { CalendarBlank } from '@phosphor-icons/react';

import { addDays, type CalendarDate } from '@/lib/datetime';
import { Button } from '@/ui/Button';
import { RangeCalendar } from '@/ui/RangeCalendar';

import { datePresets, spanLabel, type DayRange } from './helpFunctions';

/**
 * The owner's answer to "Which dates?": quick picks, or two days on a
 * calendar (the first click sets the first day, the second the last; an
 * earlier day starts over), the same way the dashboard's custom range works.
 */
export function HelpDatePicker({ today, future, onPick }: { today: CalendarDate; future: boolean; onPick: (range: DayRange) => void }) {
  const [calendar, setCalendar] = useState(false);
  const [draft, setDraft] = useState<{ start: CalendarDate | null; end: CalendarDate | null }>({ start: null, end: null });
  const pickDay = (d: CalendarDate) => setDraft((cur) => (!cur.start || cur.end || d < cur.start ? { start: d, end: null } : { start: cur.start, end: d }));
  const chip = 't-small rounded-full border border-border-strong bg-surface px-3 py-1.5 text-text transition-colors hover:border-accent hover:bg-accent-soft hover:text-accent';

  return (
    <div role="group" aria-label="Choose dates" className="flex flex-col gap-2">
      <ul className="flex flex-wrap gap-2">
        {datePresets(today, future).map((r) => (
          <li key={r.label}>
            <button type="button" onClick={() => onPick(r)} className={chip} title={r.label}>
              {r.label.split(' · ')[0]}
            </button>
          </li>
        ))}
        <li>
          <button type="button" aria-expanded={calendar} onClick={() => setCalendar((c) => !c)} className={`${chip} inline-flex items-center gap-1.5`}>
            <CalendarBlank size={14} aria-hidden />
            Pick dates
          </button>
        </li>
      </ul>
      {calendar && (
        <div className="flex flex-col gap-2 rounded-card border border-border bg-surface p-3">
          <RangeCalendar start={draft.start} end={draft.end} max={future ? addDays(today, 90) : today} today={today} months={1} onPick={pickDay} />
          <div className="flex items-center justify-between gap-2">
            <span className="t-small text-text-muted" aria-live="polite">
              {draft.start ? spanLabel(draft.start, draft.end ?? draft.start) : 'Pick the first day'}
            </span>
            <Button
              label="Use these dates"
              size="sm"
              variant="accent"
              disabled={!draft.start}
              onPress={() => {
                if (!draft.start) return;
                const end = draft.end ?? draft.start;
                onPick({ startDate: draft.start, endDate: end, label: spanLabel(draft.start, end) });
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
