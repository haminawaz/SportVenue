import { Router } from 'express';
import { z } from 'zod';

import { opportunityStatus } from '../../db/schema/index.ts';
import { optionalText } from '../../http/fields.ts';
import { idParam, ownerOf } from '../../http/owner.ts';
import { parse } from '../../http/validation.ts';
import type { OpportunityStatus } from './repository.ts';
import type { OpportunityService } from './service.ts';

const isStatus = (value: string): value is OpportunityStatus => (opportunityStatus.enumValues as readonly string[]).includes(value);

const listQuery = z.object({
  status: z
    .string()
    .transform((v) => v.split(',').filter(isStatus))
    .optional(),
});

const noteBody = z.object({ note: optionalText(300) });

const ACTIONS = { start: 'IN_PROGRESS', resolve: 'RESOLVED', dismiss: 'DISMISSED', reopen: 'OPEN' } as const;

export function opportunityRoutes({ opportunities }: { opportunities: OpportunityService }) {
  const router = Router();

  router.get('/api/opportunities', async (req, res) => {
    res.json(await opportunities.list(ownerOf(req), parse(listQuery, req.query).status));
  });
  router.get('/api/opportunities/:id', async (req, res) => {
    res.json(await opportunities.get(ownerOf(req), idParam(req, 'Opportunity')));
  });
  for (const [action, status] of Object.entries(ACTIONS)) {
    router.post(`/api/opportunities/:id/${action}`, async (req, res) => {
      const { note } = parse(noteBody, req.body ?? {});
      res.json(await opportunities.move(ownerOf(req), idParam(req, 'Opportunity'), status, note ?? null));
    });
  }

  return router;
}
