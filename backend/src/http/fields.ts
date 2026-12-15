import { z } from 'zod';

import { round2 } from '../lib/money.ts';

/** Building blocks for request schemas. The web app shows the messages under its fields, so they use its wording. */

export const email = z
  .string('Enter an email address.')
  .trim()
  .toLowerCase()
  .pipe(z.email('Enter a valid email address.').max(254, 'Enter a valid email address.'));

/** One line of text. Control characters have no place in a name, and PostgreSQL cannot store a null one. */
export const line = (message: string, min = 1, max = 100) =>
  z
    .string(message)
    .trim()
    .min(min, message)
    .max(max, `Use at most ${max} characters.`)
    .regex(/^\P{Cc}*$/u, message);

/**
 * Text that may be left out. Missing stays undefined, which means "leave it as
 * it is" in an update. Null or blank becomes null, which clears it.
 */
export const optionalText = (max: number) =>
  z
    .string('Enter text.')
    .trim()
    .max(max, `Use at most ${max} characters.`)
    // New lines are fine in a note. The null character is the one PostgreSQL refuses.
    .refine((v) => !v.includes('\0'), 'Remove the unusual characters.')
    .nullish()
    .transform((v) => (v === undefined ? undefined : v || null));

/** The shape WebApp/src/lib/phone.ts accepts: 7 to 15 digits, written any usual way. */
export const phone = (message = 'Enter a valid phone number.') =>
  z
    .string(message)
    .trim()
    .max(40, message)
    .regex(/^\+?[\d ().-]+$/, message)
    .refine((v) => /^\d{7,15}$/.test(v.replace(/\D/g, '')), message);

/** An amount of money above zero, rounded to cents. */
export const amount = (message: string) =>
  z
    .number(message)
    .transform(round2)
    .refine((v) => v > 0, message)
    .refine((v) => v < 10_000_000, 'That amount is too large.');

/** "HH:MM", 24-hour. */
export const clock = (message: string) => z.string(message).regex(/^([01]\d|2[0-3]):[0-5]\d$/, message);

/** "YYYY-MM-DD", and a day that exists. */
export const day = (message: string) => z.iso.date(message);

/** "YYYY-MM-DDTHH:MM" with optional seconds: a time on the facility's clock. */
export const localTime = (message: string) =>
  z.iso
    .datetime({ local: true, error: message })
    .refine((v) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(v), message)
    .transform((v) => (v.length === 16 ? `${v}:00` : v));

export const weekday = z.number('Choose a day.').int('Choose a day.').min(0, 'Choose a day.').max(6, 'Choose a day.');

const NO_SUCH_ID = '00000000-0000-0000-0000-000000000000';
/** An id to filter by. Anything that cannot be an id simply matches nothing. */
export const filterId = z.uuid().catch(NO_SUCH_ID).optional();

export function isTimeZone(value: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const timezone = z.string('Choose a valid timezone.').max(64, 'Choose a valid timezone.').refine(isTimeZone, 'Choose a valid timezone.');

const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));
export const currency = z.string('Choose a currency.').refine((v) => CURRENCIES.has(v), 'Choose a currency.');

/** The body of an update, before it is laid over the current values and checked as a whole. */
export const changes = z.record(z.string(), z.unknown());
