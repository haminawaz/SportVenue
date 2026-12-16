import { Router } from 'express';
import { z } from 'zod';

import { amount, optionalText } from '../../http/fields.ts';
import { idParam, ownerOf } from '../../http/owner.ts';
import { parse } from '../../http/validation.ts';
import type { CreditService } from './service.ts';

const convertBody = z.object({
  amount: amount('Enter an amount above zero.'),
  /** Credit instead of money is the customer's choice, so the owner has to say that they asked. */
  agreed: z.literal(true, 'Confirm that the customer agrees.'),
  note: optionalText(300),
});

const payBody = z.object({ amount: amount('Enter an amount above zero.') });

export function creditRoutes({ credits }: { credits: CreditService }) {
  const router = Router();

  router.get('/api/customers/:id/credits', async (req, res) => {
    res.json(await credits.list(ownerOf(req), idParam(req, 'Customer')));
  });
  router.post('/api/bookings/:id/credits', async (req, res) => {
    res.status(201).json(await credits.convert(ownerOf(req), idParam(req, 'Booking'), parse(convertBody, req.body)));
  });
  router.post('/api/bookings/:id/credit-payments', async (req, res) => {
    res.status(201).json(await credits.pay(ownerOf(req), idParam(req, 'Booking'), parse(payBody, req.body).amount));
  });

  return router;
}
