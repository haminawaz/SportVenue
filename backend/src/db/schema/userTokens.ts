import { pgEnum, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { users } from './users.ts';

export const userTokenPurpose = pgEnum('user_token_purpose', ['EMAIL_VERIFICATION', 'PASSWORD_RESET']);

/** One emailed link per purpose per user; used links stay to tell "already used" from "not valid". */
export const userTokens = pgTable(
  'user_tokens',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: userTokenPurpose().notNull(),
    /** SHA-256 of the token in the link. */
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.purpose] })],
);

export type UserTokenPurpose = (typeof userTokenPurpose.enumValues)[number];
