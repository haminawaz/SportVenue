import type { Limit } from '../../lib/rateLimits.ts';

const MINUTE = 60;
const HOUR = 60 * MINUTE;

/** Attempts allowed per window. docs/architecture.md explains the choices. */
export const LIMITS = {
  /** Successful sign-ins are given back, so in effect these count failures. */
  signInByEmailAndIp: { name: 'sign-in-pair', points: 5, windowSeconds: 15 * MINUTE },
  signInByIp: { name: 'sign-in-ip', points: 50, windowSeconds: 15 * MINUTE },
  signInByEmail: { name: 'sign-in-email', points: 30, windowSeconds: HOUR },
  registerByIp: { name: 'register-ip', points: 5, windowSeconds: HOUR },
  /** Emails we can be made to send: to one inbox, and by one visitor. */
  mailByEmail: { name: 'mail-email', points: 5, windowSeconds: HOUR },
  mailByIp: { name: 'mail-ip', points: 20, windowSeconds: HOUR },
  linkByIp: { name: 'link-ip', points: 30, windowSeconds: 15 * MINUTE },
} satisfies Record<string, Limit>;
