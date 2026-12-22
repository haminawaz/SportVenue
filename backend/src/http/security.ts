import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type IRouter, type RequestHandler } from 'express';
import helmetModule, { type HelmetOptions } from 'helmet';
import type { Logger } from 'pino';

import { ipKey, type RequestLimiter } from '../lib/rateLimits.ts';
import { AppError, unsupportedMediaType } from './errors.ts';
import type { SessionCookie } from './sessionCookie.ts';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Vercel's compiler reads helmet's CommonJS types, where the default import is the module and not the function.
const helmet = ('default' in helmetModule ? helmetModule.default : helmetModule) as (options?: Readonly<HelmetOptions>) => RequestHandler;

/** Express leaves the address out only when the connection is already closed. */
export const clientIp = (req: { ip?: string }) => req.ip ?? 'unknown';

const noStore: RequestHandler = (_req, res, next) => {
  // Answers hold account data or depend on the session.
  res.set('Cache-Control', 'no-store');
  next();
};

const limitRequests =
  (limiter: RequestLimiter): RequestHandler =>
  async (req, _res, next) => {
    await limiter.consume(ipKey(clientIp(req)));
    next();
  };

/** CSRF: the browser adds the cookie by itself, so check which site is asking before anything changes. */
const checkOrigin =
  (allowedOrigin: string, cookie: SessionCookie, log: Logger): RequestHandler =>
  (req, _res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    const { origin } = req.headers;
    const allowed = origin === undefined ? cookie.read(req) === undefined : origin === allowedOrigin;
    if (!allowed) {
      log.warn({ event: 'origin_refused', method: req.method, ip: clientIp(req) }, 'Request from another origin refused');
      throw new AppError(403, 'ORIGIN_NOT_ALLOWED', 'This request did not come from SportVenue.');
    }
    next();
  };

/** JSON only: an HTML form can send its own types to another site without asking first. */
const requireJson: RequestHandler = (req, _res, next) => {
  // Browsers send "Content-Length: 0" when there is no body, as when logging out.
  const hasBody = req.headers['transfer-encoding'] !== undefined || Number(req.headers['content-length'] ?? 0) > 0;
  if (hasBody && !req.is('application/json')) throw unsupportedMediaType();
  next();
};

type Options = { origin: string; cookie: SessionCookie; limiter: RequestLimiter; log: Logger };

/** Mount before any route; `origin` is the one site allowed to call this API (web app or admin panel). */
export function useSecurity(router: IRouter, { origin, cookie, limiter, log }: Options) {
  router.use(
    noStore,
    // The API serves only JSON, so a response opened as a page may load nothing.
    helmet({ contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } } }),
    // Before the checks below, so the browser lets that site read their errors.
    cors({
      origin: [origin],
      credentials: true,
      methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
      allowedHeaders: ['Content-Type'],
      exposedHeaders: ['Retry-After'],
      maxAge: 600,
    }),
    limitRequests(limiter),
    cookieParser(),
    checkOrigin(origin, cookie, log),
    requireJson,
    // Last: nothing above needs the body, so a refused request is never parsed.
    express.json({ limit: '16kb' }),
  );
}
