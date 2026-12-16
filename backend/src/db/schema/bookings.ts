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
    /** What the facility gave back of it: the sum of the REFUNDED rows in `booking_adjustments`. */
    amountRefunded: money('amount_refunded').notNull().default(0),
    /** What was turned into credit for the customer instead: the sum of the CREDITED rows in `booking_adjustments`. */
    amountCredited: money('amount_credited').notNull().default(0),
    /** What the facility keeps of a cancelled booking. Null to keep the whole price, as far as it was paid. */
    cancelCharge: money('cancel_charge'),
    /** What the customer paid above the price and has neither back nor as credit, for example after a move to a cheaper slot. The database works it out, so it cannot disagree with the rest. */
    refundDue: money('refund_due')
      .notNull()
      .generatedAlwaysAs(sql`greatest(0, amount_paid - amount_refunded - amount_credited - coalesce(cancel_charge, price - discount_amount))`),
    /** Cancelled, and everything that was paid was given back. */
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
      .where(sql`status <> 'CANCELLED' and amount_paid - amount_refunded - amount_credited < total`),
    // Likewise only the few that are owed money.
    index('bookings_refund_due_idx')
      .on(t.facilityId, t.startAt)
      .where(sql`refund_due > 0`),
    // For the reminder job, which looks at every facility's next few hours.
    index('bookings_start_idx').on(t.startAt),
    check('bookings_order', sql`${t.endAt} > ${t.startAt} and ${t.endAt}::date = ${t.startAt}::date`),
    check('bookings_amounts', sql`${t.price} >= 0 and ${t.discountAmount} between 0 and ${t.price} and ${t.amountPaid} >= 0`),
    // The same money is never given back and turned into credit.
    check('bookings_money_back', sql`${t.amountRefunded} >= 0 and ${t.amountCredited} >= 0 and ${t.amountRefunded} + ${t.amountCredited} <= ${t.amountPaid}`),
    check('bookings_cancel_charge', sql`${t.cancelCharge} is null or (${t.status} = 'CANCELLED' and ${t.cancelCharge} >= 0)`),
    // For links that must agree on the customer too.
    unique('bookings_customer_key').on(t.facilityId, t.customerId, t.id),
  ],
);

export const bookingEventType = pgEnum('booking_event_type', ['CREATED', 'UPDATED', 'RESCHEDULED', 'CANCELLED', 'PAYMENT', 'REMINDER', 'STATUS', 'REFUND']);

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

/** CREDIT: paid with the customer's own credit, so no new money came in. */
export const paymentMethod = pgEnum('payment_method', ['CASH', 'CARD', 'BANK_TRANSFER', 'WALLET', 'CREDIT']);
/** How money changes hands between a customer and the facility. */
export const HANDED_OVER = ['CASH', 'CARD', 'BANK_TRANSFER', 'WALLET'] as const;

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
    unique('payments_customer_key').on(t.facilityId, t.customerId, t.id),
  ],
);

/**
 * REFUND_DUE: the customer has paid this much more than the booking now costs.
 * USED: a later move to a dearer slot took this much of what was due.
 * REFUNDED: the owner gave this much back, outside SportVenue.
 * CREDITED: the customer agreed to keep this much as credit instead.
 */
export const adjustmentKind = pgEnum('adjustment_kind', ['REFUND_DUE', 'USED', 'REFUNDED', 'CREDITED']);

/**
 * Why a booking's money is not simply "paid". Payments are never changed, so
 * what happens to them afterwards is written here. Rows are only ever added:
 * REFUND_DUE minus USED, REFUNDED and CREDITED is always the booking's `refund_due`.
 */
export const bookingAdjustments = pgTable(
  'booking_adjustments',
  {
    id: id(),
    facilityId: uuid('facility_id')
      .notNull()
      .references(() => facilities.id, { onDelete: 'restrict' }),
    bookingId: uuid('booking_id').notNull(),
    kind: adjustmentKind().notNull(),
    amount: money('amount').notNull(),
    /** How it was given back, if that was recorded. */
    method: paymentMethod(),
    /** What caused it, in words. */
    description: text().notNull(),
    note: text(),
    at: moment('at').notNull().defaultNow(),
    recordedBy: text('recorded_by').notNull(),
  },
  (t) => [
    foreignKey({ name: 'booking_adjustments_booking_fk', columns: [t.facilityId, t.bookingId], foreignColumns: [bookings.facilityId, bookings.id] }),
    unique('booking_adjustments_booking_key').on(t.bookingId, t.id),
    check('booking_adjustments_amount', sql`${t.amount} > 0`),
    check('booking_adjustments_method', sql`${t.method} is null or ${t.kind} = 'REFUNDED'`),
  ],
);
