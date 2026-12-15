import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { Logger } from 'pino';

import { isDatabaseUnavailable } from '../db/errors.ts';

type Details = {
  /** Messages keyed by input name, for a 422. The web app shows them under the fields. */
  fieldErrors?: Record<string, string>;
  retryAfterSeconds?: number;
};

/** An error the client may see as it is. Anything else becomes a generic 500. */
export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Details;

  constructor(status: number, code: string, message: string, details: Details = {}) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const invalid = (fieldErrors: Record<string, string>) => new AppError(422, 'VALIDATION', Object.values(fieldErrors)[0] ?? 'The request was not valid.', { fieldErrors });

export const notFound = (what: string) => new AppError(404, 'NOT_FOUND', `${what} not found.`);

/** Refused because of how things stand, not because of a wrong field. The web app shows the message. */
export const conflict = (message: string, code = 'CONFLICT') => new AppError(409, code, message);

export const unauthenticated = () => new AppError(401, 'UNAUTHENTICATED', 'Sign in to continue.');

export const unsupportedMediaType = () => new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send the request as JSON.');

export const tooManyRequests = (retryAfterSeconds: number) => new AppError(429, 'RATE_LIMITED', 'Too many attempts. Wait a few minutes, then try again.', { retryAfterSeconds });

function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (isDatabaseUnavailable(error)) return new AppError(503, 'UNAVAILABLE', 'SportVenue is not available right now. Try again in a moment.');
  // Express and its body parser refuse unreadable requests with a 4xx status. Say so in our own words.
  const status = (error as { status?: unknown } | null)?.status;
  if (status === 413) return new AppError(413, 'BODY_TOO_LARGE', 'The request is too large.');
  if (status === 415) return unsupportedMediaType();
  if (typeof status === 'number' && status >= 400 && status < 500) return new AppError(status, 'BAD_REQUEST', 'The request could not be read.');
  return new AppError(500, 'INTERNAL', 'Something went wrong. Try again in a moment.');
}

/** The last middleware: every error, from anywhere, becomes the same JSON shape. */
export const handleErrors =
  (log: Logger): ErrorRequestHandler =>
  (error: unknown, req, res, next) => {
    const { status, code, message, details } = toAppError(error);
    if (status >= 500) log.error({ err: error, method: req.method }, 'Request failed');
    // Too late to change the answer: let Express close the connection.
    if (res.headersSent) return next(error);
    if (details.retryAfterSeconds) res.set('Retry-After', String(details.retryAfterSeconds));
    res.status(status).json({ code, message, fieldErrors: details.fieldErrors });
  };

export const handleNotFound: RequestHandler = () => {
  throw new AppError(404, 'NOT_FOUND', 'Not found.');
};
