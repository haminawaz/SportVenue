import { Router } from 'express';
import { z } from 'zod';

import type { Database } from '../../db/client.ts';
import { users } from '../../db/schema/index.ts';
import { adminOf, requireAdmin } from '../../http/adminSession.ts';
import { invalid } from '../../http/errors.ts';
import { email, optionalText } from '../../http/fields.ts';
import { idParam } from '../../http/owner.ts';
import { pageQuery } from '../../http/paging.ts';
import { clientIp } from '../../http/security.ts';
import type { SessionCookie } from '../../http/sessionCookie.ts';
import { parse } from '../../http/validation.ts';
import { PHASES } from '../billing/repository.ts';
import { ACTIONS, listAudit } from './audit.ts';
import type { AdminAuth } from './auth.ts';
import { APPROVALS, dashboard, findOwner, listOwners, type Approval, type OwnersAdmin } from './owners.ts';
import { listPlans, planBody, type PlansAdmin } from './plans.ts';
import { listRequests, REQUEST_STATUSES } from './requests.ts';
import { listRules, ruleBody, saveRule } from './rules.ts';
import { subscriptionHistory, type SubscriptionsAdmin } from './subscriptions.ts';

const text = z.string().trim().max(100).optional();
/** A filter that is not one of the choices is an error. Ignoring it would show everything, which misleads. */
const moment = z.iso
  .datetime('Choose a valid date.')
  .transform((v) => new Date(v))
  .optional();

const ownersQuery = z.object({
  q: text,
  status: z.enum(users.status.enumValues, 'Choose a status.').optional(),
  approval: z.enum(Object.keys(APPROVALS) as [Approval, ...Approval[]], 'Choose a status.').optional(),
  from: moment,
  to: moment,
  phase: z.enum(PHASES, 'Choose a status.').optional(),
  planId: z.uuid('Choose a plan.').optional(),
  requested: z
    .literal('true')
    .transform(() => true)
    .optional(),
  sort: z.enum(['newest', 'oldest', 'name', 'ends']).catch('newest').default('newest'),
});

const requestsQuery = z.object({ q: text, status: z.enum(REQUEST_STATUSES, 'Choose a status.').default('OPEN') });

const auditQuery = z.object({ q: text, action: z.enum(ACTIONS, 'Choose an action.').optional(), targetId: z.uuid('Choose an owner.').optional(), from: moment, to: moment });

const signInBody = z.object({ email, password: z.string('Enter your password.').min(1, 'Enter your password.') });

const passwordBody = z.object({
  currentPassword: z.string('Enter your current password.').min(1, 'Enter your current password.'),
  newPassword: z.string('Enter a new password.').min(1, 'Enter a new password.'),
  confirmPassword: z.string('Enter the new password again.').min(1, 'Enter the new password again.'),
});

const reason = optionalText(300).transform((v) => v ?? null);
const reasonBody = z.object({ reason });
const version = z.iso
  .datetime('Reload and try again.')
  .nullable()
  .transform((v) => (v ? new Date(v) : null));
/** Both say what was on the screen: renewing or giving a plan also answers the open request. */
const renewBody = z.object({ version, requestedAt: version });
const assignBody = renewBody.extend({ planId: z.uuid('Choose a plan.'), as: z.enum(['TRIALING', 'ACTIVE'], 'Choose a trial or a paid plan.') });
const activeBody = z.object({ active: z.boolean().default(true) });
const signUpPlanBody = z.object({ planId: z.uuid('Choose a plan.').nullable() });

type Dependencies = { db: Database; auth: AdminAuth; cookie: SessionCookie; owners: OwnersAdmin; subscriptions: SubscriptionsAdmin; plans: PlansAdmin };

