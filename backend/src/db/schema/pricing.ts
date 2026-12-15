import { sql } from 'drizzle-orm';
import { boolean, check, date, foreignKey, index, integer, pgEnum, pgTable, smallint, text, time, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { createdAt, id, moment, money, updatedAt } from './columns.ts';
import { courts } from './courts.ts';
import { facilities } from './facilities.ts';

/** Time-based rates, such as "Evening peak". */
export const pricingRules = pgTable(
  'pricing_rules',
  {
    id: id(),
    facilityId: uuid('facility_id')
      .notNull()
      .references(() => facilities.id, { onDelete: 'restrict' }),
    name: text().notNull(),
    /** Null means every court. A rate for one court goes before a rate for all. */
    courtId: uuid('court_id'),
    weekdays: smallint().array().notNull(),
    startTime: time('start_time').notNull(),
    endTime: time('end_time').notNull(),
    hourlyRate: money('hourly_rate').notNull(),
    active: boolean().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({ name: 'pricing_rules_court_fk', columns: [t.facilityId, t.courtId], foreignColumns: [courts.facilityId, courts.id] }).onDelete('cascade'),
    index('pricing_rules_facility_idx').on(t.facilityId, t.courtId),
    check('pricing_rules_order', sql`${t.endTime} > ${t.startTime}`),
    check('pricing_rules_rate_positive', sql`${t.hourlyRate} > 0`),
    check('pricing_rules_weekdays', sql`cardinality(${t.weekdays}) > 0 and ${t.weekdays} <@ '{0,1,2,3,4,5,6}'::smallint[]`),
  ],
);

export const discountKind = pgEnum('discount_kind', ['PERCENT', 'AMOUNT']);

export const discounts = pgTable(
  'discounts',
  {
    id: id(),
    facilityId: uuid('facility_id')
      .notNull()
      .references(() => facilities.id, { onDelete: 'restrict' }),
    name: text().notNull(),
    code: text(),
    kind: discountKind().notNull(),
    value: money('value').notNull(),
    /**
     * Empty means every court. Not a foreign key on purpose: if a listed court is
     * deleted, its id stays, because removing the last one would widen the
     * discount to every court. The app shows such an id as "Deleted court".
     */
    courtIds: uuid('court_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    validTo: date('valid_to', { mode: 'string' }),
    /** Empty means every day. */
    weekdays: smallint()
      .array()
      .notNull()
      .default(sql`'{}'`),
    startTime: time('start_time'),
    endTime: time('end_time'),
    maxUses: integer('max_uses'),
    usageCount: integer('usage_count').notNull().default(0),
    active: boolean().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('discounts_facility_id_id_key').on(t.facilityId, t.id),
    uniqueIndex('discounts_code_key').on(t.facilityId, t.code),
    check('discounts_value', sql`${t.value} > 0 and (${t.kind} = 'AMOUNT' or ${t.value} <= 100)`),
    check('discounts_dates', sql`${t.validTo} >= ${t.validFrom}`),
    check('discounts_times', sql`num_nonnulls(${t.startTime}, ${t.endTime}) in (0, 2) and (${t.startTime} is null or ${t.endTime} > ${t.startTime})`),
    check('discounts_max_uses', sql`${t.maxUses} >= 1`),
    check('discounts_weekdays', sql`${t.weekdays} <@ '{0,1,2,3,4,5,6}'::smallint[]`),
  ],
);

export const pricingSubject = pgEnum('pricing_subject', ['COURT_RATE', 'RULE', 'DISCOUNT']);

/** What changed, in words. It keeps names, not references, so it outlives what it describes. */
export const pricingHistory = pgTable(
  'pricing_history',
  {
    id: id(),
    facilityId: uuid('facility_id')
      .notNull()
      .references(() => facilities.id, { onDelete: 'restrict' }),
    at: moment('at').notNull().defaultNow(),
    actor: text().notNull(),
    subject: pricingSubject().notNull(),
    subjectName: text('subject_name').notNull(),
    change: text().notNull(),
  },
  (t) => [index('pricing_history_facility_idx').on(t.facilityId, t.at)],
);
