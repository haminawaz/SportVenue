import { sql } from 'drizzle-orm';
import { boolean, check, date, index, integer, jsonb, pgEnum, pgTable, smallint, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { createdAt, id, moment, money, updatedAt } from './columns.ts';
import { facilities } from './facilities.ts';

export const subscriptionStatus = pgEnum('subscription_status', ['ACTIVE', 'TRIALING', 'PAST_DUE', 'CANCELLED']);
export const billingInterval = pgEnum('billing_interval', ['MONTH', 'YEAR']);

/**
 * Plans, for every facility. They are data, so that an admin can add and change
 * them without a release. `approved` tells a decision from a placeholder, such
 * as the demo plan of a database from before the first release. A facility's
 * own terms are in `subscriptions`.
 */
export const plans = pgTable(
  'plans',
  {
    id: id(),
    name: text().notNull().unique(),
    price: money('price').notNull(),
    currency: text().notNull(),
    interval: billingInterval().notNull().default('MONTH'),
    /** How many of those the price covers: 3 with MONTH is a quarter. */
    intervalCount: smallint('interval_count').notNull().default(1),
    trialDays: smallint('trial_days').notNull(),
    /** How long everything goes on working after the renewal date of a paid plan. */
    graceDays: smallint('grace_days').notNull().default(7),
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
    check('plans_interval_count', sql`${t.intervalCount} between 1 and 60`),
    check('plans_grace_days', sql`${t.graceDays} between 0 and 90`),
  ],
);

/**
 * The terms a facility is on, copied from an approved plan when somebody gave it
 * to them. Nothing that happens to the plan later changes them. A facility
 * without a row here has no plan, and no limits. Nothing charges a card.
 *
 * For a trial, `renews_on` is the first day it no longer covers. A paid plan is
 * due for renewal that day, and goes on working for `grace_days` after it. A trigger
 * writes every change to `billing_changes`, and refuses one that names nobody.
 */
export const subscriptions = pgTable(
  'subscriptions',
  {
    facilityId: uuid('facility_id')
      .primaryKey()
      .references(() => facilities.id, { onDelete: 'cascade' }),
    planId: uuid('plan_id').references(() => plans.id, { onDelete: 'restrict' }),
    plan: text().notNull(),
    /** Since when these terms count. Null for old rows copied from a plan nobody had approved: they count for nothing. */
    termsFixedAt: moment('terms_fixed_at'),
    status: subscriptionStatus().notNull(),
    price: money('price').notNull(),
    currency: text().notNull(),
    interval: billingInterval().notNull().default('MONTH'),
    intervalCount: smallint('interval_count').notNull().default(1),
    graceDays: smallint('grace_days').notNull().default(7),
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
    check('subscriptions_interval_count', sql`${t.intervalCount} between 1 and 60`),
    check('subscriptions_grace_days', sql`${t.graceDays} between 0 and 90`),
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

/** Owners who ask to renew or to change plan. Somebody who runs SportVenue decides, because nothing charges a card. */
export const planRequests = pgTable(
  'plan_requests',
  {
    id: id(),
    facilityId: uuid('facility_id')
      .notNull()
      .references(() => facilities.id, { onDelete: 'cascade' }),
    /** Null to go on with the plan they have. */
    planId: uuid('plan_id').references(() => plans.id, { onDelete: 'restrict' }),
    requestedBy: text('requested_by').notNull(),
    requestedAt: moment('requested_at').notNull().defaultNow(),
    /** When the facility was next given a plan. */
    handledAt: moment('handled_at'),
  },
  (t) => [
    uniqueIndex('plan_requests_one_open').on(t.facilityId).where(sql`handled_at is null`),
    index('plan_requests_plan_idx').on(t.planId),
  ],
);

/**
 * Every change to `plans` and `subscriptions`, written by a trigger, so also
 * one made by hand. Rows cannot be changed or deleted. No foreign keys: it
 * outlives what it describes.
 */
export const billingChanges = pgTable(
  'billing_changes',
  {
    id: id(),
    at: moment('at').notNull().defaultNow(),
    /** Who decided it: the setting "sportvenue.actor" of the transaction. */
    actor: text().notNull(),
    tableName: text('table_name').notNull(),
    /** The plan's id, or the facility's for its terms. */
    recordId: uuid('record_id').notNull(),
    before: jsonb(),
    after: jsonb(),
  },
  (t) => [index('billing_changes_record_idx').on(t.recordId, t.at)],
);
