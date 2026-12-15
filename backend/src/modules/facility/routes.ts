import { Router } from 'express';

import { ownerOf } from '../../http/owner.ts';
import { parse } from '../../http/validation.ts';
import { facilityPatch, hoursBody } from './schemas.ts';
import type { FacilityService } from './service.ts';

export function facilityRoutes({ facility }: { facility: FacilityService }) {
  const router = Router();

  router.get('/api/facility', async (req, res) => {
    res.json(await facility.get(ownerOf(req)));
  });

  router.patch('/api/facility', async (req, res) => {
    res.json(await facility.update(ownerOf(req), parse(facilityPatch, req.body)));
  });

  router.put('/api/facility/hours', async (req, res) => {
    res.json(await facility.updateHours(ownerOf(req), parse(hoursBody, req.body)));
  });

  return router;
}
