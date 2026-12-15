import type { CookieOptions, Request, Response } from 'express';

import type { Config } from '../config/env.ts';

export type SessionCookie = ReturnType<typeof createSessionCookie>;

/** The session cookie: how it is named, read, set and cleared. */
export function createSessionCookie({ production, sessionTtlMs }: Pick<Config, 'production' | 'sessionTtlMs'>) {
  // With the __Host- prefix, browsers refuse the cookie unless it is Secure and belongs to this exact host.
  const name = production ? '__Host-sportvenue_session' : 'sportvenue_session';
  const options: CookieOptions = { path: '/', httpOnly: true, secure: production, sameSite: 'strict' };
  return {
    name,
    read(req: Request): string | undefined {
      // cookie-parser turns values that start with "j:" into objects, so check the type.
      const value = (req.cookies as Record<string, unknown>)[name];
      return typeof value === 'string' && value !== '' ? value : undefined;
    },
    set: (res: Response, token: string) => void res.cookie(name, token, { ...options, maxAge: sessionTtlMs }),
    clear: (res: Response) => void res.clearCookie(name, options),
  };
}
