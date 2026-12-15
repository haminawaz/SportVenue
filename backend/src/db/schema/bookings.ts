import { sql } from 'drizzle-orm';
import { boolean, check, foreignKey, index, pgEnum, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';

import { createdAt, id, moment, money, updatedAt, wallTime } from './columns.ts';
import { courts } from './courts.ts';
import { customers } from './customers.ts';
import { facilities } from './facilities.ts';
import { discounts } from './pricing.ts';

export const bookingStatus = pgEnum('booking_status', ['CONFIRMED', 'PENDING', 'COMPLETED', 'CANCELLED', 'NO_SHOW']);

/**
 * A court at a time for a customer. A migration adds one rule Drizzle cannot
 * express: bookings_no_overlap, which stops two bookings that are not
 * cancelled from sharing a court at the same time, even when they arrive at once.
 */
export const bookings = pgTable(
  'bookings',
  {
    id: id(),
    facilityId: uuid('facility_id')
      .notNull()
      .references(() => facilities.id, { onDelete: 'restrict' }),
    /** What people quote, for example "RP-1001". */
    reference: text().notNull(),
    courtId: uuid('court_id').notNull(),
    customerId: uuid('customer_id').notNull(),
    startAt: wallTime('start_at').notNull(),
    endAt: wallTime('end_at').notNull(),
    status: bookingStatus().notNull(),
    /** Price and discount as agreed when booked. Later price changes do not alter them. */
    price: money('price').notNull(),
    discountAmount: money('discount_amount').notNull().default(0),
    discountId: uuid('discount_id'),
    discountName: text('discount_name'),
    total: money('total')
      .notNull()
      .generatedAlwaysAs(sql`price - discount_amount`),
    /** The sum of this booking's payments, updated in the same transaction. Kept here so balances need no recount. */
    amountPaid: money('amount_paid').notNull().default(0),
    refunded: boolean().notNull().default(false),
    notes: text(),
    cancelReason: text('cancel_reason'),
    cancelledAt: moment('cancelled_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('bookings_facility_id_id_key').on(t.facilityId, t.id),
    unique('bookings_reference_key').on(t.facilityId, t.reference),
    foreignKey({ name: 'bookings_court_fk', columns: [t.facilityId, t.courtId], foreignColumns: [courts.facilityId, courts.id] }),
    foreignKey({ name: 'bookings_customer_fk', columns: [t.facilityId, t.customerId], foreignColumns: [customers.facilityId, customers.id] }),
    foreignKey({ name: 'bookings_discount_fk', columns: [t.facilityId, t.discountId], foreignColumns: [discounts.facilityId, discounts.id] }),
    index('bookings_facility_start_idx').on(t.facilityId, t.startAt),
    index('bookings_customer_idx').on(t.customerId, t.startAt),
    index('bookings_discount_idx').on(t.discountId),
    // Only what is still owed, a small part of all bookings.
    index('bookings_unpaid_idx')
      .on(t.facilityId, t.startAt)
      .where(sql`status <> 'CANCELLED' and amount_paid < total`),
    // For the reminder job, which looks at every facility's next few hours.
    index('bookings_start_idx').on(t.startAt),
    check('bookings_order', sql`${t.endAt} > ${t.startAt} and ${t.endAt}::date = ${t.startAt}::date`),
    check('bookings_amounts', sql`${t.price} >= 0 and ${t.discountAmount} between 0 and ${t.price} and ${t.amountPaid} >= 0`),
  ],
);

export const bookingEventType = pgEnum('booking_event_type', ['CREATED', 'UPDATED', 'RESCHEDULED', 'CANCELLED', 'PAYMENT', 'REMINDER', 'STATUS']);

/** A booking's history, in words. Rows are only ever added. */
export const bookingEvents = pgTable(
  'booking_events',
  {
    id: id(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'restrict' }),
    at: moment('at').notNull().defaultNow(),
    type: bookingEventType().notNull(),
    description: text().notNull(),
    actor: text().notNull(),
  },
  (t) => [index('booking_events_booking_idx').on(t.bookingId)],
);

export const paymentMethod = pgEnum('payment_method', ['CASH', 'CARD', 'BANK_TRANSFER', 'WALLET']);

/** Money the facility received. Recorded by the owner, never changed or deleted. SportVenue does not move money itself. */
export const payments = pgTable(
  'payments',
  {
    id: id(),
    facilityId: uuid('facility_id')
      .notNull()
      .references(() => facilities.id, { onDelete: 'restrict' }),
    bookingId: uuid('booking_id').notNull(),
    customerId: uuid('customer_id').notNull(),
    amount: money('amount').notNull(),
    method: paymentMethod().notNull(),
    receivedAt: moment('received_at').notNull().defaultNow(),
    note: text(),
    recordedBy: text('recorded_by').notNull(),
  },
  (t) => [
    foreignKey({ name: 'payments_booking_fk', columns: [t.facilityId, t.bookingId], foreignColumns: [bookings.facilityId, bookings.id] }),
    foreignKey({ name: 'payments_customer_fk', columns: [t.facilityId, t.customerId], foreignColumns: [customers.facilityId, customers.id] }),
    index('payments_facility_received_idx').on(t.facilityId, t.receivedAt),
    index('payments_booking_idx').on(t.bookingId),
    index('payments_customer_idx').on(t.customerId),
    check('payments_amount_positive', sql`${t.amount} > 0`),
  ],
);
