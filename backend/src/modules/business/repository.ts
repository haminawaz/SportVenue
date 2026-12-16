import { and, eq, isNull, sql } from 'drizzle-orm';

import type { Database, Transaction } from '../../db/client.ts';
import { opportunityRules, plans, subscriptions } from '../../db/schema/index.ts';

/** The plan a new facility starts on. */
export async function findSignupPlan(db: Database | Transaction) {
  const [plan] = await db.select().from(plans).where(eq(plans.forSignUps, true));
  if (!plan) throw new Error('No plan is marked for sign-ups: set for_sign_ups on one row in "plans"');
  return plan;
}

/**
 * Gives facilities that signed up while their plan was a placeholder its terms,
 * once it is approved. Their trial starts then. From that moment the terms are
 * theirs, and a later change to the plan does not touch them.
 */
export async function fixTerms(db: Database) {
  const fixed = await db
    .update(subscriptions)
    .set({
      plan: sql`${plans.name}`,
      price: sql`${plans.price}`,
      currency: sql`${plans.currency}`,
      interval: sql`${plans.interval}`,
      courtsLimit: sql`${plans.courtsLimit}`,
      renewsOn: sql`case when ${subscriptions.status} = 'TRIALING' then current_date + ${plans.trialDays}::int else ${subscriptions.renewsOn} end`,
      termsFixedAt: sql`now()`,
    })
    .from(plans)
    .where(and(eq(subscriptions.planId, plans.id), isNull(subscriptions.termsFixedAt), plans.approved))
    .returning({ facilityId: subscriptions.facilityId });
  return fixed.length;
}

/** What is in use but nobody has approved yet, for example "plan Starter". */
export async function findUnapproved(db: Database) {
  const rows = await db
    .select({ name: sql<string>`'plan ' || ${plans.name}` })
    .from(plans)
    .where(and(plans.active, eq(plans.approved, false)))
    .unionAll(
      db
        .select({ name: sql<string>`'opportunity rule ' || ${opportunityRules.kind}` })
        .from(opportunityRules)
        .where(sql`${opportunityRules.enabled} and not ${opportunityRules.approved}`),
    );
  return rows.map((row) => row.name);
}
