import { and, asc, count, desc, eq, sql, sum } from 'drizzle-orm';

import type { Database, Transaction } from '../../db/client.ts';
import { bookings, courts, customers, payments } from '../../db/schema/index.ts';
import { localText, momentText, omitNulls, startOfDay } from '../../db/sql.ts';
import type { Owner } from '../../http/owner.ts';
import type { PageRequest } from '../../http/paging.ts';
import { addDays, daysBetween, dateOf, todayIn } from '../../lib/localTime.ts';
import { round2 } from '../../lib/money.ts';
import { isUnpaid, netPaid, owed } from '../bookings/repository.ts';

type Db = Database | Transaction;

const mine = (owner: Owner) => eq(payments.facilityId, owner.facilityId);

const select = (db: Db, owner: Owner) =>
  db
    .select({
      id: payments.id,
      bookingId: payments.bookingId,
      bookingReference: bookings.reference,
      // What has happened to this booking's money since, so a payment is never read on its own.
      bookingRefunded: bookings.amountRefunded,
      bookingCredited: bookings.amountCredited,
      bookingRefundDue: bookings.refundDue,
      customerId: payments.customerId,
      customerName: customers.name,
      amount: payments.amount,
      method: payments.method,
      receivedAt: momentText(payments.receivedAt, owner.timezone),
      note: payments.note,
      recordedBy: payments.recordedBy,
    })
    .from(payments)
    .innerJoin(bookings, eq(bookings.id, payments.bookingId))
    .innerJoin(customers, eq(customers.id, payments.customerId));

/** `from` and `to` are days at the facility, both included. */
export type PaymentFilters = { customerId?: string; bookingId?: string; from?: string; to?: string };

const matching = (owner: Owner, { customerId, bookingId, from, to }: PaymentFilters) =>
  and(
    mine(owner),
    customerId ? eq(payments.customerId, customerId) : undefined,
    bookingId ? eq(payments.bookingId, bookingId) : undefined,
    from ? sql`${payments.receivedAt} >= ${startOfDay(from, owner.timezone)}` : undefined,
    to ? sql`${payments.receivedAt} < ${startOfDay(addDays(to, 1), owner.timezone)}` : undefined,
  );

/** Newest first. Without a page, all of them: only for one booking. */
export async function findPayments(db: Db, owner: Owner, filters: PaymentFilters, page?: PageRequest) {
  const query = select(db, owner).where(matching(owner, filters)).orderBy(desc(payments.receivedAt), desc(payments.id)).$dynamic();
  const rows = await (page ? query.limit(page.limit).offset(page.offset) : query);
  return rows.map(omitNulls);
}

/** How many match, and how much money came in. A payment with credit brings none: that money was counted when it was first paid. */
export async function totalPayments(db: Database, owner: Owner, filters: PaymentFilters) {
  const [row] = await db
    .select({ n: count(), amount: sql<string | null>`sum(${payments.amount}) filter (where ${payments.method} <> 'CREDIT')` })
    .from(payments)
    .where(matching(owner, filters));
  return { total: row!.n, amount: round2(Number(row!.amount ?? 0)) };
}

export async function findPayment(db: Db, owner: Owner, id: string) {
  const [row] = await select(db, owner).where(and(mine(owner), eq(payments.id, id)));
  return row ? omitNulls(row) : null;
}

export async function insertPayment(tx: Transaction, owner: Owner, values: Pick<typeof payments.$inferInsert, 'bookingId' | 'customerId' | 'amount' | 'method' | 'note'>) {
  const [row] = await tx
    .insert(payments)
    .values({ ...values, facilityId: owner.facilityId, recordedBy: owner.name })
    .returning({ id: payments.id });
  return row!.id;
}

/** Money owed for games up to today. Later games are usually paid at the venue, so they are not overdue. */
const unpaid = (owner: Owner, customerId?: string) =>
  and(
    eq(bookings.facilityId, owner.facilityId),
    isUnpaid,
    sql`${bookings.startAt} < ${addDays(todayIn(owner.timezone), 1)}`,
    customerId ? eq(bookings.customerId, customerId) : undefined,
  );

export async function findOutstanding(db: Database, owner: Owner, { sort, customerId }: { sort: 'amount' | 'oldest'; customerId?: string }, { offset, limit }: PageRequest) {
  const today = todayIn(owner.timezone);
  const [rows, [totals]] = await Promise.all([
    db
      .select({
        id: bookings.id,
        reference: bookings.reference,
        customerId: bookings.customerId,
        customerName: customers.name,
        courtName: courts.name,
        startAt: localText(bookings.startAt),
        endAt: localText(bookings.endAt),
        total: bookings.total,
        paid: netPaid.mapWith(Number),
        outstanding: owed.mapWith(Number),
      })
      .from(bookings)
      .innerJoin(customers, eq(customers.id, bookings.customerId))
      .innerJoin(courts, eq(courts.id, bookings.courtId))
      .where(unpaid(owner, customerId))
      .orderBy(...(sort === 'oldest' ? [sql`${bookings.startAt}::date`] : [desc(owed)]), asc(bookings.startAt), asc(bookings.id))
      .limit(limit)
      .offset(offset),
    db
      .select({ n: count(), amount: sum(owed) })
      .from(bookings)
      .where(unpaid(owner, customerId)),
  ]);
  return {
    items: rows.map((b) => ({ ...b, paymentStatus: b.paid > 0 ? ('PARTIALLY_PAID' as const) : ('UNPAID' as const), daysOverdue: Math.max(0, daysBetween(dateOf(b.startAt), today)) })),
    total: totals!.n,
    totalAmount: round2(Number(totals!.amount ?? 0)),
  };
}
