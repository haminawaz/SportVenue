import { Router } from 'express';
import type { Logger } from 'pino';

import type { Config } from '../../config/env.ts';
import type { Database } from '../../db/client.ts';
import { handleNotFound } from '../../http/errors.ts';
import { useSecurity } from '../../http/security.ts';
import { createSessionCookie } from '../../http/sessionCookie.ts';
import type { Background } from '../../lib/background.ts';
import type { RateLimits, RequestLimiter } from '../../lib/rateLimits.ts';
import type { Mailer } from '../../mail/mailer.ts';
import type { AuthService } from '../auth/service.ts';
import type { BillingService } from '../billing/service.ts';
import { createAdminAuth } from './auth.ts';
import { createOwnersAdmin } from './owners.ts';
import { createPlansAdmin } from './plans.ts';
import { adminRoutes } from './routes.ts';
import { createSubscriptionsAdmin } from './subscriptions.ts';

type Dependencies = {
  admin: NonNullable<Config['admin']>;
  production: boolean;
  db: Database;
  mailer: Mailer;
  auth: AuthService;
  billing: BillingService;
  limits: RateLimits;
  limiter: RequestLimiter;
  background: Background;
  log: Logger;
};

/**
 * The Super Admin's part of the API, to be mounted at /api/admin. Closed in
 * itself: it has its own allowed site, cookie and guard, and no request that
 * comes in here goes on to the routes for owners.
 */
export async function createAdminApi({ admin, production, db, mailer, auth, billing, limits, limiter, background, log }: Dependencies) {
  const cookie = createSessionCookie({ name: 'sportvenue_admin_session', production, sessionTtlMs: admin.sessionTtlMs });
  const router = Router();
  useSecurity(router, { origin: admin.origin, cookie, limiter, log });
  router.use(
    adminRoutes({
      db,
      cookie,
      auth: await createAdminAuth({ db, limits, background, mailer, log, sessionTtlMs: admin.sessionTtlMs }),
      owners: createOwnersAdmin({ db, auth, mailer }),
      subscriptions: createSubscriptionsAdmin({ db, billing }),
      plans: createPlansAdmin({ db }),
    }),
  );
  router.use(handleNotFound);
  return router;
}
