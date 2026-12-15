import { z } from 'zod';

import { currency, email, line, optionalText, phone, timezone } from '../../http/fields.ts';

const slotMinutes = z.literal([30, 60, 90], 'Choose a slot length.');

/** Only the fields that are sent change. The profile form and the settings form each send their own. */
export const facilityPatch = z
  .object({
    name: line('Enter the facility name.'),
    description: optionalText(300),
    sports: z.array(line('Choose a sport.', 1, 40)).min(1, 'Choose at least one sport.').max(20, 'Choose at most 20 sports.'),
    address: line('Enter the street address.', 1, 200),
    city: line('Enter the city.'),
    state: optionalText(30),
    postalCode: optionalText(12),
    country: z.string().regex(/^[A-Z]{2}$/, 'Choose a country.'),
    phone: phone(),
    email,
    // Shown as a link in the app, so only a web address is let in.
    website: optionalText(200).refine((v) => !v || /^(https?:\/\/)?[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(v), 'Enter a valid web address.'),
    timezone,
    currency,
    settings: z
      .object({
        defaultSlotMinutes: slotMinutes,
        bufferMinutes: z.number().int().min(0).max(120),
        cancellationWindowHours: z.number('Use 0 to 168 hours.').int('Use 0 to 168 hours.').min(0, 'Use 0 to 168 hours.').max(168, 'Use 0 to 168 hours.'),
        bookingLeadDays: z.number('Use 1 to 365 days.').int('Use 1 to 365 days.').min(1, 'Use 1 to 365 days.').max(365, 'Use 1 to 365 days.'),
      })
      .partial(),
  })
  .partial();

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The times themselves are checked in the service, which names the day in each error. */
export const hoursBody = z.object({
  businessHours: z
    .array(z.object({ weekday: z.number().int().min(0).max(6), closed: z.boolean(), open: z.string().max(5).catch(''), close: z.string().max(5).catch('') }), 'Provide hours for all 7 days.')
    .refine((days) => new Set(days.map((d) => d.weekday)).size === 7 && days.length === 7, 'Provide hours for all 7 days.'),
});

export const isClock = (value: string) => CLOCK.test(value);
