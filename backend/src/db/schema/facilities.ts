import { sql } from 'drizzle-orm';
import { boolean, check, date, integer, pgTable, primaryKey, smallint, text, time, uuid } from 'drizzle-orm/pg-core';

import { createdAt, id, updatedAt } from './columns.ts';

/** A venue: its profile, booking rules and counters. Everything else in the application belongs to one. */
export const facilities = pgTable(
  'facilities',
  {
    id: id(),
    name: text().notNull(),
    description: text(),
    sports: text()
      .array()
      .notNull()
      .default(sql`'{}'`),
    /** Empty until the owner fills it in, like phone and email. */
    address: text().notNull().default(''),
    city: text().notNull().default(''),
    state: text(),
    postalCode: text('postal_code'),
    /** ISO 3166-1 code, for example "US". */
    country: text(),
    phone: text().notNull().default(''),
    email: text().notNull().default(''),
    website: text(),
    /** IANA time zone, for example "America/Chicago". */
    timezone: text().notNull(),
    /** ISO 4217 code, for example "USD". */
    currency: text().notNull(),
    defaultSlotMinutes: smallint('default_slot_minutes').notNull().default(60),
    bufferMinutes: smallint('buffer_minutes').notNull().default(0),
    cancellationWindowHours: smallint('cancellation_window_hours').notNull().default(12),
    bookingLeadDays: smallint('booking_lead_days').notNull().default(30),
    /** The number in the next booking's reference. */
    nextBookingNumber: integer('next_booking_number').notNull().default(1001),
    /** The facility's own date when the daily jobs last ran, so they run once a day. */
    dailyJobsRanOn: date('daily_jobs_ran_on', { mode: 'string' }),
    /** From the "Get started" form, for whoever reviews the account: "3-5" courts, and the owner's message. */
    signupCourts: text('signup_courts'),
    signupNote: text('signup_note'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('facilities_currency_format', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check('facilities_slot_minutes', sql`${t.defaultSlotMinutes} in (30, 60, 90)`),
    check('facilities_cancellation_window', sql`${t.cancellationWindowHours} between 0 and 168`),
    check('facilities_lead_days', sql`${t.bookingLeadDays} between 1 and 365`),
  ],
);

/** Opening hours: one row for each day of the week, 0 = Sunday. */
export const facilityHours = pgTable(
  'facility_hours',
  {
    facilityId: uuid('facility_id')
      .notNull()
      .references(() => facilities.id, { onDelete: 'cascade' }),
    weekday: smallint().notNull(),
    closed: boolean().notNull().default(false),
    opens: time().notNull(),
    closes: time().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.facilityId, t.weekday] }),
    check('facility_hours_weekday', sql`${t.weekday} between 0 and 6`),
    check('facility_hours_order', sql`${t.closed} or ${t.closes} > ${t.opens}`),
  ],
);
