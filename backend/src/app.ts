import express, { type RequestHandler } from 'express';
import { pino, type Logger } from 'pino';

import type { Config } from './config/env.ts';
import type { Database } from './db/client.ts';
import { loggableError } from './db/errors.ts';
import { requireSession } from './http/authenticate.ts';
import { handleErrors, handleNotFound } from './http/errors.ts';
import { useSecurity } from './http/security.ts';
import { createSessionCookie } from './http/sessionCookie.ts';
import { createBackground } from './lib/background.ts';
import { createRateLimits, createRequestLimiter } from './lib/rateLimits.ts';
import type { Mailer } from './mail/mailer.ts';
import { accountRoutes, publicAuthRoutes } from './modules/auth/routes.ts';
import { createAuthService } from './modules/auth/service.ts';
import { healthRoutes } from './modules/health/routes.ts';

const REQUESTS_PER_MINUTE_PER_IP = 300;

/** One line per request, with the route's pattern and never the URL: reset links carry their token in it. */
const logRequests =
  (log: Logger): RequestHandler =>
  (req, res, next) => {
    const start = performance.now();
    res.on('finish', () => {
      const route = (req.route as { path?: string } | undefined)?.path;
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

/** Builds the Express app without starting it. `settle` waits for emails that are still being sent. */
export async function buildApp({ config, db, mailer, logStream }: Options) {
  const log = pino({ level: config.logLevel, serializers: { err: loggableError } }, logStream ?? process.stdout);

  // An idle connection can break at any time. Without a listener, that would end the process.
  db.$client.on('error', (err) => log.error({ err }, 'Idle database connection lost'));

  const background = createBackground(log);
  const cookie = createSessionCookie(config);
  const auth = await createAuthService({ config, db, mailer, limits: createRateLimits(db.$client), background, log });

  const app = express();
  app.disable('x-powered-by');
  app.disable('etag');
  app.set('trust proxy', config.trustProxy);

  app.use(logRequests(log));
  useSecurity(app, { config, cookie, limiter: createRequestLimiter(REQUESTS_PER_MINUTE_PER_IP, 60), log });

  // Open to visitors. Think twice before adding a line here.
  app.use(healthRoutes({ db }));
  app.use(publicAuthRoutes({ auth, cookie }));

  // Closed by default: everything below this line needs a session. New modules go here.
  app.use(requireSession({ cookie, resolveSession: auth.resolveSession }));
  app.use(accountRoutes());

  app.use(handleNotFound);
  app.use(handleErrors(log));

  return { app, log, settle: () => background.settle() };
}
