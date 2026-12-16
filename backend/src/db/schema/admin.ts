import { sql } from 'drizzle-orm';
import { boolean, check, index, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';

import { createdAt, id, moment, updatedAt } from './columns.ts';

/**
 * The one account that runs the platform. Not a user: it has no facility, and
 * owners cannot become it. `only_one` is always true and unique, so there is
 * never a second row. A trigger lets only the owner of the tables (the seed)
 * add or remove the row, so the running server cannot.
 */
export const superAdmin = pgTable(
  'super_admin',
  {
    id: id(),
    onlyOne: boolean('only_one').notNull().default(true).unique('super_admin_only_one'),
    email: text().notNull(),
    /** Argon2id, in PHC string format. Never leaves the admin auth module. */
    passwordHash: text('password_hash').notNull(),
    passwordChangedAt: moment('password_changed_at').notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check('super_admin_one_row', sql`${t.onlyOne}`), check('super_admin_email_lowercase', sql`${t.email} = lower(${t.email})`)],
);

/** Where the Super Admin is signed in. Separate from `sessions`, so one kind of session can never pass for the other. */
export const superAdminSessions = pgTable(
  'super_admin_sessions',
  {
    /** SHA-256 of the cookie's token. */
    tokenHash: text('token_hash').primaryKey(),
    adminId: uuid('admin_id')
      .notNull()
      .references(() => superAdmin.id, { onDelete: 'cascade' }),
    expiresAt: moment('expires_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('super_admin_sessions_admin_idx').on(t.adminId)],
);

/**
 * What the Super Admin did, written in the same transaction. Rows cannot be
 * changed or deleted. Names are copied, so an entry still reads well when its
 * target has been renamed.
 */
export const adminAuditLog = pgTable(
  'admin_audit_log',
  {
    id: id(),
    at: moment('at').notNull().defaultNow(),
    adminId: uuid('admin_id')
      .notNull()
      .references(() => superAdmin.id, { onDelete: 'restrict' }),
    adminEmail: text('admin_email').notNull(),
    /** One of ACTIONS in modules/admin/audit.ts. */
    action: text().notNull(),
    /** owner, subscription, plan, opportunity_rule or super_admin. */
    targetType: text('target_type').notNull(),
    /** The owner's id for an owner or their subscription. Null for what has no id. */
    targetId: uuid('target_id'),
    target: text().notNull(),
    before: jsonb(),
    after: jsonb(),
    /** For example the reason that was given. */
    details: jsonb(),
  },
  (t) => [index('admin_audit_log_at_idx').on(t.at), index('admin_audit_log_target_idx').on(t.targetId, t.at)],
);
