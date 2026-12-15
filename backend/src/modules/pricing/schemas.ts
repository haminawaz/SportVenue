import { z } from 'zod';

import { amount, clock, day, filterId, line, weekday } from '../../http/fields.ts';
import { minutesOf } from '../../lib/localTime.ts';

const sortedDays = (days: number[]) => [...new Set(days)].sort();

const RATE_TIMES = 'Choose a start and end time.';

export const ruleInput = z
  .object({
    name: line('Name this rate, for example "Evening peak".', 1, 40),
    courtId: z.uuid('Choose a court.').nullish().transform((v) => v ?? null),
    weekdays: z.array(weekday, 'Choose at least one day.').min(1, 'Choose at least one day.').transform(sortedDays),
    startTime: clock(RATE_TIMES),
    endTime: clock(RATE_TIMES),
    hourlyRate: amount('Enter an hourly rate above zero.'),
    active: z.boolean(),
  })
  .refine((r) => minutesOf(r.endTime) > minutesOf(r.startTime), { path: ['endTime'], message: 'The end time must be after the start time.' });

const BOTH_TIMES = 'Set both a start and end time, or neither.';
const MAX_USES = 'Use 1 or more, or leave it empty for unlimited.';

const orNull = <S extends z.ZodType>(schema: S) => schema.nullish().transform((v) => v ?? null);

export const discountInput = z
  .object({
    name: line('Name this discount.', 1, 40),
    code: orNull(z.string().regex(/^([A-Z0-9]{3,16})?$/, 'Use 3 to 16 capital letters or numbers.')).transform((v) => v || null),
    kind: z.enum(['PERCENT', 'AMOUNT'], 'Choose a discount type.'),
    value: amount('Enter a value above zero.'),
    courtIds: z.array(z.uuid('Choose a court.')).max(200).transform((ids) => [...new Set(ids)]),
    validFrom: day('Choose a start date.'),
    validTo: orNull(day('Choose an end date.')),
    weekdays: z.array(weekday).transform(sortedDays),
    startTime: orNull(clock(BOTH_TIMES)),
    endTime: orNull(clock(BOTH_TIMES)),
    maxUses: orNull(z.number(MAX_USES).int(MAX_USES).min(1, MAX_USES).max(1_000_000, MAX_USES)),
    active: z.boolean(),
  })
  .superRefine((d, ctx) => {
    const problem = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (d.kind === 'PERCENT' && d.value > 100) problem('value', 'A percentage discount cannot be over 100%.');
    if (d.validTo && d.validTo < d.validFrom) problem('validTo', 'The end date must be on or after the start date.');
    if (!d.startTime !== !d.endTime) problem('endTime', BOTH_TIMES);
    else if (d.startTime && d.endTime && minutesOf(d.endTime) <= minutesOf(d.startTime)) problem('endTime', 'The end time must be after the start time.');
  });

export const rulesQuery = z.object({ courtId: filterId });

export type RuleInput = z.output<typeof ruleInput>;
export type DiscountInput = z.output<typeof discountInput>;
