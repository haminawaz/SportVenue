import express, { type RequestHandler } from 'express';
import { pino, type Logger } from 'pino';

import type { Config } from './config/env.ts';
import type { Database } from './db/client.ts';
import { loggableError } from './db/errors.ts';
import { handleErrors, handleNotFound } from './http/errors.ts';
import { createJobs } from './jobs/jobs.ts';
import { createBackground } from './lib/background.ts';
import { createRateLimits, createRequestLimiter } from './lib/rateLimits.ts';
import type { Mailer } from './mail/mailer.ts';
import { createAdminApi } from './modules/admin/api.ts';
import { createAuthService } from './modules/auth/service.ts';
import { createBillingService } from './modules/billing/service.ts';
import { createNotificationService } from './modules/notifications/service.ts';
import { createOwnerApi } from './routes.ts';

const REQUESTS_PER_MINUTE_PER_IP = 300;

/** One line per request, with the route's pattern and never the URL: reset links carry their token in it. */
const logRequests =
  (log: Logger): RequestHandler =>
  (req, res, next) => {
    const start = performance.now();
    res.on('finish', () => {
      const path = (req.route as { path?: string } | undefined)?.path;
      const route = path && req.baseUrl + path;
      log.info({ method: req.method, route, status: res.statusCode, ms: Math.round(performance.now() - start) }, 'Request');
    });
    next();
  };

type Options = {
  config: Config;
  db: Database;
  mailer: Mailer;
  /** Where the log goes. Standard output unless a test wants to read it. */
  logStream?: { write: (line: string) => void };
};

/** Builds the Express app without starting it. `settle` waits for emails that are still being sent, and `jobs` run only when called. */
export async function buildApp({ config, db, mailer, logStream }: Options) {
  const log = pino({ level: config.logLevel, serializers: { err: loggableError } }, logStream ?? process.stdout);

  // An idle connection can break at any time. Without a listener, that would end the process.
  db.$client.on('error', (err) => log.error({ err }, 'Idle database connection lost'));

  const background = createBackground(log);
  const limits = createRateLimits(db.$client);
  const auth = await createAuthService({ config, db, mailer, limits, background, log });
  const notifications = createNotificationService({ config, db, mailer, background });
  const billing = createBillingService({ config, db, mailer, limits, notifications, background });

  const app = express();
  app.disable('x-powered-by');
  app.disable('etag');
  app.set('trust proxy', config.trustProxy);

  app.use(logRequests(log));
  const limiter = createRequestLimiter(REQUESTS_PER_MINUTE_PER_IP, 60);

  // First, because it has its own allowed site, cookie and guard. Nothing it gets goes on to the routes below.
  if (config.admin) app.use('/api/admin', await createAdminApi({ admin: config.admin, production: config.production, db, mailer, auth, billing, limits, limiter, background, log }));

  app.use(createOwnerApi({ config, db, mailer, auth, billing, notifications, limits, limiter, background, log }));

  app.use(handleNotFound);
  app.use(handleErrors(log));

  return { app, log, auth, billing, jobs: createJobs({ db, notifications, log }), settle: () => background.settle() };
}
