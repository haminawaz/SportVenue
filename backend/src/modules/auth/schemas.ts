import { z } from 'zod';

import { currency, email, line, phone, timezone } from '../../http/fields.ts';
import { contactFields } from '../leads/schemas.ts';
import { passwordProblem } from './password.ts';

/** Request bodies. The web app shows these messages under its fields, so they match its own wording. */

const newPassword = z.string('Enter a new password.').superRefine((value, ctx) => {
  const problem = passwordProblem(value);
  if (problem) ctx.addIssue({ code: 'custom', message: problem });
});

export const signInBody = z.object({ email, password: z.string('Enter your password.').min(1, 'Enter your password.') });

/** The "Get started" form. There is no password in it: the owner sets one from an emailed link once the account is approved. */
export const registerBody = z.object({ ...contactFields, timezone, currency });

export const profileBody = z.object({
  firstName: line('Enter your first name.'),
  lastName: line('Enter your last name.'),
  email,
  phone: z
    .union([z.literal(''), phone()], 'Enter a valid phone number.')
    .nullish()
    .transform((v) => v || null),
});

export const emailBody = z.object({ email });

/** A link that was cut off or altered is simply not valid, so a bad token gets the link's own error, not a field error. */
export const tokenInput = z.object({ token: z.string().max(200).catch('') });

export const resetPasswordBody = tokenInput.extend({ password: newPassword });

export type RegisterInput = z.output<typeof registerBody>;
export type ProfileInput = z.output<typeof profileBody>;
