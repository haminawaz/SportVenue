'use client';

import { Plus, Trash } from '@phosphor-icons/react';
import { useState } from 'react';

import { fieldErrorsOf, useChange, useRules } from '@/api/queries';
import type { Hours, Rule } from '@/api/types';
import { RULES } from '@/lib/labels';
import { Badge } from '@/ui/Badge';
import { Button } from '@/ui/Button';
import { FormError } from '@/ui/Dialog';
import { Checkbox, TextField } from '@/ui/Field';
import { Card, Loaded, Page } from '@/ui/Page';
import { useToast } from '@/ui/Toast';

type NumberField = { name: string; label: string; max: number; min?: number; suffix: string; hint?: string };

const percent = { min: 0, max: 100, suffix: '%' };

/** The settings of each kind that are numbers. The limits are those of the server, which checks them again. */
const NUMBERS: Record<string, NumberField[]> = {
  quietCourt: [
    { name: 'weeks', label: 'Look back', max: 26, suffix: 'weeks' },
    { name: 'belowPercent', label: 'Quiet means booked less than', ...percent },
    { name: 'discountPercent', label: 'Suggested discount', ...percent },
    { name: 'expectedGainPercent', label: 'Empty time a discount fills', ...percent, hint: 'Only for the estimated extra revenue.' },
  ],
  fullEvenings: [
    { name: 'weekdaysInARow', label: 'Full weekday evenings in a row', max: 26, suffix: 'weeks' },
    { name: 'weekendsInARow', label: 'Full weekend evenings in a row', max: 26, suffix: 'weeks' },
    { name: 'priceIncreasePercent', label: 'Suggested price increase', ...percent },
  ],
  unpaidBalance: [],
  lateCancellation: [
    { name: 'lastBookings', label: 'Look at the last', max: 50, suffix: 'bookings' },
    { name: 'cancelledLate', label: 'Of those, cancelled late at least', max: 50, suffix: 'bookings' },
    { name: 'daysAhead', label: 'Next booking is within', max: 60, suffix: 'days' },
  ],
  lapsedRegular: [
    { name: 'bookings', label: 'A regular made at least', max: 100, suffix: 'bookings' },
    { name: 'withinWeeks', label: 'Within', max: 52, suffix: 'weeks' },
    { name: 'absentDays', label: 'Has not played for', max: 365, suffix: 'days' },
    { name: 'goneAfterDays', label: 'Stop suggesting after', max: 730, suffix: 'days' },
  ],
};

export function Rules() {
  return (
    <Page
      title="Opportunity Settings"
      about="When SportVenue suggests something to owners, and what. The same settings count for every facility. A change is used from the next daily check, which runs in the morning of each facility."
    >
      <Loaded read={useRules()}>{(rules) => rules.filter((rule) => RULES[rule.kind]).map((rule) => <RuleForm key={rule.kind} rule={rule} />)}</Loaded>
    </Page>
  );
}

