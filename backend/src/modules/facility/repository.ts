import { asc, eq } from 'drizzle-orm';

import type { Database, Transaction } from '../../db/client.ts';
import { facilities, facilityHours } from '../../db/schema/index.ts';
import { hhmm } from '../../db/sql.ts';

export type Hours = { weekday: number; closed: boolean; open: string; close: string };

/** Opening hours from Sunday (0) to Saturday (6), so `hours[weekday]` is that day. */
export async function findHours(db: Database | Transaction, facilityId: string): Promise<Hours[]> {
  const rows = await db.select().from(facilityHours).where(eq(facilityHours.facilityId, facilityId)).orderBy(asc(facilityHours.weekday));
  return rows.map((h) => ({ weekday: h.weekday, closed: h.closed, open: hhmm(h.opens), close: hhmm(h.closes) }));
}

export async function findFacility(db: Database | Transaction, facilityId: string) {
  const [facility] = await db.select().from(facilities).where(eq(facilities.id, facilityId));
  return facility!;
}

export type FacilityRow = Awaited<ReturnType<typeof findFacility>>;

export async function updateFacility(db: Database, facilityId: string, values: Partial<typeof facilities.$inferInsert>) {
  await db.update(facilities).set(values).where(eq(facilities.id, facilityId));
}

export async function replaceHours(tx: Transaction, facilityId: string, hours: Hours[]) {
  await tx.delete(facilityHours).where(eq(facilityHours.facilityId, facilityId));
  await tx.insert(facilityHours).values(hours.map((h) => ({ facilityId, weekday: h.weekday, closed: h.closed, opens: h.open, closes: h.close })));
}

/** Makes changes to one facility take turns, where a rule looks at more than one row (a plan's court limit, overlapping rates). */
export async function lockFacility(tx: Transaction, facilityId: string) {
  await tx.select({ id: facilities.id }).from(facilities).where(eq(facilities.id, facilityId)).for('update');
}
