import { Router } from 'express';

import { idParam, ownerOf } from '../../http/owner.ts';
import { pageQuery } from '../../http/paging.ts';
import { parse } from '../../http/validation.ts';
import { discountInput, ruleInput, rulesQuery } from './schemas.ts';
import type { PricingService } from './service.ts';

export function pricingRoutes({ pricing }: { pricing: PricingService }) {
  const router = Router();

  router.get('/api/pricing/rules', async (req, res) => {
    res.json(await pricing.rules(ownerOf(req), parse(rulesQuery, req.query).courtId));
  });
  router.post('/api/pricing/rules', async (req, res) => {
    res.status(201).json(await pricing.createRule(ownerOf(req), parse(ruleInput, req.body)));
  });
  router.get('/api/pricing/rules/:id', async (req, res) => {
    res.json(await pricing.rule(ownerOf(req), idParam(req, 'Pricing rule')));
  });
  router.patch('/api/pricing/rules/:id', async (req, res) => {
    res.json(await pricing.updateRule(ownerOf(req), idParam(req, 'Pricing rule'), req.body));
  });
  router.delete('/api/pricing/rules/:id', async (req, res) => {
    await pricing.deleteRule(ownerOf(req), idParam(req, 'Pricing rule'));
    res.status(204).end();
  });

  router.get('/api/pricing/discounts', async (req, res) => {
    res.json(await pricing.discounts(ownerOf(req)));
  });
  router.post('/api/pricing/discounts', async (req, res) => {
    res.status(201).json(await pricing.createDiscount(ownerOf(req), parse(discountInput, req.body)));
  });
  router.get('/api/pricing/discounts/:id', async (req, res) => {
    res.json(await pricing.discount(ownerOf(req), idParam(req, 'Discount')));
  });
  router.patch('/api/pricing/discounts/:id', async (req, res) => {
    res.json(await pricing.updateDiscount(ownerOf(req), idParam(req, 'Discount'), req.body));
  });
  router.delete('/api/pricing/discounts/:id', async (req, res) => {
    await pricing.deleteDiscount(ownerOf(req), idParam(req, 'Discount'));
    res.status(204).end();
  });

  router.get('/api/pricing/history', async (req, res) => {
    res.json(await pricing.history(ownerOf(req), parse(pageQuery(), req.query)));
  });

  return router;
}
