import type { Request, RequestHandler } from 'express';

import { unauthenticated } from './errors.ts';
import type { SessionCookie } from './sessionCookie.ts';

/** The Super Admin, as the database says. Built only from their own session, never from an owner's. */
export type Admin = { id: string; email: string };

declare module 'express-serve-static-core' {
  interface Request {
    /** Set by requireAdmin. Handlers read it with adminOf(). */
    admin?: Admin;
  }
}

type Options = { cookie: SessionCookie; resolveSession: (token: string) => Promise<Admin | null> };

/** The guard of the admin API. There is one administrator, so a valid session is all the permission there is. */
export const requireAdmin =
  ({ cookie, resolveSession }: Options): RequestHandler =>
  async (req, _res, next) => {
    const token = cookie.read(req);
    const admin = token ? await resolveSession(token) : null;
    if (!admin) throw unauthenticated();
    req.admin = admin;
    next();
  };

/** Throws a 401 rather than letting a handler run without one. */
export function adminOf(req: Request): Admin {
  if (!req.admin) throw unauthenticated();
  return req.admin;
}
