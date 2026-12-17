import { Router } from 'express';

import { idParam, ownerOf } from '../../http/owner.ts';
import { parse } from '../../http/validation.ts';
import { availabilityQuery, courtInput, courtsQuery } from './schemas.ts';
import type { CourtService } from './service.ts';

export function courtRoutes({ courts }: { courts: CourtService }) {
  const router = Router();

  router.get('/api/courts', async (req, res) => {
    res.json(await courts.list(ownerOf(req), parse(courtsQuery, req.query).status));
  });
  router.post('/api/courts', async (req, res) => {
    res.status(201).json(await courts.create(ownerOf(req), parse(courtInput, req.body)));
  });
  // Before /api/courts/:id, which would take "availability" for an id.
  router.get('/api/courts/availability', async (req, res) => {
    res.json(await courts.availabilityOfAll(ownerOf(req), parse(availabilityQuery, req.query).date));
  });
  router.get('/api/courts/:id', async (req, res) => {
    res.json(await courts.get(ownerOf(req), idParam(req, 'Court')));
  });
  router.patch('/api/courts/:id', async (req, res) => {
    res.json(await courts.update(ownerOf(req), idParam(req, 'Court'), req.body));
  });
  router.delete('/api/courts/:id', async (req, res) => {
    await courts.remove(ownerOf(req), idParam(req, 'Court'));
    res.status(204).end();
  });
  router.get('/api/courts/:id/availability', async (req, res) => {
    res.json(await courts.availability(ownerOf(req), idParam(req, 'Court'), parse(availabilityQuery, req.query).date));
  });

  return router;
}
