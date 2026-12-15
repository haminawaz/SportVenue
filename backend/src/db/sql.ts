import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';

/** Small pieces of SQL that several modules share. */

/** A wall-time column as the web app reads it: "2026-09-29T20:00:00". */
export const localText = (column: SQLWrapper) => sql<string>`to_char(${column}, 'YYYY-MM-DD"T"HH24:MI:SS')`;

/** An exact moment as the clock at the facility showed it. */
export const momentText = (column: SQLWrapper, timezone: string) => sql<string>`to_char(${column} at time zone ${timezone}, 'YYYY-MM-DD"T"HH24:MI:SS')`;

/** The moment a day begins at the facility. Comparing with this, instead of converting the column, lets an index help. */
export const startOfDay = (date: string, timezone: string): SQL => sql`(${date}::date::timestamp at time zone ${timezone})`;

/** Matches text anywhere in a column, in any case. The characters LIKE treats specially are matched as themselves. */
export const contains = (column: SQLWrapper, text: string): SQL => sql`${column} ilike ${`%${text.replace(/[\\%_]/g, '\\$&')}%`}`;

/** A time column as "HH:MM". */
export const hhmm = (time: string) => time.slice(0, 5);

/** Drops null fields, because the web app expects optional ones to be absent. */
export function omitNulls<T extends object>(row: T): { [K in keyof T as null extends T[K] ? never : K]: T[K] } & { [K in keyof T as null extends T[K] ? K : never]?: NonNullable<T[K]> } {
  return Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null)) as never;
}
