import { and, asc, count, desc, eq, isNotNull, isNull, ne, sql, type SQLWrapper } from 'drizzle-orm';

import type { Database, Transaction } from '../../db/client.ts';
import { facilities, invoices, opportunityRules, planRequests, plans, subscriptions, users } from '../../db/schema/index.ts';
import { momentText } from '../../db/sql.ts';
import type { Owner } from '../../http/owner.ts';

type Db = Database | Transaction;

const today = sql`(now() at time zone ${facilities.timezone})::date`;

/** A trial, or a plan that was cancelled, ends on its date. A paid plan is due that day, and ends after its days of grace. */
const ended = sql<boolean>`(case when ${subscriptions.status} in ('TRIALING', 'CANCELLED') then ${subscriptions.renewsOn} <= ${today} else ${subscriptions.renewsOn} + ${subscriptions.graceDays}::int < ${today} end)`;

/** Where a facility is with its plan. Worked out from the same dates as `ended`, for lists and counts. Needs `facilities` in the query. */
export const PHASES = ['NONE', 'TRIAL', 'TRIAL_ENDED', 'ACTIVE', 'GRACE', 'EXPIRED', 'CANCELLED'] as const;
export type Phase = (typeof PHASES)[number];
export const phase = sql<Phase>`(case
  when ${subscriptions.termsFixedAt} is null then 'NONE'
  when ${subscriptions.status} = 'CANCELLED' then 'CANCELLED'
  when ${subscriptions.status} = 'TRIALING' then case when ${ended} then 'TRIAL_ENDED' else 'TRIAL' end
  when ${ended} then 'EXPIRED'
  when ${subscriptions.renewsOn} < ${today} then 'GRACE'
  else 'ACTIVE' end)`;
/** The last day everything works, with the days of grace. */
export const lastDay = sql<string | null>`(case when ${subscriptions.status} in ('TRIALING', 'CANCELLED') then ${subscriptions.renewsOn} - 1 else ${subscriptions.renewsOn} + ${subscriptions.graceDays}::int end)::text`;
export const hasEnded = sql<boolean>`coalesce(${subscriptions.termsFixedAt} is not null and ${ended}, false)`;

/**
 * The facility's terms, or null if nobody has given it a plan. `ended` is
 * worked out here each time, so it is right from the first minute of that day.
 */
export async function findTerms(db: Db, facilityId: string) {
  const { plan, status, price, currency, interval, intervalCount, renewsOn, graceDays, courtsLimit, cardBrand, cardLast4, cardExpires } = subscriptions;
  const [row] = await db
    .select({
      ...{ plan, status, price, currency, interval, intervalCount, renewsOn, courtsLimit, cardBrand, cardLast4, cardExpires },
      daysLeft: sql<number>`(${renewsOn} - ${today})::int`,
      /** For a paid plan: the last day of grace. */
      worksUntil: sql<string>`(${renewsOn} + ${graceDays}::int)::text`,
      ended,
    })
    .from(subscriptions)
    .innerJoin(facilities, eq(facilities.id, subscriptions.facilityId))
    .where(and(eq(subscriptions.facilityId, facilityId), isNotNull(subscriptions.termsFixedAt)));
  return row ?? null;
}

const onOffer = and(plans.approved, plans.active);

/** The plan a new facility starts on. Null while no approved one is marked for it. */
export async function findSignupPlan(db: Db) {
  const [plan] = await db
    .select()
    .from(plans)
    .where(and(onOffer, plans.forSignUps));
  return plan ?? null;
}

export const findOffers = (db: Db) => db.select().from(plans).where(onOffer).orderBy(asc(plans.price), asc(plans.name));

export type Plan = typeof plans.$inferSelect;

/** Names who makes the changes to plans and terms that follow in this transaction. The database refuses them otherwise. */
export const actAs = (tx: Transaction, actor: string) => tx.execute(sql`select set_config('sportvenue.actor', ${actor}, true)`);

const closeRequests = (tx: Transaction, facilityId: string) =>
  tx
    .update(planRequests)
    .set({ handledAt: sql`now()` })
    .where(and(eq(planRequests.facilityId, facilityId), isNull(planRequests.handledAt)));

/** How long one payment lasts: an interval in SQL, for example '3 months'. */
const period = (interval: SQLWrapper | 'MONTH' | 'YEAR', count: SQLWrapper | number) => sql`(${count}::int * case ${interval}::text when 'YEAR' then interval '1 year' else interval '1 month' end)`;

/**
 * Goes on with the terms the facility already has. Renewed in time, or in the
 * days of grace, the new period follows the old one. After that it starts
 * today. False when the facility has no terms to go on with.
 */
