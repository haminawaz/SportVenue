import { and, asc, count, desc, eq, isNull, or, sql } from 'drizzle-orm';

import type { Database, Transaction } from '../../db/client.ts';
import { courts, discounts, pricingHistory, pricingRules } from '../../db/schema/index.ts';
import { hhmm, momentText } from '../../db/sql.ts';
import type { Owner } from '../../http/owner.ts';
import type { PageRequest } from '../../http/paging.ts';

type Db = Database | Transaction;

const inFacility = ({ facilityId }: Owner) => eq(pricingRules.facilityId, facilityId);

/** Rates with their court's name, oldest first, which is also the order they apply in. */
async function selectRules(db: Db, owner: Owner, where: ReturnType<typeof and>) {
  const rows = await db
    .select({
      id: pricingRules.id,
      name: pricingRules.name,
      courtId: pricingRules.courtId,
      courtName: sql<string>`coalesce(${courts.name}, 'All courts')`,
      weekdays: pricingRules.weekdays,
      startTime: pricingRules.startTime,
      endTime: pricingRules.endTime,
      hourlyRate: pricingRules.hourlyRate,
      active: pricingRules.active,
      updatedAt: momentText(pricingRules.updatedAt, owner.timezone),
    })
    .from(pricingRules)
    .leftJoin(courts, eq(courts.id, pricingRules.courtId))
    .where(and(inFacility(owner), where))
    .orderBy(asc(pricingRules.createdAt), asc(pricingRules.id));
  return rows.map((r) => ({ ...r, startTime: hhmm(r.startTime), endTime: hhmm(r.endTime) }));
}

/** With a court: its own rates and those for every court. */
export const findRules = (db: Db, owner: Owner, courtId?: string) => selectRules(db, owner, courtId ? or(eq(pricingRules.courtId, courtId), isNull(pricingRules.courtId)) : undefined);

export const findRule = async (db: Db, owner: Owner, id: string) => (await selectRules(db, owner, eq(pricingRules.id, id)))[0] ?? null;

export type Rule = NonNullable<Awaited<ReturnType<typeof findRule>>>;

export type RuleValues = Pick<Rule, 'name' | 'courtId' | 'weekdays' | 'startTime' | 'endTime' | 'hourlyRate' | 'active'>;

export async function insertRule(tx: Transaction, owner: Owner, values: RuleValues) {
  const [row] = await tx
    .insert(pricingRules)
    .values({ ...values, facilityId: owner.facilityId })
    .returning({ id: pricingRules.id });
  return row!.id;
}

export async function updateRule(tx: Transaction, owner: Owner, id: string, values: RuleValues) {
  await tx
    .update(pricingRules)
    .set(values)
    .where(and(inFacility(owner), eq(pricingRules.id, id)));
}

export async function deleteRule(tx: Transaction, owner: Owner, id: string) {
  await tx.delete(pricingRules).where(and(inFacility(owner), eq(pricingRules.id, id)));
}

const ofFacility = ({ facilityId }: Owner) => eq(discounts.facilityId, facilityId);

async function selectDiscounts(db: Db, owner: Owner, where: ReturnType<typeof and>, lock = false) {
  const query = db
    .select({
      id: discounts.id,
      name: discounts.name,
      code: discounts.code,
      kind: discounts.kind,
      value: discounts.value,
      courtIds: discounts.courtIds,
      validFrom: discounts.validFrom,
      validTo: discounts.validTo,
      weekdays: discounts.weekdays,
      startTime: discounts.startTime,
      endTime: discounts.endTime,
      maxUses: discounts.maxUses,
      usageCount: discounts.usageCount,
      active: discounts.active,
      updatedAt: momentText(discounts.updatedAt, owner.timezone),
    })
    .from(discounts)
    .where(and(ofFacility(owner), where))
    .orderBy(desc(discounts.active), sql`lower(${discounts.name})`, asc(discounts.id));
  const rows = await (lock ? query.for('update') : query);
  return rows.map((d) => ({ ...d, startTime: d.startTime && hhmm(d.startTime), endTime: d.endTime && hhmm(d.endTime) }));
}

export const findDiscounts = (db: Db, owner: Owner) => selectDiscounts(db, owner, undefined);

export const findDiscount = async (db: Db, owner: Owner, id: string) => (await selectDiscounts(db, owner, eq(discounts.id, id)))[0] ?? null;

/** Holds the discount until the transaction ends, so its last use cannot be given away twice. */
export const lockDiscount = async (tx: Transaction, owner: Owner, id: string) => (await selectDiscounts(tx, owner, eq(discounts.id, id), true))[0] ?? null;

export type Discount = NonNullable<Awaited<ReturnType<typeof findDiscount>>>;

export type DiscountValues = Omit<Discount, 'id' | 'usageCount' | 'updatedAt'>;

export async function insertDiscount(tx: Transaction, owner: Owner, values: DiscountValues) {
  const [row] = await tx
    .insert(discounts)
    .values({ ...values, facilityId: owner.facilityId })
    .returning({ id: discounts.id });
  return row!.id;
}

export async function updateDiscount(tx: Transaction, owner: Owner, id: string, values: DiscountValues) {
  await tx
    .update(discounts)
    .set(values)
    .where(and(ofFacility(owner), eq(discounts.id, id)));
}

export async function deleteDiscount(tx: Transaction, owner: Owner, id: string) {
  await tx.delete(discounts).where(and(ofFacility(owner), eq(discounts.id, id)));
}

/** One more booking uses it. Not a change to the discount itself, so "last changed" stays. */
export async function countUse(tx: Transaction, owner: Owner, id: string) {
  await tx
    .update(discounts)
    .set({ usageCount: sql`${discounts.usageCount} + 1`, updatedAt: sql`${discounts.updatedAt}` })
    .where(and(ofFacility(owner), eq(discounts.id, id)));
}

type Change = { subject: 'COURT_RATE' | 'RULE' | 'DISCOUNT'; subjectName: string; change: string };

export async function logChange(tx: Transaction, owner: Owner, change: Change) {
  await tx.insert(pricingHistory).values({ ...change, facilityId: owner.facilityId, actor: owner.name });
}

export async function findHistory(db: Database, owner: Owner, { offset, limit }: PageRequest) {
  const where = eq(pricingHistory.facilityId, owner.facilityId);
  const [items, [total]] = await Promise.all([
    db
      .select({
        id: pricingHistory.id,
        at: momentText(pricingHistory.at, owner.timezone),
        actor: pricingHistory.actor,
        subject: pricingHistory.subject,
        subjectName: pricingHistory.subjectName,
        change: pricingHistory.change,
      })
      .from(pricingHistory)
      .where(where)
      .orderBy(desc(pricingHistory.at), desc(pricingHistory.id))
      .limit(limit)
      .offset(offset),
    db.select({ n: count() }).from(pricingHistory).where(where),
  ]);
  return { items, total: total!.n };
}

/** The names of a facility's courts, by id. */
export async function findCourtNames(db: Db, owner: Owner) {
  const rows = await db.select({ id: courts.id, name: courts.name }).from(courts).where(eq(courts.facilityId, owner.facilityId));
  return new Map(rows.map((c) => [c.id, c.name]));
}
