import { sql } from 'drizzle-orm';
import { boolean, check, foreignKey, index, jsonb, pgEnum, pgTable, smallint, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { bookings } from './bookings.ts';
import { createdAt, id, moment, money, updatedAt, wallTime } from './columns.ts';
import { courts } from './courts.ts';
import { customers } from './customers.ts';
import { facilities } from './facilities.ts';
import { users } from './users.ts';

export const opportunityType = pgEnum('opportunity_type', ['LOW_UTILIZATION', 'OUTSTANDING_PAYMENT', 'CANCELLATION_RISK', 'REPEAT_CUSTOMER', 'PRICE_OPPORTUNITY', 'FULLY_BOOKED_PERIOD']);
export const opportunityStatus = pgEnum('opportunity_status', ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'DISMISSED']);

export type RecommendedAction = {
  type: 'DISCOUNT' | 'PRICE_INCREASE' | 'REMIND' | 'CONTACT';
  value?: number;
  unit?: 'PERCENT' | 'AMOUNT';
  window?: { weekdays: number[]; startTime: string; endTime: string };
};

/**
 * When the daily check raises an opportunity: one row for each kind it knows.
 * Data, like `plans`, so that an admin can change it without a release.
 */
export const opportunityRules = pgTable(
  'opportunity_rules',
  {
    /** A name from modules/opportunities/rules.ts, which also says what `settings` holds. */
    kind: text().primaryKey(),
    enabled: boolean().notNull().default(true),
    approved: boolean().notNull().default(false),
    /** The most that one check raises for one facility. */
    mostAtOnce: smallint('most_at_once').notNull(),
    /** One the owner dealt with can be raised again after this long. One they dismissed never is. */
    raiseAgainAfterDays: smallint('raise_again_after_days').notNull(),
    settings: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    updatedAt: updatedAt(),
  },
  (t) => [check('opportunity_rules_most', sql`${t.mostAtOnce} between 1 and 50`), check('opportunity_rules_again', sql`${t.raiseAgainAfterDays} between 0 and 365`)],
);

/** Patterns the daily job found in a facility's bookings and payments. */
export const opportunities = pgTable(
  'opportunities',
  {
    id: id(),
    facilityId: uuid('facility_id')
      .notNull()
      .references(() => facilities.id, { onDelete: 'restrict' }),
    type: opportunityType().notNull(),
    status: opportunityStatus().notNull().default('OPEN'),
    /** What it is about, for example "booking:<id>", so the same thing is not raised twice. */
    subject: text().notNull(),
    title: text().notNull(),
    description: text().notNull(),
    courtId: uuid('court_id'),
    bookingId: uuid('booking_id'),
    customerId: uuid('customer_id'),
    startAt: wallTime('start_at'),
    endAt: wallTime('end_at'),
    recommendedAction: jsonb('recommended_action').$type<RecommendedAction>().notNull(),
    potentialRevenue: money('potential_revenue'),
    createdAt: createdAt(),
    /** Set once it is resolved or dismissed. */
    closedAt: moment('closed_at'),
    closedBy: text('closed_by'),
    closedNote: text('closed_note'),
  },
  (t) => [
    foreignKey({ name: 'opportunities_court_fk', columns: [t.facilityId, t.courtId], foreignColumns: [courts.facilityId, courts.id] }).onDelete('cascade'),
    foreignKey({ name: 'opportunities_booking_fk', columns: [t.facilityId, t.bookingId], foreignColumns: [bookings.facilityId, bookings.id] }).onDelete('cascade'),
    foreignKey({ name: 'opportunities_customer_fk', columns: [t.facilityId, t.customerId], foreignColumns: [customers.facilityId, customers.id] }).onDelete('cascade'),
    uniqueIndex('opportunities_open_subject_key')
      .on(t.facilityId, t.type, t.subject)
      .where(sql`status in ('OPEN', 'IN_PROGRESS')`),
    index('opportunities_facility_idx').on(t.facilityId, t.createdAt),
    index('opportunities_court_idx').on(t.courtId),
    index('opportunities_booking_idx').on(t.bookingId),
    index('opportunities_customer_idx').on(t.customerId),
    check('opportunities_closed', sql`(${t.status} in ('RESOLVED', 'DISMISSED')) = (${t.closedAt} is not null)`),
  ],
);

export const notificationType = pgEnum('notification_type', ['BOOKING_REMINDER', 'BOOKING_CREATED', 'BOOKING_CANCELLED', 'PAYMENT_REMINDER', 'PAYMENT_RECEIVED', 'SYSTEM']);
export const notificationLinkKind = pgEnum('notification_link_kind', ['booking', 'customer', 'payment', 'court', 'opportunity']);

/** The owner's list in the app. */
export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    facilityId: uuid('facility_id')
      .notNull()
      .references(() => facilities.id, { onDelete: 'restrict' }),
    type: notificationType().notNull(),
    title: text().notNull(),
    body: text().notNull(),
    read: boolean().notNull().default(false),
    /** What it opens. Not a foreign key: a notification may outlive a deleted court or customer. */
    linkKind: notificationLinkKind('link_kind'),
    linkId: uuid('link_id'),
    /** Set by the reminder jobs, so a reminder is never sent twice, even by two servers. */
    onceKey: text('once_key'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('notifications_once_key').on(t.facilityId, t.onceKey),
    index('notifications_facility_idx').on(t.facilityId, t.createdAt),
    index('notifications_unread_idx')
      .on(t.facilityId)
      .where(sql`not read`),
    check('notifications_link', sql`num_nonnulls(${t.linkKind}, ${t.linkId}) in (0, 2)`),
  ],
);

/** A missing row means the defaults below. */
export const notificationPreferences = pgTable(
  'notification_preferences',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    push: boolean().notNull().default(true),
    email: boolean().notNull().default(true),
    bookingReminders: boolean('booking_reminders').notNull().default(true),
    reminderLeadMinutes: smallint('reminder_lead_minutes').notNull().default(60),
    newBookings: boolean('new_bookings').notNull().default(true),
    cancellations: boolean().notNull().default(true),
    paymentReminders: boolean('payment_reminders').notNull().default(true),
    paymentsReceived: boolean('payments_received').notNull().default(false),
    dailySummary: boolean('daily_summary').notNull().default(true),
    updatedAt: updatedAt(),
  },
  (t) => [check('notification_preferences_lead', sql`${t.reminderLeadMinutes} in (30, 60, 120, 1440)`)],
);
