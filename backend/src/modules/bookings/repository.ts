import { and, asc, count, desc, eq, inArray, ne, or, sql } from 'drizzle-orm';

import type { Database, Transaction } from '../../db/client.ts';
import { bookingEvents, bookings, courts, customers, facilities } from '../../db/schema/index.ts';
import { contains, localText, momentText, omitNulls } from '../../db/sql.ts';
import type { Owner } from '../../http/owner.ts';
import type { PageRequest } from '../../http/paging.ts';
import { addDays } from '../../lib/localTime.ts';
import { round2 } from '../../lib/money.ts';

type Db = Database | Transaction;

export type BookingStatus = (typeof bookings.status.enumValues)[number];
export type EventType = (typeof bookingEvents.type.enumValues)[number];

const mine = (owner: Owner) => eq(bookings.facilityId, owner.facilityId);

const columns = (owner: Owner) => ({
  id: bookings.id,
  reference: bookings.reference,
  courtId: bookings.courtId,
  courtName: courts.name,
  customerId: bookings.customerId,
  customerName: customers.name,
  customerPhone: customers.phone,
  startAt: localText(bookings.startAt),
  endAt: localText(bookings.endAt),
  status: bookings.status,
  price: bookings.price,
  discountAmount: bookings.discountAmount,
  discountName: bookings.discountName,
  total: bookings.total,
  paid: bookings.amountPaid,
  refunded: bookings.refunded,
  notes: bookings.notes,
  cancelReason: bookings.cancelReason,
  createdAt: momentText(bookings.createdAt, owner.timezone),
});

const select = (db: Db, owner: Owner) =>
  db.select(columns(owner)).from(bookings).innerJoin(courts, eq(courts.id, bookings.courtId)).innerJoin(customers, eq(customers.id, bookings.customerId));

type Money = { status: BookingStatus; total: number; paid: number; refunded: boolean };

/** A cancelled booking owes nothing. */
export const owedOn = ({ status, total, paid }: Pick<Money, 'status' | 'total' | 'paid'>) => (status === 'CANCELLED' ? 0 : round2(Math.max(0, total - paid)));

export function paymentStatusOf(b: Money) {
  if (b.status === 'CANCELLED' && b.refunded && b.paid > 0) return 'REFUNDED';
  if (b.paid <= 0) return 'UNPAID';
  return owedOn(b) > 0 ? 'PARTIALLY_PAID' : 'PAID';
}

type Row = Awaited<ReturnType<typeof select>>[number];
const toBooking = ({ refunded, ...row }: Row) => ({ ...omitNulls(row), outstanding: owedOn(row), paymentStatus: paymentStatusOf({ ...row, refunded }) });

export type BookingFilters = { from?: string; to?: string; courtId?: string; customerId?: string; statuses?: BookingStatus[]; q?: string; order: 'asc' | 'desc' };

export async function findBookings(db: Database, owner: Owner, { from, to, courtId, customerId, statuses, q, order }: BookingFilters, { offset, limit }: PageRequest) {
  const where = and(
    mine(owner),
    from ? sql`${bookings.startAt} >= ${from}` : undefined,
    to ? sql`${bookings.startAt} < ${addDays(to, 1)}` : undefined,
    courtId ? eq(bookings.courtId, courtId) : undefined,
    customerId ? eq(bookings.customerId, customerId) : undefined,
    statuses ? inArray(bookings.status, statuses) : undefined,
    q ? or(contains(customers.name, q), contains(bookings.reference, q)) : undefined,
  );
  const direction = order === 'desc' ? desc : asc;
  const [rows, [total]] = await Promise.all([
    select(db, owner).where(where).orderBy(direction(bookings.startAt), direction(bookings.createdAt), asc(bookings.id)).limit(limit).offset(offset),
    db.select({ n: count() }).from(bookings).innerJoin(customers, eq(customers.id, bookings.customerId)).where(where),
  ]);
  return { items: rows.map(toBooking), total: total!.n };
}

export async function findBooking(db: Db, owner: Owner, id: string) {
  const [row] = await select(db, owner).where(and(mine(owner), eq(bookings.id, id)));
  return row ? toBooking(row) : null;
}

