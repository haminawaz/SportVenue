import { and, asc, desc, eq, sql } from 'drizzle-orm';

import type { Database } from '../../db/client.ts';
import { bookings, courts, customers } from '../../db/schema/index.ts';
import { startOfDay } from '../../db/sql.ts';
import type { Owner } from '../../http/owner.ts';
import { addDays, todayIn } from '../../lib/localTime.ts';

/**
 * The sums behind the report. PostgreSQL does the adding up, so a busy year
 * costs a few hundred short rows instead of every booking.
 */

export type Period = { startDate: string; endDate: string };

const live = sql`${bookings.status} <> 'CANCELLED'`;

const during = (owner: Owner, { startDate, endDate }: Period) =>
  and(eq(bookings.facilityId, owner.facilityId), sql`${bookings.startAt} >= ${startDate}`, sql`${bookings.startAt} < ${addDays(endDate, 1)}`);

/** One row for each day and court that has bookings. */
export async function sumByDayAndCourt(db: Database, owner: Owner, period: Period) {
  return db
    .select({
      day: sql<string>`${bookings.startAt}::date::text`,
      courtId: bookings.courtId,
      count: sql<number>`(count(*) filter (where ${live}))::int`,
      revenue: sql<number>`coalesce(sum(${bookings.total}) filter (where ${live}), 0)::float8`,
      minutes: sql<number>`coalesce(sum(extract(epoch from ${bookings.endAt} - ${bookings.startAt}) / 60) filter (where ${live}), 0)::float8`,
      cancelled: sql<number>`(count(*) filter (where not ${live}))::int`,
      noShows: sql<number>`(count(*) filter (where ${bookings.status} = 'NO_SHOW'))::int`,
    })
    .from(bookings)
    .where(during(owner, period))
    .groupBy(sql`1`, bookings.courtId);
}

/** How often each stretch of the week was booked, for example Fridays from 18:00 to 19:00. */
export async function countByTimeOfWeek(db: Database, owner: Owner, period: Period) {
  return db
    .select({
      weekday: sql<number>`extract(dow from ${bookings.startAt})::int`,
      start: sql<number>`(extract(epoch from ${bookings.startAt}::time) / 60)::int`,
      end: sql<number>`(extract(epoch from ${bookings.endAt}::time) / 60)::int`,
      count: sql<number>`count(*)::int`,
    })
    .from(bookings)
    .where(and(during(owner, period), live))
    .groupBy(sql`1`, sql`2`, sql`3`);
}

export async function countCancelReasons(db: Database, owner: Owner, period: Period) {
  return db
    .select({ reason: sql<string>`coalesce(${bookings.cancelReason}, 'No reason given')`, count: sql<number>`count(*)::int` })
    .from(bookings)
    .where(and(during(owner, period), eq(bookings.status, 'CANCELLED')))
    .groupBy(sql`1`)
    .orderBy(sql`2 desc`, sql`1`);
}

/** The customers who spent most, with how many played at all and how many of those joined in this period. */
export async function topCustomers(db: Database, owner: Owner, period: Period, limit: number) {
  const joined = sql`(${customers.createdAt} >= ${startOfDay(period.startDate, owner.timezone)} and ${customers.createdAt} < ${startOfDay(addDays(period.endDate, 1), owner.timezone)})`;
  const rows = await db
    .select({
      customerId: customers.id,
      name: customers.name,
      spent: sql<number>`sum(${bookings.total})::float8`,
      bookings: sql<number>`count(*)::int`,
      active: sql<number>`(count(*) over ())::int`,
      joined: sql<number>`(count(*) filter (where ${joined}) over ())::int`,
    })
    .from(bookings)
    .innerJoin(customers, eq(customers.id, bookings.customerId))
    .where(and(during(owner, period), live))
    .groupBy(customers.id)
    .orderBy(desc(sql`sum(${bookings.total})`), asc(customers.name), asc(customers.id))
    .limit(limit);
  return { top: rows.map(({ active: _a, joined: _j, ...row }) => row), active: rows[0]?.active ?? 0, joined: rows[0]?.joined ?? 0 };
}

/** What is owed today, by how long ago the game was. Not tied to the period. */
export async function sumOwedByAge(db: Database, owner: Owner) {
  const today = todayIn(owner.timezone);
  const age = sql`(${today}::date - ${bookings.startAt}::date)`;
  return db
    .select({
      bucket: sql<'week' | 'month' | 'older'>`case when ${age} <= 7 then 'week' when ${age} <= 30 then 'month' else 'older' end`,
      amount: sql<number>`sum(${bookings.total} - ${bookings.amountPaid})::float8`,
      count: sql<number>`count(*)::int`,
    })
    .from(bookings)
    .where(and(eq(bookings.facilityId, owner.facilityId), sql`${live} and ${bookings.amountPaid} < ${bookings.total}`, sql`${bookings.startAt} < ${addDays(today, 1)}`))
    .groupBy(sql`1`);
}

export async function findCourts(db: Database, owner: Owner) {
  return db.select({ id: courts.id, name: courts.name, status: courts.status }).from(courts).where(eq(courts.facilityId, owner.facilityId)).orderBy(asc(courts.createdAt), asc(courts.id));
}
