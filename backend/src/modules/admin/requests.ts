import { and, asc, count, desc, eq, isNotNull, isNull, or } from 'drizzle-orm';

import type { Database } from '../../db/client.ts';
import { facilities, planRequests, plans, subscriptions, users } from '../../db/schema/index.ts';
import { contains } from '../../db/sql.ts';
import { toPage, type PageRequest } from '../../http/paging.ts';
import { account, fullName, planNow, requestedPlan } from './owners.ts';

/** OPEN waits for an answer. ANSWERED: the facility was renewed or given a plan since, here or with a command. */
export const REQUEST_STATUSES = ['OPEN', 'ANSWERED'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

/**
 * What owners asked for under "Renew or change plan" in the web app. There is
 * one open request for each facility: asking again replaces it. The plan and
 * its dates are those of today, also for a request that was answered.
 */
export async function listRequests(db: Database, { q, status }: { q?: string; status: RequestStatus }, page: PageRequest) {
  const open = status === 'OPEN';
  const where = and(open ? isNull(planRequests.handledAt) : isNotNull(planRequests.handledAt), q ? or(contains(fullName, q), contains(users.email, q), contains(facilities.name, q)) : undefined);
  const { phase, ended, plan, renewsOn, lastDay } = planNow;
  const [items, [total]] = await Promise.all([
    db
      .select({
        id: planRequests.id,
        owner: { id: users.id, name: account.name, email: users.email, status: users.status },
        facilityName: facilities.name,
        ...{ phase, ended, plan, renewsOn, lastDay },
        // Once it is answered, they may be on the plan they asked for. Then only its name says what it was.
        requestedPlan: open ? requestedPlan : plans.name,
        requestedBy: planRequests.requestedBy,
        requestedAt: planRequests.requestedAt,
        answeredAt: planRequests.handledAt,
      })
      .from(planRequests)
      .innerJoin(facilities, eq(facilities.id, planRequests.facilityId))
      .innerJoin(users, eq(users.facilityId, planRequests.facilityId))
      .leftJoin(subscriptions, eq(subscriptions.facilityId, planRequests.facilityId))
      .leftJoin(plans, eq(plans.id, planRequests.planId))
      .where(where)
      // Who has waited the longest comes first.
      .orderBy(open ? asc(planRequests.requestedAt) : desc(planRequests.handledAt), asc(planRequests.id))
      .limit(page.limit)
      .offset(page.offset),
    db.select({ n: count() }).from(planRequests).innerJoin(facilities, eq(facilities.id, planRequests.facilityId)).innerJoin(users, eq(users.facilityId, planRequests.facilityId)).where(where),
  ]);
  return toPage(items, total!.n, page);
}
