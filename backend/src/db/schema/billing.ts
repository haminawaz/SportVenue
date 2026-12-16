import { sql } from 'drizzle-orm';
import { boolean, check, date, index, integer, pgEnum, pgTable, smallint, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { createdAt, id, moment, money, updatedAt } from './columns.ts';
import { facilities } from './facilities.ts';

export const subscriptionStatus = pgEnum('subscription_status', ['ACTIVE', 'TRIALING', 'PAST_DUE', 'CANCELLED']);
export const billingInterval = pgEnum('billing_interval', ['MONTH', 'YEAR']);

/**
 * Plans, for every facility. They are data, so that an admin can add and change
 * them without a release. `approved` tells a decision from a placeholder: the
 * first plan comes from the demo. A facility's own terms are in `subscriptions`.
 */
export const plans = pgTable(
  'plans',
  {
    id: id(),
    name: text().notNull().unique(),
    price: money('price').notNull(),
    currency: text().notNull(),
    interval: billingInterval().notNull().default('MONTH'),
    trialDays: smallint('trial_days').notNull(),
    courtsLimit: integer('courts_limit').notNull(),
    /** Switched off, nobody new gets it. Facilities that are on it keep their terms. */
    active: boolean().notNull().default(true),
    /** The plan new facilities start on. At most one has this. */
    forSignUps: boolean('for_sign_ups').notNull().default(false),
    approved: boolean().notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('plans_one_for_sign_ups').on(t.forSignUps).where(sql`for_sign_ups`),
    check('plans_sign_up_active', sql`${t.active} or not ${t.forSignUps}`),
    check('plans_price', sql`${t.price} >= 0`),
    check('plans_currency_format', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check('plans_trial_days', sql`${t.trialDays} between 0 and 365`),
    check('plans_courts_limit', sql`${t.courtsLimit} > 0`),
  ],
);

/**
 * The terms a facility is on, copied from its plan. A later change to the plan
 * does not change them: only somebody who runs SportVenue can, here. The
 * application enforces the court limit. Nothing charges a card.
 */
export const subscriptions = pgTable(
  'subscriptions',
  {
    facilityId: uuid('facility_id')
      .primaryKey()
      .references(() => facilities.id, { onDelete: 'cascade' }),
    planId: uuid('plan_id').references(() => plans.id, { onDelete: 'restrict' }),
    plan: text().notNull(),
    /**
     * Since when these terms count. Null while they are a copy of a plan nobody
     * has approved: the owner is shown no price, and gets the plan's terms as
     * soon as it is approved (fixTerms in modules/business/repository.ts).
     */
    termsFixedAt: moment('terms_fixed_at'),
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
    index('subscriptions_plan_idx').on(t.planId),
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
