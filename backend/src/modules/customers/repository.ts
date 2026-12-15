import { and, asc, count, desc, eq, or, sql, type SQL } from 'drizzle-orm';

import type { Database, Transaction } from '../../db/client.ts';
import { bookings, courts, customerNotes, customers, payments } from '../../db/schema/index.ts';
import { contains, hhmm, localText, momentText, omitNulls } from '../../db/sql.ts';
import type { Owner } from '../../http/owner.ts';
import type { PageRequest } from '../../http/paging.ts';
import { addDays, todayIn } from '../../lib/localTime.ts';
import { round2 } from '../../lib/money.ts';

type Db = Database | Transaction;

const mine = (owner: Owner) => eq(customers.facilityId, owner.facilityId);

export type CustomerFilter = 'active' | 'regular' | 'balance' | 'inactive' | 'all';
export type CustomerSort = 'name' | 'recent' | 'balance' | 'spent';

/**
 * Customers with their totals, worked out in one query however many there are.
 * A balance counts bookings up to today: future games are usually paid at the venue.
 */
function customersWithTotals(db: Db, owner: Owner, onlyId?: string) {
  const tomorrow = addDays(todayIn(owner.timezone), 1);
  const booked = db
    .select({
      customerId: bookings.customerId,
      live: sql<number>`count(*) filter (where ${bookings.status} <> 'CANCELLED')`.as('live'),
      cancelled: sql<number>`count(*) filter (where ${bookings.status} = 'CANCELLED')`.as('cancelled'),
      noShows: sql<number>`count(*) filter (where ${bookings.status} = 'NO_SHOW')`.as('no_shows'),
      owed: sql<number>`sum(greatest(${bookings.total} - ${bookings.amountPaid}, 0)) filter (where ${bookings.status} <> 'CANCELLED' and ${bookings.startAt} < ${tomorrow})`.as('owed'),
      lastAt: sql<string>`max(${bookings.startAt})`.as('last_at'),
    })
    .from(bookings)
    .where(and(eq(bookings.facilityId, owner.facilityId), onlyId ? eq(bookings.customerId, onlyId) : undefined))
    .groupBy(bookings.customerId)
    .as('booked');
  const paid = db
    .select({ customerId: payments.customerId, spent: sql<number>`sum(${payments.amount})`.as('spent') })
    .from(payments)
    .where(and(eq(payments.facilityId, owner.facilityId), onlyId ? eq(payments.customerId, onlyId) : undefined))
    .groupBy(payments.customerId)
    .as('paid');

  const owed = sql<number>`coalesce(${booked.owed}, 0)`;
  const spent = sql<number>`coalesce(${paid.spent}, 0)`;
  const query = db
    .select({
      id: customers.id,
      name: customers.name,
      phone: customers.phone,
      email: customers.email,
      status: customers.status,
      isRegular: customers.isRegular,
      regularCourtId: customers.regularCourtId,
      regularCourtName: courts.name,
      regularWeekday: customers.regularWeekday,
      regularStartTime: customers.regularStartTime,
      regularDurationMinutes: customers.regularDurationMinutes,
      createdAt: momentText(customers.createdAt, owner.timezone),
      totalBookings: sql`coalesce(${booked.live}, 0)`.mapWith(Number),
      totalSpent: spent.mapWith(Number),
      outstanding: owed.mapWith(Number),
      lastBookingAt: sql<string | null>`${localText(booked.lastAt)}`,
      cancellations: sql`coalesce(${booked.cancelled}, 0)`.mapWith(Number),
      noShows: sql`coalesce(${booked.noShows}, 0)`.mapWith(Number),
      matching: sql`count(*) over ()`.mapWith(Number),
    })
    .from(customers)
    .leftJoin(booked, eq(booked.customerId, customers.id))
    .leftJoin(paid, eq(paid.customerId, customers.id))
    .leftJoin(courts, eq(courts.id, customers.regularCourtId));
  return { query, owed, spent, lastAt: booked.lastAt };
}

type Row = Awaited<ReturnType<typeof customersWithTotals>['query']>[number];

