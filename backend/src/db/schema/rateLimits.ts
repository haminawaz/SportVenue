import { bigint, integer, pgTable, varchar } from 'drizzle-orm/pg-core';

/** Owned by rate-limiter-flexible, which fixes these columns. Defined here so migrations create it. */
export const rateLimits = pgTable('rate_limits', {
  key: varchar({ length: 255 }).primaryKey(),
  points: integer().notNull().default(0),
  /** Unix time in milliseconds. */
  expire: bigint({ mode: 'number' }),
});
