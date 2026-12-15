import type { Request, RequestHandler } from 'express';

import type { UserRole } from '../db/schema/index.ts';
import { unauthenticated } from './errors.ts';
import type { SessionCookie } from './sessionCookie.ts';

/** Who is asking, as the database says. Never built from anything the client sent except its session token. */
export type AuthContext = {
  user: { id: string; firstName: string; lastName: string; email: string; phone: string | null; role: UserRole };
  facility: { id: string; name: string; timezone: string; currency: string };
};

declare module 'express-serve-static-core' {
  interface Request {
    /** Set by requireSession. Handlers read it with authOf(). */
    auth?: AuthContext;
  }
}

type Options = { cookie: SessionCookie; resolveSession: (token: string) => Promise<AuthContext | null> };

/** The session guard. Everything registered after it in app.ts needs a valid session. */
export const requireSession =
  ({ cookie, resolveSession }: Options): RequestHandler =>
  async (req, _res, next) => {
    const token = cookie.read(req);
    const auth = token ? await resolveSession(token) : null;
    // A dead cookie is harmless and stays: clearing it here could remove the new
    // one, if the owner signed in again while this request was on its way.
    if (!auth) throw unauthenticated();
    req.auth = auth;
    next();
  };

/** The signed-in user and their facility. Throws a 401 rather than letting a handler run without one. */
export function authOf(req: Request): AuthContext {
  if (!req.auth) throw unauthenticated();
  return req.auth;
}
