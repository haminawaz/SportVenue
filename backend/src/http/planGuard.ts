import type { RequestHandler } from 'express';

import type { BillingService } from '../modules/billing/service.ts';
import { ownerOf } from './owner.ts';

const ID = '[^/]+';

/**
 * What an owner can still change after their trial: finish what they already
 * have, keep people's details right, look after their own account, and renew.
 * Everything that is not listed is refused, so a new route is too.
 */
const ALWAYS_ALLOWED = [
  // The owner's account
  'PATCH /api/me',
  'PUT /api/me/notification-preferences',
  `POST /api/notifications/(${ID}/(read|unread)|read-all)`,
  'POST /api/billing/requests',
  // Existing bookings and their money
  `POST /api/bookings/${ID}/(cancel|status|refunds|credits|credit-payments)`,
  'POST /api/payments',
  // Only works out a price
  'POST /api/bookings/quote',
  // People can ask a facility to correct or delete what it keeps about them.
  `(PATCH|DELETE) /api/customers/${ID}`,
  `DELETE /api/customers/${ID}/notes/${ID}`,
  // Help
  'POST /api/help/chats',
  `POST /api/help/chats/${ID}/messages`,
  `DELETE /api/help/chats/${ID}`,
].map((route) => new RegExp(`^${route}$`));

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Refuses changes once the facility's trial is over. Reading always works. */
export const requirePlan =
  (billing: Pick<BillingService, 'requireCurrent'>): RequestHandler =>
  async (req, _res, next) => {
    if (READS.has(req.method) || ALWAYS_ALLOWED.some((route) => route.test(`${req.method} ${req.path}`))) return next();
    await billing.requireCurrent(ownerOf(req).facilityId);
    next();
  };