/** Everything under /api/admin. Only signing in and out is open. The rest is below the guard. */
export function adminRoutes({ db, auth, cookie, owners, subscriptions, plans }: Dependencies) {
  const router = Router();

  router.post('/auth/sign-in', async (req, res) => {
    const credentials = parse(signInBody, req.body);
    cookie.set(res, await auth.signIn({ ...credentials, ip: clientIp(req), currentToken: cookie.read(req) }));
    res.status(204).end();
  });
  router.post('/auth/sign-out', async (req, res) => {
    const token = cookie.read(req);
    if (token) await auth.signOut(token);
    cookie.clear(res);
    res.status(204).end();
  });

  // Closed by default: everything below this line needs the Super Admin's session, also an address that does not exist.
  router.use(requireAdmin({ cookie, resolveSession: (token) => auth.resolveSession(token) }));

  router.get('/me', async (req, res) => {
    res.json(await auth.profile(adminOf(req)));
  });
  router.post('/me/password', async (req, res) => {
    const { confirmPassword, ...passwords } = parse(passwordBody, req.body);
    if (confirmPassword !== passwords.newPassword) throw invalid({ confirmPassword: 'The two new passwords are not the same.' });
    cookie.set(res, await auth.changePassword(adminOf(req), passwords, clientIp(req)));
    res.status(204).end();
  });

  router.get('/dashboard', async (_req, res) => {
    res.json(await dashboard(db));
  });

  router.get('/owners', async (req, res) => {
    res.json(await listOwners(db, parse(ownersQuery, req.query), parse(pageQuery(25), req.query)));
  });
  router.get('/owners/:id', async (req, res) => {
    res.json(await findOwner(db, idParam(req, 'Owner')));
  });
  router.post('/owners/:id/approve', async (req, res) => {
    res.json(await owners.approve(adminOf(req), idParam(req, 'Owner')));
  });
  router.post('/owners/:id/reject', async (req, res) => {
    res.json(await owners.reject(adminOf(req), idParam(req, 'Owner'), parse(reasonBody, req.body ?? {}).reason));
  });
  router.post('/owners/:id/suspend', async (req, res) => {
    await owners.suspend(adminOf(req), idParam(req, 'Owner'), parse(reasonBody, req.body ?? {}).reason);
    res.status(204).end();
  });
  router.post('/owners/:id/reactivate', async (req, res) => {
    await owners.reactivate(adminOf(req), idParam(req, 'Owner'));
    res.status(204).end();
  });

  router.get('/owners/:id/subscription/history', async (req, res) => {
    res.json(await subscriptionHistory(db, idParam(req, 'Owner'), parse(pageQuery(20), req.query)));
  });
  router.post('/owners/:id/subscription/assign', async (req, res) => {
    res.json(await subscriptions.assign(adminOf(req), idParam(req, 'Owner'), parse(assignBody, req.body)));
  });
  router.post('/owners/:id/subscription/renew', async (req, res) => {
    res.json(await subscriptions.renew(adminOf(req), idParam(req, 'Owner'), parse(renewBody, req.body)));
  });
  router.post('/owners/:id/subscription/cancel', async (req, res) => {
    const input = parse(z.object({ version, reason }), req.body);
    res.json(await subscriptions.cancel(adminOf(req), idParam(req, 'Owner'), input.version, input.reason));
  });

  router.get('/renewal-requests', async (req, res) => {
    res.json(await listRequests(db, parse(requestsQuery, req.query), parse(pageQuery(25), req.query)));
  });

  router.get('/plans', async (_req, res) => {
    res.json(await listPlans(db));
  });
  router.post('/plans', async (req, res) => {
    res.status(201).json(await plans.create(adminOf(req), parse(planBody, req.body), parse(activeBody, req.body).active));
  });
  router.put('/plans/for-new-owners', async (req, res) => {
    await plans.chooseForSignUps(adminOf(req), parse(signUpPlanBody, req.body).planId);
    res.status(204).end();
  });
  router.put('/plans/:id', async (req, res) => {
    await plans.edit(adminOf(req), idParam(req, 'Plan'), parse(planBody, req.body));
    res.status(204).end();
  });
  for (const action of ['approve', 'activate', 'deactivate'] as const) {
    router.post(`/plans/:id/${action}`, async (req, res) => {
      await plans[action](adminOf(req), idParam(req, 'Plan'));
      res.status(204).end();
    });
  }

  router.get('/opportunity-rules', async (_req, res) => {
    res.json(await listRules(db));
  });
  router.put('/opportunity-rules/:kind', async (req, res) => {
    res.json(await saveRule(db, adminOf(req), req.params.kind, parse(ruleBody, req.body)));
  });

  router.get('/audit', async (req, res) => {
    res.json(await listAudit(db, parse(auditQuery, req.query), parse(pageQuery(30), req.query)));
  });

  return router;
}
