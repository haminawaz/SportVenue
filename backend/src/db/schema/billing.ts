import { sql } from 'drizzle-orm';
import { check, date, index, integer, pgEnum, pgTable, text, uuid } from 'drizzle-orm/pg-core';

import { createdAt, id, money, updatedAt } from './columns.ts';
import { facilities } from './facilities.ts';

export const subscriptionStatus = pgEnum('subscription_status', ['ACTIVE', 'TRIALING', 'PAST_DUE', 'CANCELLED']);
export const billingInterval = pgEnum('billing_interval', ['MONTH', 'YEAR']);

/**
 * The plan a facility is on. The application reads it, and enforces the court
 * limit. Nothing charges a card: whoever runs SportVenue sets these values.
 */
export const subscriptions = pgTable(
  'subscriptions',
  {
    facilityId: uuid('facility_id')
      .primaryKey()
      .references(() => facilities.id, { onDelete: 'cascade' }),
    plan: text().notNull(),
    status: subscriptionStatus().notNull(),
    price: money('price').notNull(),
    currency: text().notNull(),
    interval: billingInterval().notNull().default('MONTH'),
    renewsOn: date('renews_on', { mode: 'string' }).notNull(),
    courtsLimit: integer('courts_limit').notNull(),
    /** For display only. Never a full card number. */
    cardBrand: text('card_brand'),
    cardLast4: text('card_last4'),
    cardExpires: text('card_expires'),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('subscriptions_courts_limit', sql`${t.courtsLimit} > 0`),
    check('subscriptions_card', sql`num_nonnulls(${t.cardBrand}, ${t.cardLast4}, ${t.cardExpires}) in (0, 3) and (${t.cardLast4} is null or ${t.cardLast4} ~ '^[0-9]{4}$')`),
  ],
);

export const invoiceStatus = pgEnum('invoice_status', ['PAID', 'OPEN', 'FAILED']);

export const invoices = pgTable(
  'invoices',
  {
    id: id(),
    facilityId: uuid('facility_id')
      .notNull()
      .references(() => facilities.id, { onDelete: 'restrict' }),
    issuedOn: date('issued_on', { mode: 'string' }).notNull(),
    amount: money('amount').notNull(),
    status: invoiceStatus().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('invoices_facility_idx').on(t.facilityId, t.issuedOn)],
);
