import { Router } from 'express';
import type { Logger } from 'pino';

import type { Config } from './config/env.ts';
import type { Database } from './db/client.ts';
import { requireSession } from './http/authenticate.ts';
import { requirePlan } from './http/planGuard.ts';
import { useSecurity } from './http/security.ts';
import { createSessionCookie } from './http/sessionCookie.ts';
import type { Background } from './lib/background.ts';
import type { RateLimits, RequestLimiter } from './lib/rateLimits.ts';
import type { Mailer } from './mail/mailer.ts';
import { analyticsRoutes } from './modules/analytics/routes.ts';
import { createAnalyticsService } from './modules/analytics/service.ts';
import { accountRoutes, publicAuthRoutes } from './modules/auth/routes.ts';
import type { AuthService } from './modules/auth/service.ts';
import { billingRoutes } from './modules/billing/routes.ts';
import type { BillingService } from './modules/billing/service.ts';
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
import type { NotificationService } from './modules/notifications/service.ts';
import { opportunityRoutes } from './modules/opportunities/routes.ts';
import { createOpportunityService } from './modules/opportunities/service.ts';
import { paymentRoutes } from './modules/payments/routes.ts';
import { createPaymentService } from './modules/payments/service.ts';
import { pricingRoutes } from './modules/pricing/routes.ts';
import { createPricingService } from './modules/pricing/service.ts';

type Dependencies = {
  config: Config;
  db: Database;
  mailer: Mailer;
  auth: AuthService;
  billing: BillingService;
  notifications: NotificationService;
  limits: RateLimits;
  limiter: RequestLimiter;
  background: Background;
  log: Logger;
};

/**
 * The API of the web app: what visitors may use, then everything an owner
 * does. The order is the security: nothing below `requireSession` is open.
 */
export function createOwnerApi({ config, db, mailer, auth, billing, notifications, limits, limiter, background, log }: Dependencies) {
  const cookie = createSessionCookie({ name: 'sportvenue_session', production: config.production, sessionTtlMs: config.sessionTtlMs });
  const router = Router();
  useSecurity(router, { origin: config.webOrigin, cookie, limiter, log });

  // Open to visitors. Think twice before adding a line here.
  router.use(healthRoutes({ db }));
  router.use(publicAuthRoutes({ auth, cookie }));
  router.use(leadRoutes({ leads: createLeadService({ config, db, mailer, limits, background }) }));

  // Closed by default: everything below this line needs a session. New modules go here.
  router.use(requireSession({ cookie, resolveSession: auth.resolveSession }));
  // Once a trial is over, only what planGuard.ts lists can still be changed.
  router.use(requirePlan(billing));
  router.use(accountRoutes({ auth }));
  router.use(facilityRoutes({ facility: createFacilityService({ db }) }));
  router.use(courtRoutes({ courts: createCourtService({ db }) }));
  router.use(customerRoutes({ customers: createCustomerService({ db }) }));
  const bookings = createBookingService({ db, mailer, limits, notifications });
  router.use(bookingRoutes({ bookings }));
  router.use(creditRoutes({ credits: createCreditService({ db, bookings }) }));
  router.use(paymentRoutes({ payments: createPaymentService({ db, notifications }) }));
  router.use(pricingRoutes({ pricing: createPricingService({ db }) }));
  router.use(analyticsRoutes({ analytics: createAnalyticsService({ db }) }));
  router.use(opportunityRoutes({ opportunities: createOpportunityService({ db }) }));
  router.use(notificationRoutes({ notifications }));
  router.use(billingRoutes({ billing }));
  router.use(helpRoutes({ help: createHelpService({ db }) }));
  router.use(exportRoutes({ db, limits, log }));
  return router;
}
