import { count, desc, eq } from 'drizzle-orm';
import { Router } from 'express';

import type { Database } from '../../db/client.ts';
import { courts, invoices, subscriptions } from '../../db/schema/index.ts';
import { notFound } from '../../http/errors.ts';
import { ownerOf } from '../../http/owner.ts';

/** The plan, its use and its invoices. The app only shows these: there is nothing to change, so there is no service. */
export function billingRoutes({ db }: { db: Database }) {
  const router = Router();

  router.get('/api/billing/subscription', async (req, res) => {
    const { facilityId } = ownerOf(req);
    const [[plan], [used], bills] = await Promise.all([
      db.select().from(subscriptions).where(eq(subscriptions.facilityId, facilityId)),
      db.select({ n: count() }).from(courts).where(eq(courts.facilityId, facilityId)),
      db
        .select({ id: invoices.id, date: invoices.issuedOn, amount: invoices.amount, status: invoices.status })
        .from(invoices)
        .where(eq(invoices.facilityId, facilityId))
        .orderBy(desc(invoices.issuedOn), desc(invoices.id))
        .limit(60),
    ]);
    if (!plan) throw notFound('Subscription');
    const { cardBrand, cardLast4, cardExpires } = plan;
    res.json({
      plan: plan.plan,
      status: plan.status,
      price: plan.price,
      currency: plan.currency,
      interval: plan.interval,
      renewsOn: plan.renewsOn,
      courtsLimit: plan.courtsLimit,
      courtsUsed: used!.n,
      ...(cardBrand && { paymentMethod: { brand: cardBrand, last4: cardLast4, expires: cardExpires } }),
      invoices: bills,
    });
  });

  return router;
}
