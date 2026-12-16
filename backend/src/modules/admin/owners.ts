import { and, asc, count, desc, eq, exists, gte, inArray, isNotNull, isNull, lt, or, sql, type SQL } from 'drizzle-orm';

import { inTransaction, type Database, type Transaction } from '../../db/client.ts';
import { courts, facilities, planRequests, plans, sessions, subscriptions, users } from '../../db/schema/index.ts';
import { contains } from '../../db/sql.ts';
import type { Admin } from '../../http/adminSession.ts';
import { conflict, notFound } from '../../http/errors.ts';
import { toPage, type PageRequest } from '../../http/paging.ts';
import type { Mailer } from '../../mail/mailer.ts';
import { notApprovedMessage } from '../../mail/messages.ts';
import { activateOwner } from '../auth/repository.ts';
import type { AuthService } from '../auth/service.ts';
import { hasEnded, lastDay, phase, type Phase } from '../billing/repository.ts';
import { record } from './audit.ts';

/**
 * Owners as the platform sees them: the account, the facility it runs and the
 * plan. Nothing a facility keeps about its customers, bookings or money is read
 * anywhere in this folder.
 */

export type OwnerStatus = (typeof users.status.enumValues)[number];
export const APPROVALS = { PENDING: ['PENDING'], APPROVED: ['ACTIVE', 'DISABLED'], REJECTED: ['REJECTED'] } as const satisfies Record<string, OwnerStatus[]>;
export type Approval = keyof typeof APPROVALS;
const approvalOf = (status: OwnerStatus): Approval => (status === 'PENDING' || status === 'REJECTED' ? status : 'APPROVED');

/** The name written next to changes of plans and terms, where the commands write a name too. */
export const actorName = (admin: Admin) => `Super Admin (${admin.email})`;

export type OwnerFilters = {
  q?: string;
  status?: OwnerStatus;
  approval?: Approval;
  from?: Date;
  to?: Date;
  phase?: Phase;
  planId?: string;
  /** Only those who asked to renew or for another plan, and got no answer yet. */
  requested?: boolean;
  sort: 'newest' | 'oldest' | 'name' | 'ends';
};

const openRequest = and(eq(planRequests.facilityId, facilities.id), isNull(planRequests.handledAt));
export const fullName = sql<string>`btrim(${users.firstName} || ' ' || ${users.lastName})`;
/** Null without a plan. A row from before plans had to be approved counts as none. */
const ifPlan = <T>(value: SQL | typeof subscriptions.plan) => sql<T | null>`case when ${subscriptions.termsFixedAt} is not null then ${value} end`;

export const account = {
  id: users.id,
  name: fullName,
  email: users.email,
  status: users.status,
  emailConfirmed: sql<boolean>`${users.emailVerifiedAt} is not null`,
  registeredAt: users.createdAt,
};

export const planNow = {
  phase,
  ended: hasEnded,
  plan: ifPlan<string>(subscriptions.plan),
  renewsOn: ifPlan<string>(sql`${subscriptions.renewsOn}::text`),
  lastDay: ifPlan<string>(lastDay),
};

/**
 * The plan somebody asked for. Null when it is the one they have: "Ask to renew"
 * in the web app sends the id of that plan if it is still on offer, and none if
 * it is not, and both mean the same.
 */
const ifOther = <T>(value: SQL | typeof plans.name | typeof planRequests.planId) =>
  sql<T | null>`case when ${subscriptions.termsFixedAt} is null or ${planRequests.planId} is distinct from ${subscriptions.planId} then ${value} end`;
export const requestedPlan = ifOther<string>(plans.name);

