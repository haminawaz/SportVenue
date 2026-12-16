import { Router } from 'express';
import { z } from 'zod';

import { authOf } from '../../http/authenticate.ts';
import { ownerOf } from '../../http/owner.ts';
import { parse } from '../../http/validation.ts';
import type { BillingService } from './service.ts';

const requestBody = z.object({
  planId: z
    .uuid('Choose a plan.')
    .nullish()
    .transform((v) => v ?? null),
});

export function billingRoutes({ billing }: { billing: BillingService }) {
  const router = Router();

  router.get('/api/billing/subscription', async (req, res) => {
    res.json(await billing.subscription(ownerOf(req)));
  });
  router.get('/api/billing/plans', async (_req, res) => {
    res.json(await billing.offers());
  });
  router.post('/api/billing/requests', async (req, res) => {
    res.status(201).json(await billing.request(ownerOf(req), authOf(req).user.email, parse(requestBody, req.body ?? {}).planId));
  });

  return router;
}
