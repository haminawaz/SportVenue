import { z } from 'zod';

import type { Database } from '../../db/client.ts';
import { opportunityRules } from '../../db/schema/index.ts';

/**
 * What each row in `opportunity_rules` can set. The rows are read for every
 * check, so a change applies from the next morning without a restart.
 */

const whole = (min: number, max: number) => z.number().int().min(min).max(max);
const percent = z.number().min(0).max(100);
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be a time such as 18:00');
const hours = z.strictObject({ from: clock, to: clock }).refine(({ from, to }) => from < to, { path: ['to'], message: 'must be later than "from"' });

// Strict: a misspelled name is an error, so it cannot leave the old value in use unnoticed.
const SETTINGS = {
  /** A court that is mostly empty in a part of the weekdays. */
  quietCourt: z.strictObject({
    weeks: whole(1, 26),
    belowPercent: percent,
    /** Each name is part of the text the owner reads: "quiet on weekday afternoons". */
    periods: z.record(z.string().regex(/^[a-z ]+$/, 'must be a word such as morning'), hours),
    discountPercent: percent,
    /** How much of the empty time a discount is assumed to fill. Only used for the estimate. */
    expectedGainPercent: percent,
  }),
  /** The same evening fully booked, week after week. */
  fullEvenings: z.strictObject({ hours, weekdaysInARow: whole(1, 26), weekendsInARow: whole(1, 26), priceIncreasePercent: percent }),
  /** The largest balances of games already played. */
  unpaidBalance: z.strictObject({}),
  /** A customer with a booking coming up who cancelled late before. */
  lateCancellation: z
    .strictObject({ lastBookings: whole(1, 50), cancelledLate: whole(1, 50), daysAhead: whole(1, 60) })
    .refine((r) => r.cancelledLate <= r.lastBookings, { path: ['cancelledLate'], message: 'must not be more than "lastBookings"' }),
  /** Somebody who came often and then stopped. */
  lapsedRegular: z
    .strictObject({ absentDays: whole(1, 365), goneAfterDays: whole(1, 730), bookings: whole(1, 100), withinWeeks: whole(1, 52) })
    .refine((r) => r.absentDays < r.goneAfterDays, { path: ['goneAfterDays'], message: 'must be more than "absentDays"' }),
};

export type RuleKind = keyof typeof SETTINGS;
export type Settings = { [Kind in RuleKind]: z.output<(typeof SETTINGS)[Kind]> };
export type Rule<Kind extends RuleKind> = { mostAtOnce: number; raiseAgainAfterDays: number; settings: Settings[Kind] };
/** Only the kinds that are switched on and make sense. */
export type Rules = { [Kind in RuleKind]?: Rule<Kind> };

/** A row with a mistake is left out and named in `problems`, so it cannot stop the other kinds. */
export async function readRules(db: Database): Promise<{ rules: Rules; problems: string[] }> {
  const rules: Record<string, unknown> = {};
  const problems: string[] = [];
  for (const { kind, enabled, mostAtOnce, raiseAgainAfterDays, settings } of await db.select().from(opportunityRules)) {
    if (!enabled) continue;
    if (!Object.hasOwn(SETTINGS, kind)) {
      problems.push(`${kind}: the server has no such kind`);
      continue;
    }
    const result = SETTINGS[kind as RuleKind].safeParse(settings);
    if (result.success) rules[kind] = { mostAtOnce, raiseAgainAfterDays, settings: result.data };
    else problems.push(...result.error.issues.map((i) => `${[kind, ...i.path].join('.')}: ${i.message}`));
  }
  return { rules: rules, problems };
}