export async function listOwners(db: Database, { q, status, approval, from, to, phase: wanted, planId, requested, sort }: OwnerFilters, page: PageRequest) {
  const where = and(
    q ? or(contains(fullName, q), contains(users.email, q), contains(facilities.name, q), contains(users.phone, q)) : undefined,
    status ? eq(users.status, status) : undefined,
    approval ? inArray(users.status, [...APPROVALS[approval]]) : undefined,
    from ? gte(users.createdAt, from) : undefined,
    to ? lt(users.createdAt, to) : undefined,
    wanted ? sql`${phase} = ${wanted}` : undefined,
    planId ? and(eq(subscriptions.planId, planId), isNotNull(subscriptions.termsFixedAt)) : undefined,
    requested ? exists(db.select({ one: sql`1` }).from(planRequests).where(openRequest)) : undefined,
  );
  const orders: Record<OwnerFilters['sort'], SQL> = {
    newest: desc(users.createdAt),
    oldest: asc(users.createdAt),
    name: sql`lower(${fullName})`,
    // The next to end first. Those without a plan have no date and come last.
    ends: sql`${planNow.lastDay} asc nulls last`,
  };
  const [items, [total]] = await Promise.all([
    db
      .select({ ...account, facilityName: facilities.name, city: facilities.city, ...planNow, requestedAt: planRequests.requestedAt, requestedPlan })
      .from(users)
      .innerJoin(facilities, eq(facilities.id, users.facilityId))
      .leftJoin(subscriptions, eq(subscriptions.facilityId, users.facilityId))
      .leftJoin(planRequests, openRequest)
      .leftJoin(plans, eq(plans.id, planRequests.planId))
      .where(where)
      .orderBy(orders[sort], asc(users.id))
      .limit(page.limit)
      .offset(page.offset),
    db.select({ n: count() }).from(users).innerJoin(facilities, eq(facilities.id, users.facilityId)).leftJoin(subscriptions, eq(subscriptions.facilityId, users.facilityId)).where(where),
  ]);
  return toPage(items.map((row) => ({ ...row, approval: approvalOf(row.status) })), total!.n, page);
}

export async function findOwner(db: Database, id: string) {
  const [row] = await db
    .select({
      ...account,
      phone: users.phone,
      facility: {
        name: facilities.name,
        sports: facilities.sports,
        address: facilities.address,
        city: facilities.city,
        state: facilities.state,
        postalCode: facilities.postalCode,
        country: facilities.country,
        phone: facilities.phone,
        email: facilities.email,
        website: facilities.website,
        timezone: facilities.timezone,
        signupCourts: facilities.signupCourts,
        signupNote: facilities.signupNote,
      },
      // How many, for the limit of the plan. Nothing about them.
      courtsUsed: sql<number>`(select count(*)::int from ${courts} where ${courts.facilityId} = ${facilities.id})`,
      ...planNow,
      terms: {
        planId: subscriptions.planId,
        price: subscriptions.price,
        currency: subscriptions.currency,
        interval: subscriptions.interval,
        intervalCount: subscriptions.intervalCount,
        graceDays: subscriptions.graceDays,
        courtsLimit: subscriptions.courtsLimit,
        startedAt: subscriptions.termsFixedAt,
        /** Comes back with a change, to be sure that it is about what was on the screen. */
        version: subscriptions.updatedAt,
      },
      request: { plan: requestedPlan, planId: ifOther<string>(planRequests.planId), at: planRequests.requestedAt, by: planRequests.requestedBy },
    })
    .from(users)
    .innerJoin(facilities, eq(facilities.id, users.facilityId))
    .leftJoin(subscriptions, eq(subscriptions.facilityId, users.facilityId))
    .leftJoin(planRequests, openRequest)
    .leftJoin(plans, eq(plans.id, planRequests.planId))
    .where(eq(users.id, id));
  if (!row) throw notFound('Owner');
  const { phase: now, ended, plan, renewsOn, lastDay: last, terms, request, ...owner } = row;
  return {
    ...owner,
    approval: approvalOf(owner.status),
    subscription: now === 'NONE' ? null : { phase: now, ended, plan, renewsOn, lastDay: last, ...terms },
    request: request?.at ? request : null,
  };
}

type Dependencies = { db: Database; auth: AuthService; mailer: Mailer };

export type OwnersAdmin = ReturnType<typeof createOwnersAdmin>;

const STATUS_TEXT: Record<OwnerStatus, string> = { PENDING: 'is waiting for approval', ACTIVE: 'is active', DISABLED: 'is suspended', REJECTED: 'was rejected' };
const refuse = (status: OwnerStatus) => conflict(`This owner ${STATUS_TEXT[status]}. Reload to see the latest.`, 'OWNER_STATUS');

/** Whether an email could be handed to the mail server. The decision it is about stands either way. */
const sent = (mail: Promise<unknown>) =>
  mail.then(
    () => true,
    () => false,
  );

