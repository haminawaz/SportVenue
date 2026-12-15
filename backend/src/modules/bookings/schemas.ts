import { z } from 'zod';

import { bookingStatus } from '../../db/schema/index.ts';
import { day, filterId, line, localTime, optionalText } from '../../http/fields.ts';

export const slotInput = z.object({
  courtId: z.uuid('Choose a court.'),
  startAt: localTime('Choose a time slot.'),
  endAt: localTime('Choose a time slot.'),
});

const discountId = z
  .uuid('That discount no longer exists.')
  .nullish()
  .transform((v) => v ?? null);

export const quoteInput = slotInput.extend({ discountId });

export const bookingInput = slotInput.extend({ customerId: z.uuid('Choose a customer.'), discountId, notes: optionalText(500) });

export const bookingPatch = z.object({ customerId: z.uuid('Choose a customer.').nullish(), notes: optionalText(500) });

export const cancelInput = z.object({ reason: line('Choose a reason.', 1, 200), refund: z.boolean().default(false) });

export const statusInput = z.object({ status: z.enum(['COMPLETED', 'NO_SHOW', 'CONFIRMED'], 'Choose a valid status.') });

const isStatus = (value: string) => (bookingStatus.enumValues as readonly string[]).includes(value);

export const bookingsQuery = z.object({
  from: day('Choose a valid date.').optional(),
  to: day('Choose a valid date.').optional(),
  courtId: filterId,
  customerId: filterId,
  status: z
    .string()
    .transform((v) => v.split(',').filter(isStatus) as (typeof bookingStatus.enumValues)[number][])
    .optional(),
  q: z.string().trim().max(100).optional(),
  order: z.enum(['asc', 'desc']).catch('asc').default('asc'),
});

export type SlotInput = z.output<typeof slotInput>;
export type BookingInput = z.output<typeof bookingInput>;
