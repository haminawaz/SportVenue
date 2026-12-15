import { z } from 'zod';

import { paymentMethod } from '../../db/schema/index.ts';
import { amount, day, filterId, optionalText } from '../../http/fields.ts';

export const paymentInput = z.object({
  bookingId: z.uuid('Choose a booking.'),
  amount: amount('Enter an amount above zero.'),
  method: z.enum(paymentMethod.enumValues, 'Choose how the customer paid.'),
  note: optionalText(300),
});

export const paymentsQuery = z.object({
  customerId: filterId,
  bookingId: filterId,
  from: day('Choose a valid date.').optional(),
  to: day('Choose a valid date.').optional(),
});

export const outstandingQuery = z.object({
  customerId: filterId,
  sort: z.enum(['amount', 'oldest']).catch('amount').default('amount'),
});
