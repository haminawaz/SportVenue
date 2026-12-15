import { z } from 'zod';

import { passwordProblem } from './password.ts';

/** Request bodies. The web app shows these messages under its fields, so they match its own wording. */

const email = z
  .string('Enter an email address.')
  .trim()
  .toLowerCase()
  .pipe(z.email('Enter a valid email address.').max(254, 'Enter a valid email address.'));

const newPassword = z.string('Enter a new password.').superRefine((value, ctx) => {
  const problem = passwordProblem(value);
  if (problem) ctx.addIssue({ code: 'custom', message: problem });
});

/** One line of text. Control characters have no place in a name, and PostgreSQL cannot store a null one. */
const line = (message: string, min = 1, max = 100) =>
  z
    .string(message)
    .trim()
    .min(min, message)
    .max(max, `Use at most ${max} characters.`)
    .regex(/^\P{Cc}*$/u, message);

/** The shape WebApp/src/lib/phone.ts accepts: 7 to 15 digits, written any usual way. */
const phone = z
  .string('Enter a valid phone number.')
  .trim()
  .max(40, 'Enter a valid phone number.')
  .regex(/^\+?[\d ().-]+$/, 'Enter a valid phone number.')
  .refine((v) => /^\d{7,15}$/.test(v.replace(/\D/g, '')), 'Enter a valid phone number.');

function isTimeZone(value: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));

export const signInBody = z.object({ email, password: z.string('Enter your password.').min(1, 'Enter your password.') });

export const registerBody = z.object({
  email,
  password: newPassword,
  firstName: line('Enter your first name.'),
  lastName: line('Enter your last name.'),
  phone: phone.optional(),
  facilityName: line('Enter your facility name.', 2, 120),
  timezone: z.string('Choose a time zone.').max(64, 'Choose a time zone.').refine(isTimeZone, 'Choose a time zone.'),
  currency: z.string('Choose a currency.').refine((v) => CURRENCIES.has(v), 'Choose a currency.'),
});

export const emailBody = z.object({ email });

/** A link that was cut off or altered is simply not valid, so a bad token gets the link's own error, not a field error. */
export const tokenInput = z.object({ token: z.string().max(200).catch('') });

export const resetPasswordBody = tokenInput.extend({ password: newPassword });

export type RegisterInput = z.output<typeof registerBody>;
