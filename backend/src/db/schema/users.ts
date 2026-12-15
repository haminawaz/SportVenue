import { sql } from 'drizzle-orm';
import { check, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { facilities } from './facilities.ts';

export const userRole = pgEnum('user_role', ['OWNER']);
export const userStatus = pgEnum('user_status', ['ACTIVE', 'DISABLED']);

export const users = pgTable(
  'users',
  {
    id: uuid().primaryKey().defaultRandom(),
    /** Unique: one owner account runs each facility. */
    facilityId: uuid('facility_id')
      .notNull()
      .unique()
      .references(() => facilities.id, { onDelete: 'restrict' }),
    email: text().notNull().unique(),
    /** Argon2id, in PHC string format. Never leaves the auth module. */
    passwordHash: text('password_hash').notNull(),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    phone: text(),
    role: userRole().notNull().default('OWNER'),
    status: userStatus().notNull().default('ACTIVE'),
    /** Null until the owner proves they can read this inbox. */
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  // With this, the unique constraint also stops "Jo@x.com" and "jo@x.com" from being two accounts.
  (t) => [check('users_email_lowercase', sql`${t.email} = lower(${t.email})`)],
);

export type UserRole = (typeof userRole.enumValues)[number];
