/** Node and PostgreSQL codes for "the database cannot be reached or is not accepting work". */
const UNAVAILABLE = /^(ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EPIPE|08\w{3}|53300|57P0[1-3])$/;
/** node-postgres reports these without a code. */
const UNAVAILABLE_MESSAGE = /timeout exceeded when trying to connect|connection terminated|not queryable/i;

type PgError = Error & { code?: string; constraint?: string };

/** The error underneath. Drizzle wraps PostgreSQL errors and puts the query's parameters in its own message. */
export function rootCause(error: unknown): PgError {
  let current = error;
  while (current instanceof Error && current.cause instanceof Error) current = current.cause;
  return current instanceof Error ? current : new Error('Unknown error');
}

export function isDatabaseUnavailable(error: unknown): boolean {
  const { code, message } = rootCause(error);
  return (code !== undefined && UNAVAILABLE.test(code)) || UNAVAILABLE_MESSAGE.test(message);
}

const violates = (error: unknown, code: string, constraint: string) => {
  const cause = rootCause(error);
  return cause.code === code && cause.constraint === constraint;
};

export const isUniqueViolation = (error: unknown, constraint: string) => violates(error, '23505', constraint);

/** An exclusion constraint, such as the one against overlapping bookings. */
export const isExclusionViolation = (error: unknown, constraint: string) => violates(error, '23P01', constraint);

/** What may be logged about an error: never query parameters, which hold emails and hashes. */
export function loggableError(error: unknown) {
  const { name, code, message, stack } = rootCause(error);
  return { type: name, code, message, stack: stack ?? '' };
}
