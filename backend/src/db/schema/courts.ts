import { sql } from 'drizzle-orm';
import { boolean, check, pgEnum, pgTable, smallint, text, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { createdAt, id, money, updatedAt } from './columns.ts';
import { facilities } from './facilities.ts';

export const courtStatus = pgEnum('court_status', ['ACTIVE', 'MAINTENANCE', 'INACTIVE']);

export const courts = pgTable(
  'courts',
  {
    id: id(),
    facilityId: uuid('facility_id')
      .notNull()
      .references(() => facilities.id, { onDelete: 'restrict' }),
    name: text().notNull(),
    sport: text().notNull(),
    surface: text(),
    indoor: boolean().notNull(),
    status: courtStatus().notNull().default('ACTIVE'),
    /** Before time-based rates and discounts. */
    hourlyRate: money('hourly_rate').notNull(),
    slotMinutes: smallint('slot_minutes').notNull(),
    notes: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // Other tables refer to (facility, court) together, so they can never point into another facility.
    unique('courts_facility_id_id_key').on(t.facilityId, t.id),
    uniqueIndex('courts_name_key').on(t.facilityId, sql`lower(${t.name})`),
    check('courts_rate_positive', sql`${t.hourlyRate} > 0`),
    check('courts_slot_minutes', sql`${t.slotMinutes} in (30, 60, 90)`),
  ],
);
