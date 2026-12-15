import { Router } from 'express';

import { authOf } from '../../http/authenticate.ts';
import { ownerOf } from '../../http/owner.ts';
import { clientIp } from '../../http/security.ts';
import type { SessionCookie } from '../../http/sessionCookie.ts';
import { parse } from '../../http/validation.ts';
import { emailBody, profileBody, registerBody, resetPasswordBody, signInBody, tokenInput } from './schemas.ts';
import type { AuthService } from './service.ts';

/** The HTTP side of authentication: read the request, call the service, set the cookie, answer. */

/** For visitors. */
export function publicAuthRoutes({ auth, cookie }: { auth: AuthService; cookie: SessionCookie }) {
  const router = Router();

  router.post('/api/auth/sign-in', async (req, res) => {
    const { email, password } = parse(signInBody, req.body);
    const token = await auth.signIn({ email, password, ip: clientIp(req), currentToken: cookie.read(req) });
    cookie.set(res, token);
    res.status(204).end();
  });

  // For visitors too, so signing out also works (and clears the cookie) once the session has expired.
  router.post('/api/auth/sign-out', async (req, res) => {
    const token = cookie.read(req);
    if (token) await auth.signOut(token);
    cookie.clear(res);
    res.status(204).end();
  });

  router.post('/api/auth/register', async (req, res) => {
    await auth.register(parse(registerBody, req.body), clientIp(req));
    res.status(202).json({});
  });

  router.post('/api/auth/verify-email', async (req, res) => {
    res.json(await auth.verifyEmail(parse(tokenInput, req.body).token, clientIp(req)));
  });

  router.post('/api/auth/resend-verification', async (req, res) => {
    await auth.resendVerification(parse(emailBody, req.body).email, clientIp(req));
    res.json({});
  });

  router.post('/api/auth/forgot-password', async (req, res) => {
    await auth.forgotPassword(parse(emailBody, req.body).email, clientIp(req));
    res.json({});
  });

  router.get('/api/auth/reset-password/:token', async (req, res) => {
    res.json(await auth.checkResetLink(parse(tokenInput, req.params).token, clientIp(req)));
  });

  router.post('/api/auth/reset-password', async (req, res) => {
    await auth.resetPassword(parse(resetPasswordBody, req.body), clientIp(req));
    res.status(204).end();
  });

  return router;
}

/** For signed-in owners. */
export function accountRoutes({ auth }: { auth: AuthService }) {
  const router = Router();

  router.get('/api/me', async (req, res) => {
    const { user, facility } = authOf(req);
    const pendingEmail = await auth.pendingEmail(ownerOf(req));
    res.json({ user: { ...user, phone: user.phone ?? undefined }, facility, pendingEmail: pendingEmail ?? undefined });
  });

  router.patch('/api/me', async (req, res) => {
    const { user, facility } = authOf(req);
    const owner = ownerOf(req);
    const { firstName, lastName, phone, email } = parse(profileBody, req.body);
    await auth.updateProfile(owner, user.email, { firstName, lastName, phone, email }, clientIp(req));
    const pendingEmail = await auth.pendingEmail(owner);
    res.json({ user: { ...user, firstName, lastName, phone: phone ?? undefined }, facility, pendingEmail: pendingEmail ?? undefined });
  });

  return router;
}
