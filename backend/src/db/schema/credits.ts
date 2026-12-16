import { sql } from 'drizzle-orm';
import { check, foreignKey, index, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';

import { bookingAdjustments, bookings, payments } from './bookings.ts';
import { id, moment, money } from './columns.ts';
import { facilities } from './facilities.ts';

/**
 * What a facility owes a customer as credit: one row for each time a refund
 * that was due became credit. Triggers keep `used` equal to the sum of
 * `credit_uses`, and refuse any other change. `remaining` can never fall below 0.
 */
export const customerCredits = pgTable(
  'customer_credits',
  {
    id: id(),
    facilityId: uuid('facility_id')
      .notNull()
      .references(() => facilities.id, { onDelete: 'restrict' }),
    customerId: uuid('customer_id').notNull(),
    /** The booking the money was paid for, and the CREDITED row there. One row makes one credit. */
    bookingId: uuid('booking_id').notNull(),
    adjustmentId: uuid('adjustment_id').notNull().unique(),
    amount: money('amount').notNull(),
    used: money('used').notNull().default(0),
    remaining: money('remaining')
      .notNull()
      .generatedAlwaysAs(sql`amount - used`),
    at: moment('at').notNull().defaultNow(),
    recordedBy: text('recorded_by').notNull(),
  },
  (t) => [
    // The customer of the credit is the customer of the booking it comes from.
    foreignKey({ name: 'customer_credits_booking_fk', columns: [t.facilityId, t.customerId, t.bookingId], foreignColumns: [bookings.facilityId, bookings.customerId, bookings.id] }),
    foreignKey({ name: 'customer_credits_adjustment_fk', columns: [t.bookingId, t.adjustmentId], foreignColumns: [bookingAdjustments.bookingId, bookingAdjustments.id] }),
    unique('customer_credits_customer_key').on(t.facilityId, t.customerId, t.id),
    index('customer_credits_open_idx')
      .on(t.customerId, t.at)
      .where(sql`used < amount`),
    check('customer_credits_amounts', sql`${t.amount} > 0 and ${t.used} between 0 and ${t.amount}`),
  ],
);

/** Which credit paid for which payment. A payment can use more than one. Rows are only ever added. */
export const creditUses = pgTable(
  'credit_uses',
  {
    id: id(),
    facilityId: uuid('facility_id').notNull(),
    customerId: uuid('customer_id').notNull(),
    creditId: uuid('credit_id').notNull(),
    paymentId: uuid('payment_id').notNull(),
    amount: money('amount').notNull(),
    at: moment('at').notNull().defaultNow(),
  },
  (t) => [
    // Both links include the customer, so nobody's credit can pay for somebody else.
    foreignKey({ name: 'credit_uses_credit_fk', columns: [t.facilityId, t.customerId, t.creditId], foreignColumns: [customerCredits.facilityId, customerCredits.customerId, customerCredits.id] }),
    foreignKey({ name: 'credit_uses_payment_fk', columns: [t.facilityId, t.customerId, t.paymentId], foreignColumns: [payments.facilityId, payments.customerId, payments.id] }),
    unique('credit_uses_once').on(t.creditId, t.paymentId),
    index('credit_uses_payment_idx').on(t.paymentId),
    check('credit_uses_amount', sql`${t.amount} > 0`),
  ],
);