export async function findEvents(db: Db, owner: Owner, bookingId: string) {
  return db
    .select({ id: bookingEvents.id, at: momentText(bookingEvents.at, owner.timezone), type: bookingEvents.type, description: bookingEvents.description, actor: bookingEvents.actor })
    .from(bookingEvents)
    .innerJoin(bookings, eq(bookings.id, bookingEvents.bookingId))
    .where(and(mine(owner), eq(bookingEvents.bookingId, bookingId)))
    .orderBy(desc(bookingEvents.at), desc(bookingEvents.id));
}

/** Holds the booking until the transaction ends, so two changes to it (or two payments) take turns. */
export async function lockBooking(tx: Transaction, owner: Owner, id: string) {
  const [row] = await tx
    .select({
      id: bookings.id,
      reference: bookings.reference,
      courtId: bookings.courtId,
      customerId: bookings.customerId,
      startAt: localText(bookings.startAt),
      status: bookings.status,
      discountId: bookings.discountId,
      discountAmount: bookings.discountAmount,
      total: bookings.total,
      paid: bookings.amountPaid,
      notes: bookings.notes,
    })
    .from(bookings)
    .where(and(mine(owner), eq(bookings.id, id)))
    .for('update');
  return row ?? null;
}

/** Another booking that holds any part of this time on this court. */
export async function findClash(tx: Transaction, owner: Owner, { courtId, startAt, endAt }: { courtId: string; startAt: string; endAt: string }, ignoreId?: string) {
  const [row] = await tx
    .select({ startAt: localText(bookings.startAt), endAt: localText(bookings.endAt) })
    .from(bookings)
    .where(
      and(
        mine(owner),
        eq(bookings.courtId, courtId),
        ne(bookings.status, 'CANCELLED'),
        sql`${bookings.startAt} < ${endAt}`,
        sql`${bookings.endAt} > ${startAt}`,
        ignoreId ? ne(bookings.id, ignoreId) : undefined,
      ),
    )
    .orderBy(asc(bookings.startAt))
    .limit(1);
  return row ?? null;
}

/** "Riverside Padel Club" becomes "RPC". */
export function referencePrefix(facilityName: string) {
  const initials = facilityName
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .match(/(?<![A-Z0-9])[A-Z]/g);
  return initials?.slice(0, 3).join('') ?? 'BK';
}

/** Takes the facility's next booking number. The row stays locked until the booking is saved, so no number is used twice. */
export async function takeReference(tx: Transaction, owner: Owner) {
  const [row] = await tx
    .update(facilities)
    .set({ nextBookingNumber: sql`${facilities.nextBookingNumber} + 1`, updatedAt: sql`${facilities.updatedAt}` })
    .where(eq(facilities.id, owner.facilityId))
    .returning({ name: facilities.name, next: facilities.nextBookingNumber });
  return `${referencePrefix(row!.name)}-${row!.next - 1}`;
}

type BookingInsert = typeof bookings.$inferInsert;

export async function insertBooking(tx: Transaction, owner: Owner, values: Omit<BookingInsert, 'id' | 'facilityId'>) {
  const [row] = await tx
    .insert(bookings)
    .values({ ...values, facilityId: owner.facilityId })
    .returning({ id: bookings.id });
  return row!.id;
}

export async function updateBooking(tx: Transaction, owner: Owner, id: string, values: Partial<Omit<BookingInsert, 'id' | 'facilityId'>>) {
  await tx
    .update(bookings)
    .set(values)
    .where(and(mine(owner), eq(bookings.id, id)));
}

/** Call it in the transaction that saves the payment, so the two can never disagree. */
export async function addPaid(tx: Transaction, owner: Owner, id: string, amount: number) {
  await tx
    .update(bookings)
    .set({ amountPaid: sql`${bookings.amountPaid} + ${amount}` })
    .where(and(mine(owner), eq(bookings.id, id)));
}

/** For a booking already known to be this facility's. */
export async function addEvent(tx: Transaction, owner: Owner, bookingId: string, type: EventType, description: string) {
  await tx.insert(bookingEvents).values({ bookingId, type, description, actor: owner.name });
}
