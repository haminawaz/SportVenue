import { sql } from 'drizzle-orm';
import { boolean, check, foreignKey, index, pgEnum, pgTable, smallint, text, time, unique, uuid } from 'drizzle-orm/pg-core';

import { createdAt, id, updatedAt } from './columns.ts';
import { courts } from './courts.ts';
import { facilities } from './facilities.ts';

export const customerStatus = pgEnum('customer_status', ['ACTIVE', 'INACTIVE']);

export const customers = pgTable(
  'customers',
  {
    id: id(),
    facilityId: uuid('facility_id')
      .notNull()
      .references(() => facilities.id, { onDelete: 'restrict' }),
    name: text().notNull(),
    phone: text().notNull(),
    /** The phone number however it is written, for finding duplicates and searching. */
    phoneDigits: text('phone_digits')
      .notNull()
      .generatedAlwaysAs(sql`regexp_replace(phone, '[^0-9]', '', 'g')`),
    email: text(),
    status: customerStatus().notNull().default('ACTIVE'),
    isRegular: boolean('is_regular').notNull().default(false),
    /** The slot they usually play. All four are set, or none. */
    regularCourtId: uuid('regular_court_id'),
    regularWeekday: smallint('regular_weekday'),
    regularStartTime: time('regular_start_time'),
    regularDurationMinutes: smallint('regular_duration_minutes'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('customers_facility_id_id_key').on(t.facilityId, t.id),
    unique('customers_phone_key').on(t.facilityId, t.phoneDigits),
    foreignKey({ name: 'customers_regular_court_fk', columns: [t.facilityId, t.regularCourtId], foreignColumns: [courts.facilityId, courts.id] }),
    index('customers_regular_court_idx').on(t.regularCourtId),
    check('customers_regular_slot', sql`num_nonnulls(${t.regularCourtId}, ${t.regularWeekday}, ${t.regularStartTime}, ${t.regularDurationMinutes}) in (0, 4)`),
    check('customers_regular_weekday', sql`${t.regularWeekday} between 0 and 6`),
  ],
);

export const customerNotes = pgTable(
  'customer_notes',
  {
    id: id(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    body: text().notNull(),
    /** The author's name when they wrote it. */
    author: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('customer_notes_customer_idx').on(t.customerId)],
);
