import { and, asc, eq, isNotNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';

import { inTransaction, type Database, type Transaction } from '../../db/client.ts';
import { isUniqueViolation } from '../../db/errors.ts';
import { billingInterval, plans, subscriptions } from '../../db/schema/index.ts';
import type { Admin } from '../../http/adminSession.ts';
import { conflict, invalid, notFound } from '../../http/errors.ts';
import { currency, line } from '../../http/fields.ts';
import { round2 } from '../../lib/money.ts';
import { actAs, type Plan } from '../billing/repository.ts';
import { record, type AuditAction } from './audit.ts';
import { actorName } from './owners.ts';

const whole = (min: number, max: number) => {
  const message = `Enter a whole number from ${min} to ${max}.`;
  return z.number(message).int(message).min(min, message).max(max, message);
};

/** The limits are those of the table, so the form hears about them before the database does. */
export const planBody = z.object({
  name: line('Enter a name.', 1, 60),
  price: z.number('Enter a price.').min(0, 'Enter a price.').max(1_000_000, 'That price is too high.').transform(round2),
  currency,
  interval: z.enum(billingInterval.enumValues, 'Choose months or years.'),
  intervalCount: whole(1, 60),
  trialDays: whole(0, 365),
  graceDays: whole(0, 90),
  courtsLimit: whole(1, 10_000),
});
export type PlanInput = z.output<typeof planBody>;

/** Every plan, with how many facilities are on it. */
export function listPlans(db: Database) {
  return db
    .select({
      id: plans.id,
      name: plans.name,
      price: plans.price,
      currency: plans.currency,
      interval: plans.interval,
      intervalCount: plans.intervalCount,
      trialDays: plans.trialDays,
      graceDays: plans.graceDays,
      courtsLimit: plans.courtsLimit,
      active: plans.active,
      approved: plans.approved,
      forSignUps: plans.forSignUps,
      facilities: sql<number>`(select count(*)::int from ${subscriptions} where ${and(eq(subscriptions.planId, plans.id), isNotNull(subscriptions.termsFixedAt))})`,
    })
    .from(plans)
    .orderBy(asc(plans.price), asc(plans.name));
}

/** A plan as the audit log shows it. */
const described = ({ name, price, currency: code, interval, intervalCount, trialDays, graceDays, courtsLimit, active, approved, forSignUps }: Plan) => ({
  ...{ name, price, currency: code, interval, intervalCount, trialDays, graceDays, courtsLimit },
  ...{ active, approved, forSignUps },
});

const sameName = () => invalid({ name: 'Another plan already has this name.' });
/** Two plans saved with the same name at the same moment: the database refuses the second. */
const nameTaken = (error: unknown): never => {
  throw isUniqueViolation(error, 'plans_name_unique') ? sameName() : error;
};

export type PlansAdmin = ReturnType<typeof createPlansAdmin>;

/** What is on offer. Nothing here reaches a facility that already has a plan: their terms are a copy. */
export function createPlansAdmin({ db }: { db: Database }) {
  /** The commands find a plan by its name in any case, so two names may not differ only in that. */
  async function checkName(tx: Transaction, name: string, exceptId?: string) {
    const [same] = await tx
      .select({ id: plans.id })
      .from(plans)
      .where(and(sql`lower(${plans.name}) = lower(${name})`, exceptId ? ne(plans.id, exceptId) : undefined));
    if (same) throw sameName();
  }

  /** Changes one plan and writes down what it was and what it is. */
  const change = (admin: Admin, id: string, action: AuditAction, decide: (plan: Plan, tx: Transaction) => Partial<Plan> | Promise<Partial<Plan>>) =>
    inTransaction(db, async (tx) => {
      const [before] = await tx.select().from(plans).where(eq(plans.id, id)).for('update');
      if (!before) throw notFound('Plan');
      const values = await decide(before, tx);
      await actAs(tx, actorName(admin));
      const [after] = await tx.update(plans).set(values).where(eq(plans.id, id)).returning();
      await record(tx, admin, { action, targetType: 'plan', targetId: id, target: after!.name, before: described(before), after: described(after!) });
    }).catch(nameTaken);

  return {
    /** Made by the one who approves plans, so it is approved. */
    create: (admin: Admin, input: PlanInput, active: boolean) =>
      inTransaction(db, async (tx) => {
        await checkName(tx, input.name);
        await actAs(tx, actorName(admin));
        const [plan] = await tx.insert(plans).values({ ...input, active, approved: true }).returning();
        await record(tx, admin, { action: 'PLAN_CREATED', targetType: 'plan', targetId: plan!.id, target: plan!.name, after: described(plan!) });
        return { id: plan!.id };
      }).catch(nameTaken),

    edit: (admin: Admin, id: string, input: PlanInput) =>
      change(admin, id, 'PLAN_EDITED', async (_plan, tx) => {
        await checkName(tx, input.name, id);
        return input;
      }),

    /** For a placeholder, such as the demo plan of an older database: says that its values are real ones. */
    approve: (admin: Admin, id: string) =>
      change(admin, id, 'PLAN_APPROVED', (plan) => {
        if (plan.approved) throw conflict('This plan is approved already.');
        return { approved: true };
      }),

    activate: (admin: Admin, id: string) =>
      change(admin, id, 'PLAN_ACTIVATED', (plan) => {
        if (plan.active) throw conflict('This plan is active already.');
        return { active: true };
      }),

    /** Nobody new gets it. Facilities that are on it keep it, and can renew it. */
    deactivate: (admin: Admin, id: string) =>
      change(admin, id, 'PLAN_DEACTIVATED', (plan) => {
        if (!plan.active) throw conflict('This plan is not active.');
        if (plan.forSignUps) throw conflict('New owners start on this plan. Choose another plan for them first, or none.', 'PLAN_FOR_NEW_OWNERS');
        return { active: false };
      }),

    /** The plan new owners start on when they are approved, or none. */
    chooseForSignUps: (admin: Admin, id: string | null) =>
      inTransaction(db, async (tx) => {
        const all = await tx.select().from(plans).orderBy(asc(plans.id)).for('update');
        const before = all.find((plan) => plan.forSignUps) ?? null;
        const next = all.find((plan) => plan.id === id) ?? null;
        if (id && !next) throw notFound('Plan');
        if (next && (!next.active || !next.approved)) throw conflict(`${next.name} is ${next.approved ? 'not active' : 'not approved'}, so new owners cannot start on it.`, 'PLAN_NOT_OFFERED');
        if (before?.id === next?.id) return;
        await actAs(tx, actorName(admin));
        // Off first: the database allows only one.
        if (before) await tx.update(plans).set({ forSignUps: false }).where(eq(plans.id, before.id));
        if (next) await tx.update(plans).set({ forSignUps: true }).where(eq(plans.id, next.id));
        await record(tx, admin, { action: 'PLAN_FOR_NEW_OWNERS', targetType: 'plan', targetId: (next ?? before)?.id, target: next?.name ?? 'none', before: { plan: before?.name ?? null }, after: { plan: next?.name ?? null } });
      }),
  };
}
