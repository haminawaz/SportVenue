import { pgEnum, pgTable, text } from 'drizzle-orm/pg-core';

import { createdAt, id } from './columns.ts';

export const leadIntent = pgEnum('lead_intent', ['demo', 'quote']);

/** "Book a demo" and "Get a quote" requests from the website. "Get started" creates an account instead. */
export const leads = pgTable('leads', {
  id: id(),
  intent: leadIntent().notNull(),
  name: text().notNull(),
  facilityName: text('facility_name').notNull(),
  city: text().notNull(),
  phone: text().notNull(),
  email: text().notNull(),
  courts: text().notNull(),
  note: text(),
  createdAt: createdAt(),
});
