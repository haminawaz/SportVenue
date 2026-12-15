import { and, desc, eq, gt, inArray, or, sql } from 'drizzle-orm';

import type { Database, Transaction } from '../../db/client.ts';
import { bookings, courts, customers, opportunities, type RecommendedAction } from '../../db/schema/index.ts';
import { localText, momentText, omitNulls } from '../../db/sql.ts';
import type { Owner } from '../../http/owner.ts';

type Db = Database | Transaction;

export type OpportunityStatus = (typeof opportunities.status.enumValues)[number];
export type OpportunityType = (typeof opportunities.type.enumValues)[number];

const mine = (owner: Pick<Owner, 'facilityId'>) => eq(opportunities.facilityId, owner.facilityId);
const isOpen = inArray(opportunities.status, ['OPEN', 'IN_PROGRESS']);

async function select(db: Db, owner: Owner, where?: ReturnType<typeof and>) {
  const rows = await db
    .select({
      id: opportunities.id,
      type: opportunities.type,
      status: opportunities.status,
      title: opportunities.title,
      description: opportunities.description,
      courtId: opportunities.courtId,
      courtName: courts.name,
      bookingId: opportunities.bookingId,
      bookingReference: bookings.reference,
      customerId: opportunities.customerId,
      customerName: customers.name,
      startAt: sql<string | null>`${localText(opportunities.startAt)}`,
      endAt: sql<string | null>`${localText(opportunities.endAt)}`,
      recommendedAction: opportunities.recommendedAction,
      potentialRevenue: opportunities.potentialRevenue,
      createdAt: momentText(opportunities.createdAt, owner.timezone),
      closedAt: sql<string | null>`${momentText(opportunities.closedAt, owner.timezone)}`,
      closedBy: opportunities.closedBy,
      closedNote: opportunities.closedNote,
    })
    .from(opportunities)
    .leftJoin(courts, eq(courts.id, opportunities.courtId))
    .leftJoin(bookings, eq(bookings.id, opportunities.bookingId))
    .leftJoin(customers, eq(customers.id, opportunities.customerId))
    .where(and(mine(owner), where))
    .orderBy(desc(opportunities.createdAt), desc(opportunities.id));
  return rows.map(({ closedAt, closedBy, closedNote, ...row }) => ({
    ...omitNulls(row),
    ...(closedAt && { resolution: { outcome: row.status === 'RESOLVED' ? 'ACTIONED' : 'DISMISSED', note: closedNote ?? undefined, at: closedAt, by: closedBy! } }),
  }));
}

export const findOpportunities = (db: Db, owner: Owner, statuses?: OpportunityStatus[]) => select(db, owner, statuses && inArray(opportunities.status, statuses));

export const findOpportunity = async (db: Db, owner: Owner, id: string) => (await select(db, owner, eq(opportunities.id, id)))[0] ?? null;

export async function lockStatus(tx: Transaction, owner: Owner, id: string) {
  const [row] = await tx
    .select({ status: opportunities.status })
    .from(opportunities)
    .where(and(mine(owner), eq(opportunities.id, id)))
    .for('update');
  return row?.status ?? null;
}

export async function setStatus(tx: Transaction, owner: Owner, id: string, status: OpportunityStatus, note: string | null) {
  const closed = status === 'RESOLVED' || status === 'DISMISSED';
  await tx
    .update(opportunities)
    .set({ status, closedAt: closed ? new Date() : null, closedBy: closed ? owner.name : null, closedNote: closed ? note : null })
    .where(and(mine(owner), eq(opportunities.id, id)));
}

/** Something happened to a booking that settles what was raised about it. */
export async function closeForBooking(tx: Transaction, owner: Owner, bookingId: string, note: string, types: OpportunityType[] = ['OUTSTANDING_PAYMENT', 'CANCELLATION_RISK']) {
  await tx
    .update(opportunities)
    .set({ status: 'RESOLVED', closedAt: new Date(), closedBy: owner.name, closedNote: note })
    .where(and(mine(owner), eq(opportunities.bookingId, bookingId), inArray(opportunities.type, types), isOpen));
}

export type Finding = {
  type: OpportunityType;
  /** What it is about. Two findings with the same type and subject are the same one. */
  subject: string;
  title: string;
  description: string;
  courtId?: string;
  bookingId?: string;
  customerId?: string;
  startAt?: string;
  endAt?: string;
  recommendedAction: RecommendedAction;
  potentialRevenue: number;
};

/** An owner who dealt with something is not asked about it again for this long. One they dismissed never comes back. */
const QUIET_DAYS = 28;

/** Saves a finding unless it is already there. Returns its id, or null. */
export async function raise(db: Database, facilityId: string, finding: Finding) {
  const [known] = await db
    .select({ id: opportunities.id })
    .from(opportunities)
    .where(
      and(
        mine({ facilityId }),
        eq(opportunities.type, finding.type),
        eq(opportunities.subject, finding.subject),
        or(isOpen, eq(opportunities.status, 'DISMISSED'), gt(opportunities.closedAt, sql`now() - make_interval(days => ${QUIET_DAYS})`)),
      ),
    )
    .limit(1);
  if (known) return null;
  const [row] = await db
    .insert(opportunities)
    .values({ ...finding, facilityId })
    .onConflictDoNothing()
    .returning({ id: opportunities.id });
  return row?.id ?? null;
}

/** "May cancel" means nothing once the game has started. Only ones the owner never touched are removed. */
export async function dropPastRisks(db: Database, facilityId: string, now: string) {
  await db
    .delete(opportunities)
    .where(and(mine({ facilityId }), eq(opportunities.type, 'CANCELLATION_RISK'), eq(opportunities.status, 'OPEN'), sql`${opportunities.startAt} < ${now}`));
}
