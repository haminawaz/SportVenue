import { and, asc, count, eq, inArray, sql } from 'drizzle-orm';

import type { Database, Transaction } from '../../db/client.ts';
import { bookings, courts, customers } from '../../db/schema/index.ts';
import { localText, momentText } from '../../db/sql.ts';
import type { Owner } from '../../http/owner.ts';
import { addDays, dateOf } from '../../lib/localTime.ts';

type Db = Database | Transaction;

const mine = (owner: Owner) => eq(courts.facilityId, owner.facilityId);

export type CourtStatus = (typeof courts.status.enumValues)[number];

const columns = (owner: Owner) => ({
  id: courts.id,
  name: courts.name,
  sport: courts.sport,
  surface: courts.surface,
  indoor: courts.indoor,
  status: courts.status,
  hourlyRate: courts.hourlyRate,
  slotMinutes: courts.slotMinutes,
  notes: courts.notes,
  createdAt: momentText(courts.createdAt, owner.timezone),
});

export async function findCourt(db: Db, owner: Owner, id: string) {
  const [court] = await db
    .select(columns(owner))
    .from(courts)
    .where(and(mine(owner), eq(courts.id, id)));
  return court ?? null;
}

export type Court = NonNullable<Awaited<ReturnType<typeof findCourt>>>;

/** With today's booked minutes, upcoming games and 30-day revenue. `now` is the facility's clock. */
export async function findCourtsWithStats(db: Db, owner: Owner, now: string, filter: { id?: string; statuses?: CourtStatus[] }) {
  const today = dateOf(now);
  const tomorrow = addDays(today, 1);
  const monthAgo = addDays(today, -29);
  const stats = db
    .select({
      courtId: bookings.courtId,
      minutesToday: sql<number>`coalesce(sum(extract(epoch from ${bookings.endAt} - ${bookings.startAt}) / 60) filter (where ${bookings.startAt} >= ${today} and ${bookings.startAt} < ${tomorrow}), 0)::float8`.as('minutes_today'),
      upcoming: sql<number>`(count(*) filter (where ${bookings.startAt} > ${now}))::int`.as('upcoming'),
      revenue30d: sql<number>`coalesce(sum(${bookings.total}) filter (where ${bookings.startAt} < ${tomorrow}), 0)::float8`.as('revenue_30d'),
    })
    .from(bookings)
    .where(and(eq(bookings.facilityId, owner.facilityId), sql`${bookings.status} <> 'CANCELLED'`, sql`${bookings.startAt} >= ${monthAgo}`))
    .groupBy(bookings.courtId)
    .as('stats');

  return db
    .select({ ...columns(owner), minutesToday: sql<number>`coalesce(${stats.minutesToday}, 0)`, upcoming: sql<number>`coalesce(${stats.upcoming}, 0)`, revenue30d: sql<number>`coalesce(${stats.revenue30d}, 0)` })
    .from(courts)
    .leftJoin(stats, eq(stats.courtId, courts.id))
    .where(and(mine(owner), filter.id ? eq(courts.id, filter.id) : undefined, filter.statuses ? inArray(courts.status, filter.statuses) : undefined))
    .orderBy(asc(courts.createdAt), asc(courts.id));
}

export type CourtValues = Pick<Court, 'name' | 'sport' | 'surface' | 'indoor' | 'status' | 'hourlyRate' | 'slotMinutes' | 'notes'>;

export async function insertCourt(tx: Transaction, owner: Owner, values: CourtValues) {
  const [row] = await tx
    .insert(courts)
    .values({ ...values, facilityId: owner.facilityId })
    .returning({ id: courts.id });
  return row!.id;
}

export async function updateCourt(tx: Transaction, owner: Owner, id: string, values: CourtValues) {
  await tx
    .update(courts)
    .set(values)
    .where(and(mine(owner), eq(courts.id, id)));
}

/** Its time-based rates go with it. Customers who usually play there lose that usual slot. */
export async function deleteCourt(tx: Transaction, owner: Owner, id: string) {
  await tx
    .update(customers)
    .set({ regularCourtId: null, regularWeekday: null, regularStartTime: null, regularDurationMinutes: null })
    .where(and(eq(customers.facilityId, owner.facilityId), eq(customers.regularCourtId, id)));
  await tx.delete(courts).where(and(mine(owner), eq(courts.id, id)));
}

export async function countCourts(db: Db, owner: Owner) {
  const [row] = await db.select({ n: count() }).from(courts).where(mine(owner));
  return row!.n;
}

export async function countBookings(db: Db, owner: Owner, courtId: string) {
  const [row] = await db
    .select({ n: count() })
    .from(bookings)
    .where(and(eq(bookings.facilityId, owner.facilityId), eq(bookings.courtId, courtId)));
  return row!.n;
}

/** The court's bookings on a day that hold their slot. */
/** Every court of the facility, in the order of the courts list. */
export async function findCourts(db: Db, owner: Owner) {
  return db.select(columns(owner)).from(courts).where(mine(owner)).orderBy(asc(courts.createdAt), asc(courts.id));
}

/** Without a court: the bookings of every court that day. */
export async function findBooked(db: Db, owner: Owner, date: string, courtId?: string) {
  return db
    .select({ id: bookings.id, courtId: bookings.courtId, startAt: localText(bookings.startAt), endAt: localText(bookings.endAt), customerName: customers.name })
    .from(bookings)
    .innerJoin(customers, eq(customers.id, bookings.customerId))
    .where(
      and(
        eq(bookings.facilityId, owner.facilityId),
        courtId ? eq(bookings.courtId, courtId) : undefined,
        sql`${bookings.status} <> 'CANCELLED'`,
        sql`${bookings.startAt} >= ${date}`,
        sql`${bookings.startAt} < ${addDays(date, 1)}`,
      ),
    )
    .orderBy(asc(bookings.startAt));
}
