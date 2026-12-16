import { and, count, desc, eq, isNotNull } from 'drizzle-orm';

import type { Database, Transaction } from '../../db/client.ts';
import { billingChanges, plans, subscriptions, users } from '../../db/schema/index.ts';
import type { Admin } from '../../http/adminSession.ts';
import { conflict, notFound } from '../../http/errors.ts';
import { toPage, type PageRequest } from '../../http/paging.ts';
import type { BillingService, ChangeOptions, Terms } from '../billing/service.ts';
import { record, type AuditAction } from './audit.ts';
import { actorName } from './owners.ts';

/** What was agreed, for the record. Never the card. */
const agreed = (terms: Terms | null) => {
  if (!terms) return null;
  const { plan, status, price, currency, interval, intervalCount, courtsLimit, renewsOn } = terms;
  return { plan, status, price, currency, interval, intervalCount, courtsLimit, renewsOn };
};

/** Only these leave the server: a stored row also has the last digits of a card. The names are those of the columns. */
type StoredTerms = { plan: string; status: string; price: number; currency: string; interval: string; interval_count?: number; grace_days?: number; courts_limit: number; renews_on: string };
const readable = (row: unknown) => {
  if (!row) return null;
  const { plan, status, price, currency, interval, interval_count: intervalCount = 1, grace_days: graceDays, courts_limit: courtsLimit, renews_on: renewsOn } = row as StoredTerms;
  return { plan, status, price, currency, interval, intervalCount, graceDays, courtsLimit, renewsOn };
};

/** Every change to a facility's terms, by whoever made it: the panel, a command or a person with SQL. */
export async function subscriptionHistory(db: Database, ownerId: string, page: PageRequest) {
  const [owner] = await db.select({ facilityId: users.facilityId }).from(users).where(eq(users.id, ownerId));
  if (!owner) throw notFound('Owner');
  const where = and(eq(billingChanges.tableName, 'subscriptions'), eq(billingChanges.recordId, owner.facilityId));
  const [rows, [total]] = await Promise.all([
    db.select().from(billingChanges).where(where).orderBy(desc(billingChanges.at), desc(billingChanges.id)).limit(page.limit).offset(page.offset),
    db.select({ n: count() }).from(billingChanges).where(where),
  ]);
  return toPage(rows.map(({ id, at, actor, before, after }) => ({ id, at, actor, before: readable(before), after: readable(after) })), total!.n, page);
}

export type SubscriptionsAdmin = ReturnType<typeof createSubscriptionsAdmin>;

type Change = {
  ownerId: string;
  /** When the terms on the screen were last changed. Null if there were none. */
  version: Date | null;
  action: AuditAction;
  details?: object;
};

/** Giving, renewing and cancelling plans. The rules are in the billing service. This adds who did it, and that they saw the latest. */
export function createSubscriptionsAdmin({ db, billing }: { db: Database; billing: BillingService }) {
  /** Renewing twice would add two periods, so a second click, or a second tab, has to be refused. */
  async function checkVersion(tx: Transaction, facilityId: string, version: Date | null) {
    const [now] = await tx
      .select({ at: subscriptions.updatedAt })
      .from(subscriptions)
      .where(and(eq(subscriptions.facilityId, facilityId), isNotNull(subscriptions.termsFixedAt)));
    if ((now?.at.getTime() ?? null) !== (version?.getTime() ?? null)) throw conflict('This subscription has changed in the meantime. Reload and check it again.', 'CHANGED');
  }

  async function change(admin: Admin, { ownerId, version, action, details }: Change, apply: (facilityId: string, options: ChangeOptions) => Promise<{ mailError: unknown }>) {
    const [owner] = await db.select({ facilityId: users.facilityId, email: users.email, status: users.status }).from(users).where(eq(users.id, ownerId));
    if (!owner) throw notFound('Owner');
    if (owner.status === 'PENDING' || owner.status === 'REJECTED') throw conflict('This owner is not approved. Approve them first.', 'OWNER_STATUS');
    const { mailError } = await apply(owner.facilityId, {
      check: (tx) => checkVersion(tx, owner.facilityId, version),
      record: (tx, { before, after }) => record(tx, admin, { action, targetType: 'subscription', targetId: ownerId, target: owner.email, before: agreed(before), after: agreed(after), details }),
    });
    return { emailSent: !mailError };
  }

  return {
    async assign(admin: Admin, ownerId: string, { planId, as, version }: { planId: string; as: 'TRIALING' | 'ACTIVE'; version: Date | null }) {
      const [plan] = await db.select().from(plans).where(eq(plans.id, planId));
      if (!plan) throw notFound('Plan');
      if (!plan.approved || !plan.active) throw conflict(`${plan.name} is ${plan.approved ? 'not active' : 'not approved'}, so nobody can get it.`, 'PLAN_NOT_OFFERED');
      return change(admin, { ownerId, version, action: 'SUBSCRIPTION_ASSIGNED', details: { planId, as } }, (facilityId, options) => billing.assignTo(facilityId, plan, as, actorName(admin), options));
    },

    renew: (admin: Admin, ownerId: string, version: Date | null) =>
      change(admin, { ownerId, version, action: 'SUBSCRIPTION_RENEWED' }, (facilityId, options) => billing.renewFor(facilityId, actorName(admin), options)),

    cancel: (admin: Admin, ownerId: string, version: Date | null, reason: string | null) =>
      change(admin, { ownerId, version, action: 'SUBSCRIPTION_CANCELLED', details: reason ? { reason } : undefined }, (facilityId, options) => billing.cancelFor(facilityId, actorName(admin), options)),
  };
}
