import { z } from 'zod';

import { courtStatus } from '../../db/schema/index.ts';
import { amount, day, line, optionalText } from '../../http/fields.ts';

const orNull = (max: number) => optionalText(max).transform((v) => v ?? null);

export const courtInput = z.object({
  name: line('Enter a court name.', 1, 40),
  sport: line('Choose a sport.', 1, 40),
  surface: orNull(60),
  indoor: z.boolean('Choose indoor or outdoor.'),
  status: z.enum(courtStatus.enumValues, 'Choose a status.').default('ACTIVE'),
  hourlyRate: amount('Enter an hourly rate above zero.'),
  slotMinutes: z.literal([30, 60, 90], 'Choose a slot length.'),
  notes: orNull(300),
});

export type CourtInput = z.output<typeof courtInput>;

const isStatus = (value: string) => (courtStatus.enumValues as readonly string[]).includes(value);

/** `?status=ACTIVE,MAINTENANCE` */
export const courtsQuery = z.object({
  status: z
    .string()
    .transform((v) => v.split(',').filter(isStatus) as CourtInput['status'][])
    .optional(),
});

export const availabilityQuery = z.object({ date: day('Choose a date.') });
