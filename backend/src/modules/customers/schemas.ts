import { z } from 'zod';

import { customerStatus } from '../../db/schema/index.ts';
import { email, line, optionalText, phone } from '../../http/fields.ts';

/** Checked below, because the form shows these errors under its own names, regularCourt and regularTime. */
const regularSlot = z.object({
  courtId: z.string().catch(''),
  weekday: z.number().int().min(0).max(6),
  startTime: z.string().catch(''),
  durationMinutes: z.number().int().min(30).max(480),
});

/** The form sends every field each time, so one that is missing is cleared. */
const fields = z.object({
  name: line('Enter the customer name.', 2, 80),
  phone: phone('Enter a valid phone number, for example +1 (512) 555-0142.'),
  email: z
    .union([z.literal(''), email], 'Enter a valid email address.')
    .nullish()
    .transform((v) => v || null),
  isRegular: z.boolean().default(false),
  regularSlot: regularSlot.nullish(),
});

function checkSlot({ isRegular, regularSlot: slot }: z.output<typeof fields>, ctx: z.RefinementCtx) {
  if (!isRegular || !slot) return;
  if (!z.uuid().safeParse(slot.courtId).success) ctx.addIssue({ code: 'custom', path: ['regularCourt'], message: 'Choose a court.' });
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(slot.startTime)) ctx.addIssue({ code: 'custom', path: ['regularTime'], message: 'Choose a start time.' });
}

export const customerInput = fields.superRefine(checkSlot);
export const newCustomerInput = fields.extend({ note: optionalText(1000) }).superRefine(checkSlot);

/** Activating and deactivating sends only this. */
export const statusInput = z.strictObject({ status: z.enum(customerStatus.enumValues) });

export const noteInput = z.object({ body: z.string('Write a note first.').trim().min(1, 'Write a note first.').max(1000, 'Keep notes under 1,000 characters.').refine((v) => !v.includes('\0'), 'Remove the unusual characters.') });

export const customersQuery = z.object({
  q: z.string().trim().max(100).catch('').default(''),
  filter: z.enum(['active', 'regular', 'balance', 'inactive', 'all']).catch('active').default('active'),
  sort: z.enum(['name', 'recent', 'balance', 'spent']).catch('name').default('name'),
});

export type CustomerInput = z.output<typeof customerInput>;
