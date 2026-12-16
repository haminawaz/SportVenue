import { and, count, desc, eq, gte, lt, or } from 'drizzle-orm';

import type { Database, Transaction } from '../../db/client.ts';
import { adminAuditLog } from '../../db/schema/index.ts';
import { contains } from '../../db/sql.ts';
import type { Admin } from '../../http/adminSession.ts';
import { toPage, type PageRequest } from '../../http/paging.ts';

/** Everything the Super Admin can do that changes something. PASSWORD_RESET_BY_SEED is written by the seed. */
export const ACTIONS = [
  'OWNER_APPROVED',
  'OWNER_REJECTED',
  'OWNER_SUSPENDED',
  'OWNER_REACTIVATED',
  'PLAN_CREATED',
  'PLAN_EDITED',
  'PLAN_APPROVED',
  'PLAN_ACTIVATED',
  'PLAN_DEACTIVATED',
  'PLAN_FOR_NEW_OWNERS',
  'SUBSCRIPTION_ASSIGNED',
  'SUBSCRIPTION_RENEWED',
  'SUBSCRIPTION_CANCELLED',
  'OPPORTUNITY_RULE_CHANGED',
  'PASSWORD_CHANGED',
  'PASSWORD_RESET_BY_SEED',
] as const;
export type AuditAction = (typeof ACTIONS)[number];

type Entry = {
  action: AuditAction;
  targetType: 'owner' | 'subscription' | 'plan' | 'opportunity_rule' | 'super_admin';
  targetId?: string;
  /** What to call it in the list, for example the owner's email. */
  target: string;
  before?: object | null;
  after?: object | null;
  details?: object;
};

/** Takes a transaction, not a database: the entry and what it describes are saved together, or neither is. */
export async function record(tx: Transaction, admin: Admin, entry: Entry) {
  await tx.insert(adminAuditLog).values({ ...entry, adminId: admin.id, adminEmail: admin.email });
}

export type AuditFilters = { action?: AuditAction; q?: string; targetId?: string; from?: Date; to?: Date };

/** Newest first. There is nothing here to change or delete an entry, and the database refuses it too. */
export async function listAudit(db: Database, { action, q, targetId, from, to }: AuditFilters, page: PageRequest) {
  const where = and(
    action ? eq(adminAuditLog.action, action) : undefined,
    q ? or(contains(adminAuditLog.target, q), contains(adminAuditLog.adminEmail, q)) : undefined,
    targetId ? eq(adminAuditLog.targetId, targetId) : undefined,
    from ? gte(adminAuditLog.at, from) : undefined,
    to ? lt(adminAuditLog.at, to) : undefined,
  );
  const [items, [total]] = await Promise.all([
    db.select().from(adminAuditLog).where(where).orderBy(desc(adminAuditLog.at), desc(adminAuditLog.id)).limit(page.limit).offset(page.offset),
    db.select({ n: count() }).from(adminAuditLog).where(where),
  ]);
  return toPage(items, total!.n, page);
}
