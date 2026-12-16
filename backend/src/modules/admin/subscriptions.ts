import { and, count, desc, eq, isNotNull, isNull } from 'drizzle-orm';

import type { Database, Transaction } from '../../db/client.ts';
import { billingChanges, planRequests, plans, subscriptions, users } from '../../db/schema/index.ts';
import type { Admin } from '../../http/adminSession.ts';
import { conflict, notFound } from '../../http/errors.ts';
import { toPage, type PageRequest } from '../../http/paging.ts';
import type { BillingService, ChangeOptions, Terms } from '../billing/service.ts';
import { record, type AuditAction } from './audit.ts';
import { actorName, requestedPlan } from './owners.ts';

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
  /**
   * When the request on the screen was made, null if there was none. For what
   * answers one: renewing and giving a plan close it. Leave it out otherwise.
   */
  requestedAt?: Date | null;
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

  /** The answer has to be to the request that was on the screen, not to one the owner made since. Holds it, so they cannot replace it now. */
  async function checkRequest(tx: Transaction, facilityId: string, seen: Date | null) {
    const [open] = await tx
      .select({ plan: requestedPlan, by: planRequests.requestedBy, at: planRequests.requestedAt })
      .from(planRequests)
      .leftJoin(subscriptions, eq(subscriptions.facilityId, planRequests.facilityId))
      .leftJoin(plans, eq(plans.id, planRequests.planId))
      .where(and(eq(planRequests.facilityId, facilityId), isNull(planRequests.handledAt)))
      .for('update', { of: planRequests });
    if ((open?.at.getTime() ?? null) !== (seen?.getTime() ?? null)) throw conflict('The request of this owner has changed in the meantime. Reload and check it again.', 'CHANGED');
    return open;
  }

  async function change(admin: Admin, { ownerId, version, requestedAt, action, details }: Change, apply: (facilityId: string, options: ChangeOptions) => Promise<{ mailError: unknown }>) {
    const [owner] = await db.select({ facilityId: users.facilityId, email: users.email, status: users.status }).from(users).where(eq(users.id, ownerId));
    if (!owner) throw notFound('Owner');
    if (owner.status === 'PENDING' || owner.status === 'REJECTED') throw conflict('This owner is not approved. Approve them first.', 'OWNER_STATUS');
    let request: Awaited<ReturnType<typeof checkRequest>>;
    const { mailError } = await apply(owner.facilityId, {
      check: async (tx) => {
        await checkVersion(tx, owner.facilityId, version);
        if (requestedAt !== undefined) request = await checkRequest(tx, owner.facilityId, requestedAt);
      },
      record: (tx, { before, after }) => record(tx, admin, { action, targetType: 'subscription', targetId: ownerId, target: owner.email, before: agreed(before), after: agreed(after), details: request ? { ...details, request } : details }),
    });
    return { emailSent: !mailError };
  }

  return {
    async assign(admin: Admin, ownerId: string, { planId, as, version, requestedAt }: { planId: string; as: 'TRIALING' | 'ACTIVE'; version: Date | null; requestedAt: Date | null }) {
      const [plan] = await db.select().from(plans).where(eq(plans.id, planId));
      if (!plan) throw notFound('Plan');
      if (!plan.approved || !plan.active) throw conflict(`${plan.name} is ${plan.approved ? 'not active' : 'not approved'}, so nobody can get it.`, 'PLAN_NOT_OFFERED');
      return change(admin, { ownerId, version, requestedAt, action: 'SUBSCRIPTION_ASSIGNED', details: { planId, as } }, (facilityId, options) => billing.assignTo(facilityId, plan, as, actorName(admin), options));
    },

    renew: (admin: Admin, ownerId: string, { version, requestedAt }: { version: Date | null; requestedAt: Date | null }) =>
      change(admin, { ownerId, version, requestedAt, action: 'SUBSCRIPTION_RENEWED' }, (facilityId, options) => billing.renewFor(facilityId, actorName(admin), options)),

    cancel: (admin: Admin, ownerId: string, version: Date | null, reason: string | null) =>
      change(admin, { ownerId, version, action: 'SUBSCRIPTION_CANCELLED', details: reason ? { reason } : undefined }, (facilityId, options) => billing.cancelFor(facilityId, actorName(admin), options)),
  };
}
