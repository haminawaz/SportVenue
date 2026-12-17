import express, { type RequestHandler } from 'express';
import { pino, type Logger } from 'pino';

import type { Config } from './config/env.ts';
import type { Database } from './db/client.ts';
import { loggableError } from './db/errors.ts';
import { requireSession } from './http/authenticate.ts';
import { handleErrors, handleNotFound } from './http/errors.ts';
import { requirePlan } from './http/planGuard.ts';
import { useSecurity } from './http/security.ts';
import { createSessionCookie } from './http/sessionCookie.ts';
import { createJobs } from './jobs/jobs.ts';
import { createBackground } from './lib/background.ts';
import { createRateLimits, createRequestLimiter } from './lib/rateLimits.ts';
import type { Mailer } from './mail/mailer.ts';
import { createAdminApi } from './modules/admin/api.ts';
import { analyticsRoutes } from './modules/analytics/routes.ts';
import { createAnalyticsService } from './modules/analytics/service.ts';
import { accountRoutes, publicAuthRoutes } from './modules/auth/routes.ts';
import { createAuthService } from './modules/auth/service.ts';
import { billingRoutes } from './modules/billing/routes.ts';
import { createBillingService } from './modules/billing/service.ts';
import { bookingRoutes } from './modules/bookings/routes.ts';
import { createBookingService } from './modules/bookings/service.ts';
import { courtRoutes } from './modules/courts/routes.ts';
import { createCourtService } from './modules/courts/service.ts';
import { creditRoutes } from './modules/credits/routes.ts';
import { createCreditService } from './modules/credits/service.ts';
import { customerRoutes } from './modules/customers/routes.ts';
import { createCustomerService } from './modules/customers/service.ts';
import { exportRoutes } from './modules/export/routes.ts';
import { facilityRoutes } from './modules/facility/routes.ts';
import { createFacilityService } from './modules/facility/service.ts';
import { healthRoutes } from './modules/health/routes.ts';
import { helpRoutes } from './modules/help/routes.ts';
import { createHelpService } from './modules/help/service.ts';
import { leadRoutes } from './modules/leads/routes.ts';
import { createLeadService } from './modules/leads/service.ts';
import { notificationRoutes } from './modules/notifications/routes.ts';
import { createNotificationService } from './modules/notifications/service.ts';
import { opportunityRoutes } from './modules/opportunities/routes.ts';
import { createOpportunityService } from './modules/opportunities/service.ts';
import { paymentRoutes } from './modules/payments/routes.ts';
import { createPaymentService } from './modules/payments/service.ts';
import { pricingRoutes } from './modules/pricing/routes.ts';
import { createPricingService } from './modules/pricing/service.ts';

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
  const cookie = createSessionCookie({ name: 'sportvenue_session', production: config.production, sessionTtlMs: config.sessionTtlMs });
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

  useSecurity(app, { origin: config.webOrigin, cookie, limiter, log });

  // Open to visitors. Think twice before adding a line here.
  app.use(healthRoutes({ db }));
  app.use(publicAuthRoutes({ auth, cookie }));
  app.use(leadRoutes({ leads: createLeadService({ config, db, mailer, limits, background }) }));

  // Closed by default: everything below this line needs a session. New modules go here.
  app.use(requireSession({ cookie, resolveSession: auth.resolveSession }));
  // Once a trial is over, only what planGuard.ts lists can still be changed.
  app.use(requirePlan(billing));
  app.use(accountRoutes({ auth }));
  app.use(facilityRoutes({ facility: createFacilityService({ db }) }));
  app.use(courtRoutes({ courts: createCourtService({ db }) }));
  app.use(customerRoutes({ customers: createCustomerService({ db }) }));
  const bookings = createBookingService({ db, mailer, limits, notifications });
  app.use(bookingRoutes({ bookings }));
  app.use(creditRoutes({ credits: createCreditService({ db, bookings }) }));
  app.use(paymentRoutes({ payments: createPaymentService({ db, notifications }) }));
  app.use(pricingRoutes({ pricing: createPricingService({ db }) }));
  app.use(analyticsRoutes({ analytics: createAnalyticsService({ db }) }));
  app.use(opportunityRoutes({ opportunities: createOpportunityService({ db }) }));
  app.use(notificationRoutes({ notifications }));
  app.use(billingRoutes({ billing }));
  app.use(helpRoutes({ help: createHelpService({ db }) }));
  app.use(exportRoutes({ db, limits, log }));

  app.use(handleNotFound);
  app.use(handleErrors(log));

  return { app, log, auth, billing, jobs: createJobs({ db, notifications, log }), settle: () => background.settle() };
}
