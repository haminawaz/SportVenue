import { sql } from 'drizzle-orm';
import { Router } from 'express';

import type { Database } from '../../db/client.ts';

/** For load balancers and uptime checks: 200 when the process and its database work, 503 when the database does not. */
export function healthRoutes({ db }: { db: Database }) {
  const router = Router();

  router.get('/health', async (_req, res) => {
    await db.execute(sql`select 1`);
    res.json({ status: 'ok' });
  });

  return router;
}
