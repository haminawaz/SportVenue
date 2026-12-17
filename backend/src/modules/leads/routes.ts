import { Router } from 'express';

import { clientIp } from '../../http/security.ts';
import { parse } from '../../http/validation.ts';
import { leadBody } from './schemas.ts';
import type { LeadService } from './service.ts';

export function leadRoutes({ leads }: { leads: LeadService }) {
  const router = Router();

  router.post('/api/leads', async (req, res) => {
    res.status(201).json(await leads.save(parse(leadBody, req.body), clientIp(req)));
  });

  return router;
}
