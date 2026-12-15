import { numeric, timestamp, uuid } from 'drizzle-orm/pg-core';

/** Columns many tables share, so they are always defined the same way. */

export const id = () => uuid().primaryKey().defaultRandom();

/** An exact moment. Shown to owners in their facility's time zone. */
export const moment = (name: string) => timestamp(name, { withTimezone: true });

export const createdAt = () => moment('created_at').notNull().defaultNow();

export const updatedAt = () =>
  moment('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

/**
 * A time on the facility's own clock, such as when a booking starts. It has no
 * zone on purpose: 8 PM stays 8 PM if the facility's time zone is corrected.
 */
export const wallTime = (name: string) => timestamp(name, { mode: 'string', precision: 0 });

/** An exact amount in the facility's currency, with two decimals. */
export const money = (name: string) => numeric(name, { precision: 12, scale: 2, mode: 'number' });