/** Letting owners in and keeping them out. Plans are not changed here, except that approval starts the trial, as it always did. */
export function createOwnersAdmin({ db, auth, mailer }: Dependencies) {
  /** Holds the account until the transaction ends, so two decisions about one owner take turns. */
  async function lockOwner(tx: Transaction, id: string) {
    const [row] = await tx.select({ email: users.email, status: users.status }).from(users).where(eq(users.id, id)).for('update');
    if (!row) throw notFound('Owner');
    return row;
  }

  /** Changes only the status, and writes it down. */
  async function setStatus(admin: Admin, id: string, from: OwnerStatus, to: OwnerStatus, action: 'OWNER_REJECTED' | 'OWNER_SUSPENDED' | 'OWNER_REACTIVATED', reason: string | null) {
    return inTransaction(db, async (tx) => {
      const owner = await lockOwner(tx, id);
      if (owner.status !== from) throw refuse(owner.status);
      await tx.update(users).set({ status: to }).where(eq(users.id, id));
      // A session of an account that is not active opens nothing anyway. This also removes it.
      if (to !== 'ACTIVE') await tx.delete(sessions).where(eq(sessions.userId, id));
      await record(tx, admin, { action, targetType: 'owner', targetId: id, target: owner.email, before: { status: from }, after: { status: to }, details: reason ? { reason } : undefined });
      return owner;
    });
  }

  return {
    /** The trial starts now, if there is an approved plan for new owners. */
    async approve(admin: Admin, id: string) {
      const user = await inTransaction(db, async (tx) => {
        const before = await lockOwner(tx, id);
        const activated = await activateOwner(tx, { id }, actorName(admin));
        if (!activated) throw refuse(before.status);
        const { terms } = activated;
        await record(tx, admin, {
          action: 'OWNER_APPROVED',
          targetType: 'owner',
          targetId: id,
          target: before.email,
          before: { status: before.status },
          after: { status: 'ACTIVE', ...(terms && { plan: terms.plan, trialEnds: terms.renewsOn }) },
        });
        return activated;
      });
      return { emailSent: await sent(auth.welcome(user)) };
    },

    /** The reason is for the record. The email to the owner does not have it. */
    async reject(admin: Admin, id: string, reason: string | null) {
      const { email } = await setStatus(admin, id, 'PENDING', 'REJECTED', 'OWNER_REJECTED', reason);
      return { emailSent: await sent(mailer.send(email, notApprovedMessage())) };
    },

    /** Signs the owner out everywhere. Their data and their plan stay exactly as they are. */
    suspend: (admin: Admin, id: string, reason: string | null) => setStatus(admin, id, 'ACTIVE', 'DISABLED', 'OWNER_SUSPENDED', reason),

    reactivate: (admin: Admin, id: string) => setStatus(admin, id, 'DISABLED', 'ACTIVE', 'OWNER_REACTIVATED', null),
  };
}

/** How many owners and subscriptions there are of each kind, right now. */
export async function dashboard(db: Database) {
  const [byStatus, byPhase, [requests], [unapproved]] = await Promise.all([
    db.select({ status: users.status, n: count() }).from(users).groupBy(users.status),
    // Somebody who was not let in has no subscription to count.
    db
      .select({ phase, n: count() })
      .from(users)
      .innerJoin(facilities, eq(facilities.id, users.facilityId))
      .leftJoin(subscriptions, eq(subscriptions.facilityId, users.facilityId))
      .where(inArray(users.status, [...APPROVALS.APPROVED]))
      .groupBy(sql`1`),
    db.select({ n: count() }).from(planRequests).where(isNull(planRequests.handledAt)),
    db.select({ n: count() }).from(plans).where(and(plans.active, eq(plans.approved, false))),
  ]);
  const owners = (status: OwnerStatus) => byStatus.find((row) => row.status === status)?.n ?? 0;
  const subscribed = (wanted: Phase) => byPhase.find((row) => row.phase === wanted)?.n ?? 0;
  return {
    owners: {
      total: byStatus.reduce((sum, row) => sum + row.n, 0),
      pending: owners('PENDING'),
      approved: owners('ACTIVE') + owners('DISABLED'),
      active: owners('ACTIVE'),
      suspended: owners('DISABLED'),
      rejected: owners('REJECTED'),
    },
    subscriptions: {
      trial: subscribed('TRIAL'),
      active: subscribed('ACTIVE'),
      grace: subscribed('GRACE'),
      expired: subscribed('EXPIRED'),
      trialEnded: subscribed('TRIAL_ENDED'),
      cancelled: subscribed('CANCELLED'),
      none: subscribed('NONE'),
    },
    waiting: { planRequests: requests!.n, unapprovedPlans: unapproved!.n },
  };
}
