import { Router } from 'express';
import type { Logger } from 'pino';

import type { Database } from '../../db/client.ts';
import { authOf } from '../../http/authenticate.ts';
import { ownerOf } from '../../http/owner.ts';
import { todayIn } from '../../lib/localTime.ts';
import type { Limit, RateLimits } from '../../lib/rateLimits.ts';
import { writeZip } from '../../lib/zip.ts';
import { datasets } from './datasets.ts';

/** It reads everything a facility has, so not more often than anybody needs. */
const EXPORTS_PER_FACILITY: Limit = { name: 'export', points: 10, windowSeconds: 60 * 60 };

/** "Riverside Padel Club" as part of a file name. */
const slug = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 40) || 'facility';

/** Everything the facility has, as a ZIP of CSV files. Reading, so it works after a trial or a plan has ended too. */
export function exportRoutes({ db, limits, log }: { db: Database; limits: RateLimits; log: Logger }) {
  const router = Router();

  router.get('/api/export', async (req, res) => {
    const owner = ownerOf(req);
    await limits.consume(EXPORTS_PER_FACILITY, owner.facilityId);
    log.info({ event: 'data_exported', userId: owner.userId }, 'Owner exported their data');
    res.type('application/zip').attachment(`sportvenue-${slug(authOf(req).facility.name)}-${todayIn(owner.timezone)}.zip`);
    try {
      await writeZip(res, datasets(db, owner));
      res.end();
    } catch (error) {
      // The answer has begun, so a status can no longer say it failed. Cutting it off does: half a file must not look whole.
      log.error({ err: error, userId: owner.userId }, 'Export failed');
      res.destroy();
    }
  });

  return router;
}
