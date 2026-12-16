import type { CookieOptions, Request, Response } from 'express';

export type SessionCookie = ReturnType<typeof createSessionCookie>;

/** A session cookie: how it is named, read, set and cleared. Owners and the Super Admin have their own, with different names. */
export function createSessionCookie({ name: base, production, sessionTtlMs }: { name: string; production: boolean; sessionTtlMs: number }) {
  // With the __Host- prefix, browsers refuse the cookie unless it is Secure and belongs to this exact host.
  const name = production ? `__Host-${base}` : base;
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
