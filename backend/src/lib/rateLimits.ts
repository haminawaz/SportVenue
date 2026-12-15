import { createHash } from 'node:crypto';
import { isIPv6 } from 'node:net';

import type pg from 'pg';
import { RateLimiterMemory, RateLimiterPostgres, RateLimiterRes } from 'rate-limiter-flexible';

import { tooManyRequests } from '../http/errors.ts';

export type Limit = { name: string; points: number; windowSeconds: number };

/** Turns the library's "over the limit" rejection into a 429. Anything else is a real error. */
function refuse(reason: unknown): never {
  if (reason instanceof RateLimiterRes) throw tooManyRequests(Math.max(1, Math.ceil(reason.msBeforeNext / 1000)));
  throw reason;
}

/** One IPv6 customer has at least a /64, so those addresses count as one. */
export function ipKey(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped?.[1]) return mapped[1];
  if (!isIPv6(ip)) return ip;
  const [head = '', tail] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

export type RequestLimiter = { consume: (subject: string) => Promise<void> };

/** A coarse limit on all traffic. In memory, so refusing a flood costs no database work. */
export function createRequestLimiter(points: number, windowSeconds: number): RequestLimiter {
  const limiter = new RateLimiterMemory({ points, duration: windowSeconds });
  return { consume: (subject) => limiter.consume(subject).then(() => undefined, refuse) };
}

export type RateLimits = ReturnType<typeof createRateLimits>;

/** Limits that must survive a restart and be shared by every instance, so they are counted in PostgreSQL. */
export function createRateLimits(pool: pg.Pool) {
  const limiters = new Map<string, RateLimiterPostgres>();

  const limiterFor = ({ name, points, windowSeconds }: Limit) => {
    let limiter = limiters.get(name);
    if (!limiter) {
      limiter = new RateLimiterPostgres({
        storeClient: pool,
        storeType: 'pool',
        tableName: 'rate_limits',
        tableCreated: true,
        keyPrefix: name,
        points,
        duration: windowSeconds,
        // Old rows are removed for the whole table, so one limiter doing it is enough.
        clearExpiredByTimeout: limiters.size === 0,
      });
      limiters.set(name, limiter);
    }
    return limiter;
  };

  /** Subjects are emails and IP addresses. Only their hash is stored. */
  const keyOf = (subject: string) => createHash('sha256').update(subject).digest('hex');

  return {
    /** Counts one attempt, or throws a 429. Call it before the work, so simultaneous attempts cannot slip past. */
    consume: (limit: Limit, subject: string) => limiterFor(limit).consume(keyOf(subject)).then(() => undefined, refuse),
    /** Takes back one attempt that turned out to be fine. */
    giveBack: async (limit: Limit, subject: string) => void (await limiterFor(limit).reward(keyOf(subject))),
    reset: async (limit: Limit, subject: string) => void (await limiterFor(limit).delete(keyOf(subject))),
  };
}