export async function renewTerms(tx: Transaction, facilityId: string, actor: string) {
  await actAs(tx, actor);
  const start = sql`(select case when ${ended} then ${today} else ${subscriptions.renewsOn} end from ${facilities} where ${facilities.id} = ${subscriptions.facilityId})`;
  const rows = await tx
    .update(subscriptions)
    .set({ status: 'ACTIVE', renewsOn: sql`(${start} + ${period(subscriptions.interval, subscriptions.intervalCount)})::date` })
    .where(and(eq(subscriptions.facilityId, facilityId), isNotNull(subscriptions.termsFixedAt)))
    .returning({ facilityId: subscriptions.facilityId });
  await closeRequests(tx, facilityId);
  return rows.length > 0;
}

/**
 * Cancels the plan or the trial. What was agreed stays as it is, also the date:
 * it works until `renews_on`, and then it ends without days of grace. False
 * when there is nothing to cancel.
 */
export async function cancelTerms(tx: Transaction, facilityId: string, actor: string) {
  await actAs(tx, actor);
  const rows = await tx
    .update(subscriptions)
    .set({ status: 'CANCELLED' })
    .where(and(eq(subscriptions.facilityId, facilityId), isNotNull(subscriptions.termsFixedAt), ne(subscriptions.status, 'CANCELLED')))
    .returning({ facilityId: subscriptions.facilityId });
  return rows.length > 0;
}

/**
 * Gives a facility a plan: the only way its terms are ever changed. The plan's
 * terms are copied, so nothing that happens to the plan later reaches them. A
 * trigger records the change under `actor`.
 */
export async function assignPlan(tx: Transaction, facilityId: string, plan: Plan, { as, actor }: { as: 'TRIALING' | 'ACTIVE'; actor: string }) {
  await actAs(tx, actor);
  const { id: planId, name, price, currency, interval, intervalCount, graceDays, courtsLimit } = plan;
  const length = as === 'TRIALING' ? sql`${plan.trialDays}::int * interval '1 day'` : period(interval, intervalCount);
  const terms = {
    planId,
    plan: name,
    status: as,
    price,
    currency,
    interval,
    intervalCount,
    graceDays,
    courtsLimit,
    renewsOn: sql`(select (${today} + ${length})::date from ${facilities} where ${facilities.id} = ${facilityId})`,
    termsFixedAt: sql`now()`,
  };
  await tx
    .insert(subscriptions)
    .values({ facilityId, ...terms })
    .onConflictDoUpdate({ target: subscriptions.facilityId, set: terms });
  await closeRequests(tx, facilityId);
}

/** One open request for each facility: asking again replaces it. */
export async function saveRequest(db: Database, owner: Owner, planId: string | null) {
  const values = { planId, requestedBy: owner.name, requestedAt: sql`now()` };
  await db
    .insert(planRequests)
    .values({ facilityId: owner.facilityId, ...values })
    .onConflictDoUpdate({ target: planRequests.facilityId, targetWhere: sql`handled_at is null`, set: values });
}

export async function findRequest(db: Db, owner: Owner) {
  const [row] = await db
    .select({ plan: plans.name, at: momentText(planRequests.requestedAt, owner.timezone) })
    .from(planRequests)
    .leftJoin(plans, eq(plans.id, planRequests.planId))
    .where(and(eq(planRequests.facilityId, owner.facilityId), isNull(planRequests.handledAt)));
  return row ?? null;
}

export const findInvoices = (db: Db, facilityId: string) =>
  db
    .select({ id: invoices.id, date: invoices.issuedOn, amount: invoices.amount, status: invoices.status })
    .from(invoices)
    .where(eq(invoices.facilityId, facilityId))
    .orderBy(desc(invoices.issuedOn), desc(invoices.id))
    .limit(60);

/** For whoever runs SportVenue, who knows an owner by their email. */
export async function findFacilityOf(db: Db, email: string) {
  const [row] = await db.select({ facilityId: users.facilityId }).from(users).where(eq(users.email, email));
  return row?.facilityId ?? null;
}

/** What needs a decision of whoever runs SportVenue. */
export async function findUndecided(db: Database) {
  const [unapproved, [withoutPlan]] = await Promise.all([
    db
      .select({ name: sql<string>`'plan ' || ${plans.name}` })
      .from(plans)
      .where(and(plans.active, eq(plans.approved, false)))
      .unionAll(
        db
          .select({ name: sql<string>`'opportunity rule ' || ${opportunityRules.kind}` })
          .from(opportunityRules)
          .where(sql`${opportunityRules.enabled} and not ${opportunityRules.approved}`),
      ),
    db
      .select({ n: count() })
      .from(users)
      .leftJoin(subscriptions, and(eq(subscriptions.facilityId, users.facilityId), isNotNull(subscriptions.termsFixedAt)))
      .where(and(eq(users.status, 'ACTIVE'), isNull(subscriptions.facilityId))),
  ]);
  return { unapproved: unapproved.map((row) => row.name), facilitiesWithoutPlan: withoutPlan!.n };
}