function RuleForm({ rule }: { rule: Rule }) {
  const { kind, settings } = rule;
  const { title, about } = RULES[kind]!;
  const numbers = NUMBERS[kind]!;
  const [periods, setPeriods] = useState(() => Object.entries((settings.periods ?? {}) as Record<string, Hours>).map(([name, hours], id) => ({ id, name, ...hours })));
  /** The name each part was last sent with, by id. The server names its answer after it. */
  const [sent, setSent] = useState<Record<number, string>>({});
  const toast = useToast();
  const save = useChange();
  const { settings: general, ...problems } = fieldErrorsOf(save.error);
  const error = (name: string) => problems[name] && `This ${problems[name]}.`;

  const submit = (form: FormData) => {
    const number = (name: string) => Number(form.get(name));
    const text = (name: string) => String(form.get(name)).trim();
    const names = Object.fromEntries(periods.map(({ id }) => [id, text(`name.${id}`).toLowerCase()]));
    if (new Set(Object.values(names)).size < periods.length) return toast('Two parts of the day have the same name. Give each its own.', 'error');
    setSent(names);
    save.mutate({
      path: `/opportunity-rules/${kind}`,
      method: 'PUT',
      done: `${title}: saved. Used from the next daily check.`,
      body: {
        enabled: form.has('enabled'),
        mostAtOnce: number('mostAtOnce'),
        raiseAgainAfterDays: number('raiseAgainAfterDays'),
        settings: {
          ...Object.fromEntries(numbers.map(({ name }) => [name, number(name)])),
          ...(settings.hours ? { hours: { from: text('hours.from'), to: text('hours.to') } } : {}),
          ...(settings.periods ? { periods: Object.fromEntries(periods.map(({ id }) => [names[id], { from: text(`from.${id}`), to: text(`to.${id}`) }])) } : {}),
        },
      },
    });
  };

  return (
    <Card
      title={title}
      about={about}
      actions={
        <span className="flex flex-wrap gap-1.5">
          {!rule.approved && <Badge label="Sample values, not approved" tone="warning" />}
          <Badge label={rule.enabled ? 'On' : 'Off'} tone={rule.enabled ? 'positive' : 'neutral'} />
        </span>
      }
    >
      <form
        aria-label={title}
        onSubmit={(event) => {
          event.preventDefault();
          submit(new FormData(event.currentTarget));
        }}
      >
        <Checkbox name="enabled" label="Suggest this to owners" defaultChecked={rule.enabled} />
        <div className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(min(100%,230px),1fr))] items-start gap-4">
          {numbers.map(({ name, label, min = 1, max, suffix, hint }) => (
            <TextField key={name} name={name} label={label} type="number" min={min} max={max} step={suffix === '%' ? 'any' : 1} suffix={suffix} hint={hint} defaultValue={Number(settings[name])} error={error(name)} />
          ))}
          {settings.hours ? (
            <>
              <TextField name="hours.from" label="The evening starts at" type="time" defaultValue={(settings.hours as Hours).from} error={error('hours.from')} />
              <TextField name="hours.to" label="The evening ends at" type="time" defaultValue={(settings.hours as Hours).to} error={error('hours.to')} />
            </>
          ) : null}
          <TextField name="mostAtOnce" label="Most at once for a facility" type="number" min={1} max={50} step={1} defaultValue={rule.mostAtOnce} error={error('mostAtOnce')} />
          <TextField name="raiseAgainAfterDays" label="Suggest the same again after" type="number" min={0} max={365} step={1} suffix="days" defaultValue={rule.raiseAgainAfterDays} error={error('raiseAgainAfterDays')} />
        </div>
        {settings.periods ? (
          <fieldset className="mt-5">
            <legend className="t-label">Parts of a weekday to look at</legend>
            <p className="t-small mt-0.5 text-text-subtle">The name is in the text owners read, for example &ldquo;quiet on weekday afternoons&rdquo;. Use one word in the singular.</p>
            <ul className="mt-3 flex flex-col gap-3">
              {periods.map(({ id, name, from, to }) => (
                  <li key={id} className="grid grid-cols-2 items-end gap-3 sm:grid-cols-[minmax(0,220px)_130px_130px_auto] sm:justify-start">
                    <div className="max-sm:col-span-2">
                      <TextField name={`name.${id}`} label="Name" defaultValue={name} maxLength={30} pattern="[A-Za-z ]+" title="Letters only" error={error(`periods.${sent[id]}`)} />
                    </div>
                    <TextField name={`from.${id}`} label="From" type="time" defaultValue={from} error={error(`periods.${sent[id]}.from`)} />
                    <TextField name={`to.${id}`} label="To" type="time" defaultValue={to} error={error(`periods.${sent[id]}.to`)} />
                    <Button variant="ghost" icon={Trash} aria-label={`Remove ${name || 'this part'}`} disabled={periods.length === 1} onClick={() => setPeriods(periods.filter((p) => p.id !== id))} className="max-sm:col-span-2 max-sm:justify-self-start">
                      Remove
                    </Button>
                  </li>
              ))}
            </ul>
            <Button variant="secondary" icon={Plus} className="mt-3" onClick={() => setPeriods([...periods, { id: Math.max(-1, ...periods.map((p) => p.id)) + 1, name: '', from: '', to: '' }])}>
              Add a part
            </Button>
          </fieldset>
        ) : null}
        {general && <FormError error={save.error} />}
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <Button type="submit" busy={save.isPending}>
            {rule.approved ? 'Save' : 'Save and approve'} <span className="sr-only">{title}</span>
          </Button>
          {!rule.approved && <p className="t-small text-text-muted">These came with the demo and are used until you change them. Saving says that they are yours.</p>}
        </div>
      </form>
    </Card>
  );
}
