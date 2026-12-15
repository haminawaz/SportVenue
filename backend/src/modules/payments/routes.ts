import { Router } from 'express';

import { idParam, ownerOf } from '../../http/owner.ts';
import { pageQuery } from '../../http/paging.ts';
import { parse } from '../../http/validation.ts';
import { outstandingQuery, paymentInput, paymentsQuery } from './schemas.ts';
import type { PaymentService } from './service.ts';

export function paymentRoutes({ payments }: { payments: PaymentService }) {
  const router = Router();

  router.get('/api/payments', async (req, res) => {
    res.json(await payments.list(ownerOf(req), parse(paymentsQuery, req.query), parse(pageQuery(), req.query)));
  });
  router.get('/api/payments/outstanding', async (req, res) => {
    res.json(await payments.outstanding(ownerOf(req), parse(outstandingQuery, req.query), parse(pageQuery(), req.query)));
  });
  router.get('/api/payments/:id', async (req, res) => {
    res.json(await payments.get(ownerOf(req), idParam(req, 'Payment')));
  });
  router.post('/api/payments', async (req, res) => {
    res.status(201).json(await payments.record(ownerOf(req), parse(paymentInput, req.body)));
  });

  return router;
}
