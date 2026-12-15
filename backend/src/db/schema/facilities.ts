import { sql } from 'drizzle-orm';
import { check, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/** What a session needs to know about a facility. The rest of its profile belongs to the facility module. */
export const facilities = pgTable(
  'facilities',
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    /** IANA time zone, for example "America/Chicago". */
    timezone: text().notNull(),
    /** ISO 4217 code, for example "USD". */
    currency: text().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [check('facilities_currency_format', sql`${t.currency} ~ '^[A-Z]{3}$'`)],
);
