import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';

import type { Database, Transaction } from '../../db/client.ts';
import { bookings, creditUses, customerCredits, payments } from '../../db/schema/index.ts';
import { momentText } from '../../db/sql.ts';
import type { Owner } from '../../http/owner.ts';

type Db = Database | Transaction;

const ofCustomer = (owner: Owner, customerId: string) => and(eq(customerCredits.facilityId, owner.facilityId), eq(customerCredits.customerId, customerId));

/** What a customer still has at this facility. */
export async function findBalance(db: Db, owner: Owner, customerId: string) {
  const [row] = await db
    .select({ balance: sql<number>`coalesce(sum(${customerCredits.remaining}), 0)::float8` })
    .from(customerCredits)
    .where(ofCustomer(owner, customerId));
  return row!.balance;
}

/** Credit that is not used up, the oldest first. Held until the transaction ends, so the same credit is never spent twice. */
export async function lockOpenCredits(tx: Transaction, owner: Owner, customerId: string) {
  return tx
    .select({ id: customerCredits.id, remaining: customerCredits.remaining })
    .from(customerCredits)
    .where(and(ofCustomer(owner, customerId), sql`${customerCredits.used} < ${customerCredits.amount}`))
    .orderBy(asc(customerCredits.at), asc(customerCredits.id))
    .for('update');
}

export async function insertCredit(tx: Transaction, owner: Owner, values: Pick<typeof customerCredits.$inferInsert, 'customerId' | 'bookingId' | 'adjustmentId' | 'amount'>) {
  await tx.insert(customerCredits).values({ ...values, facilityId: owner.facilityId, recordedBy: owner.name });
}

/** A trigger takes each amount off its credit. */
export async function insertUses(tx: Transaction, owner: Owner, customerId: string, paymentId: string, uses: { creditId: string; amount: number }[]) {
  await tx.insert(creditUses).values(uses.map((use) => ({ ...use, paymentId, customerId, facilityId: owner.facilityId })));
}

/** Each credit with the booking it came from and what it paid for. Newest first. */
export async function findCredits(db: Db, owner: Owner, customerId: string) {
  const credits = await db
    .select({
      id: customerCredits.id,
      amount: customerCredits.amount,
      used: customerCredits.used,
      remaining: customerCredits.remaining,
      bookingId: customerCredits.bookingId,
      bookingReference: bookings.reference,
      at: momentText(customerCredits.at, owner.timezone),
      recordedBy: customerCredits.recordedBy,
    })
    .from(customerCredits)
    .innerJoin(bookings, eq(bookings.id, customerCredits.bookingId))
    .where(ofCustomer(owner, customerId))
    .orderBy(desc(customerCredits.at), desc(customerCredits.id));
  if (credits.length === 0) return [];
  const uses = await db
    .select({ creditId: creditUses.creditId, paymentId: creditUses.paymentId, bookingId: payments.bookingId, bookingReference: bookings.reference, amount: creditUses.amount, at: momentText(creditUses.at, owner.timezone) })
    .from(creditUses)
    .innerJoin(payments, eq(payments.id, creditUses.paymentId))
    .innerJoin(bookings, eq(bookings.id, payments.bookingId))
    .where(
      and(
        eq(creditUses.facilityId, owner.facilityId),
        inArray(
          creditUses.creditId,
          credits.map((credit) => credit.id),
        ),
      ),
    )
    .orderBy(desc(creditUses.at), desc(creditUses.id));
  return credits.map((credit) => ({ ...credit, uses: uses.filter((use) => use.creditId === credit.id).map(({ creditId: _creditId, ...use }) => use) }));
}

/** Where the money of a payment with credit first came from. */
export function findSources(db: Db, owner: Owner, paymentId: string) {
  return db
    .select({ bookingId: customerCredits.bookingId, bookingReference: bookings.reference, amount: creditUses.amount })
    .from(creditUses)
    .innerJoin(customerCredits, eq(customerCredits.id, creditUses.creditId))
    .innerJoin(bookings, eq(bookings.id, customerCredits.bookingId))
    .where(and(eq(creditUses.facilityId, owner.facilityId), eq(creditUses.paymentId, paymentId)))
    .orderBy(asc(customerCredits.at), asc(customerCredits.id));
}
