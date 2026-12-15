import { z } from 'zod';

import { leadIntent } from '../../db/schema/index.ts';
import { email, line, optionalText, phone } from '../../http/fields.ts';

/** The form behind "Get started", "Book a demo" and "Get a quote" on the website. */
export const contactFields = {
  name: line('Enter your name.', 2),
  facilityName: line('Enter your facility name.', 2),
  city: line('Enter your city.'),
  phone: phone(),
  email,
  courts: z.enum(['1-2', '3-5', '6-10', '11+'], 'Choose how many courts.'),
  note: optionalText(500),
};

export const leadBody = z.object({ ...contactFields, intent: z.enum(leadIntent.enumValues, 'Choose what you need.') });
