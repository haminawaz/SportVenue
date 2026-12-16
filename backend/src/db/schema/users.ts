import { sql } from 'drizzle-orm';
import { check, pgEnum, pgTable, text, uuid } from 'drizzle-orm/pg-core';

import { createdAt, id, moment, updatedAt } from './columns.ts';
import { facilities } from './facilities.ts';

export const userRole = pgEnum('user_role', ['OWNER']);
/**
 * PENDING: signed up and waiting for approval. They have no password yet.
 * ACTIVE: approved, and can sign in. DISABLED: was approved, and is switched off
 * by the Super Admin: the panel calls it "Suspended", and it is what "inactive"
 * means here. REJECTED: was not approved. This is about the account only. What a
 * facility pays for is in `subscriptions`, and neither changes the other.
 */
export const userStatus = pgEnum('user_status', ['PENDING', 'ACTIVE', 'DISABLED', 'REJECTED']);

export const users = pgTable(
  'users',
  {
    id: id(),
    /** Unique: one owner account runs each facility. */
    facilityId: uuid('facility_id')
      .notNull()
      .unique()
      .references(() => facilities.id, { onDelete: 'restrict' }),
    email: text().notNull().unique(),
    /** A new address the owner asked for. It replaces `email` once they open the link sent to it. */
    pendingEmail: text('pending_email'),
    /** Argon2id, in PHC string format. Null until the owner sets one from an emailed link. Never leaves the auth module. */
    passwordHash: text('password_hash'),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    phone: text(),
    role: userRole().notNull().default('OWNER'),
    /** Has no default, so no account becomes active by accident. */
    status: userStatus().notNull(),
    /** Null until the owner proves they can read this inbox. */
    emailVerifiedAt: moment('email_verified_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  // With these, the unique constraint also stops "Jo@x.com" and "jo@x.com" from being two accounts.
  (t) => [
    check('users_email_lowercase', sql`${t.email} = lower(${t.email})`),
    check('users_pending_email_lowercase', sql`${t.pendingEmail} = lower(${t.pendingEmail})`),
  ],
);

export type UserRole = (typeof userRole.enumValues)[number];