function toCustomer({ regularCourtId, regularCourtName, regularWeekday, regularStartTime, regularDurationMinutes, matching: _matching, cancellations: _c, noShows: _n, ...row }: Row) {
  const regularSlot = regularCourtId
    ? { courtId: regularCourtId, courtName: regularCourtName!, weekday: regularWeekday!, startTime: hhmm(regularStartTime!), durationMinutes: regularDurationMinutes! }
    : undefined;
  return { ...omitNulls(row), totalSpent: round2(row.totalSpent), outstanding: round2(row.outstanding), ...(regularSlot && { regularSlot }) };
}

export async function findCustomers(db: Db, owner: Owner, { q, filter, sort, page }: { q: string; filter: CustomerFilter; sort: CustomerSort; page: PageRequest }) {
  const { query, owed, spent, lastAt } = customersWithTotals(db, owner);
  const digits = q.replace(/\D/g, '');
  const search = q ? or(contains(customers.name, q), contains(customers.email, q), digits ? contains(customers.phoneDigits, digits) : undefined) : undefined;
  const filters: Record<CustomerFilter, SQL | undefined> = {
    active: eq(customers.status, 'ACTIVE'),
    regular: and(eq(customers.status, 'ACTIVE'), customers.isRegular),
    balance: sql`${owed} > 0`,
    inactive: eq(customers.status, 'INACTIVE'),
    all: undefined,
  };
  const name = [sql`lower(${customers.name})`, asc(customers.id)];
  const orders: Record<CustomerSort, SQL[]> = {
    name,
    recent: [sql`${lastAt} desc nulls last`, ...name],
    balance: [desc(owed), ...name],
    spent: [desc(spent), ...name],
  };
  const rows = await query
    .where(and(mine(owner), search, filters[filter]))
    .orderBy(...orders[sort])
    .limit(page.limit)
    .offset(page.offset);
  return { items: rows.map(toCustomer), total: rows[0]?.matching ?? 0 };
}

export async function findCustomerDetail(db: Db, owner: Owner, id: string) {
  const [row] = await customersWithTotals(db, owner, id).query.where(and(mine(owner), eq(customers.id, id)));
  const notes = await db
    .select({ id: customerNotes.id, body: customerNotes.body, createdAt: momentText(customerNotes.createdAt, owner.timezone), author: customerNotes.author })
    .from(customerNotes)
    .innerJoin(customers, eq(customers.id, customerNotes.customerId))
    .where(and(mine(owner), eq(customerNotes.customerId, id)))
    .orderBy(desc(customerNotes.createdAt), desc(customerNotes.id));
  return row ? { ...toCustomer(row), notes, cancellations: row.cancellations, noShows: row.noShows } : null;
}

export async function findCustomer(db: Db, owner: Owner, id: string) {
  const [row] = await db
    .select({ id: customers.id, name: customers.name, email: customers.email, status: customers.status })
    .from(customers)
    .where(and(mine(owner), eq(customers.id, id)));
  return row ?? null;
}

export type CustomerValues = Omit<typeof customers.$inferInsert, 'id' | 'facilityId' | 'createdAt' | 'updatedAt'>;

export async function insertCustomer(tx: Transaction, owner: Owner, values: CustomerValues) {
  const [row] = await tx
    .insert(customers)
    .values({ ...values, facilityId: owner.facilityId })
    .returning({ id: customers.id });
  return row!.id;
}

/** False when there is no such customer here. */
export async function updateCustomer(db: Db, owner: Owner, id: string, values: Partial<CustomerValues>) {
  const rows = await db
    .update(customers)
    .set(values)
    .where(and(mine(owner), eq(customers.id, id)))
    .returning({ id: customers.id });
  return rows.length > 0;
}

export async function deleteCustomer(tx: Transaction, owner: Owner, id: string) {
  await tx.delete(customers).where(and(mine(owner), eq(customers.id, id)));
}

export async function countBookings(db: Db, owner: Owner, customerId: string) {
  const [row] = await db
    .select({ n: count() })
    .from(bookings)
    .where(and(eq(bookings.facilityId, owner.facilityId), eq(bookings.customerId, customerId)));
  return row!.n;
}

/** For a customer already known to be this facility's. */
export async function insertNote(db: Db, owner: Owner, customerId: string, body: string) {
  await db.insert(customerNotes).values({ customerId, body, author: owner.name });
}

export async function deleteNote(db: Db, customerId: string, noteId: string) {
  await db.delete(customerNotes).where(and(eq(customerNotes.customerId, customerId), eq(customerNotes.id, noteId)));
}
