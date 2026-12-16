import { and, eq, gt, lte, sql } from 'drizzle-orm';
import type { Logger } from 'pino';

import { inTransaction, type Database } from '../../db/client.ts';
import { superAdmin, superAdminSessions } from '../../db/schema/index.ts';
import type { Admin } from '../../http/adminSession.ts';
import { AppError, invalid } from '../../http/errors.ts';
import type { Background } from '../../lib/background.ts';
import { ipKey, type Limit, type RateLimits } from '../../lib/rateLimits.ts';
import { createToken, hashToken } from '../../lib/tokens.ts';
import type { Mailer } from '../../mail/mailer.ts';
import { adminPasswordChangedMessage } from '../../mail/messages.ts';
import { hashPassword, verifyPassword } from '../auth/password.ts';
import { record } from './audit.ts';
import { adminPasswordProblem } from './password.ts';

const MINUTE = 60;

/** Successful sign-ins are given back, so in effect these count failures. */
const LIMITS = {
  signInByIp: { name: 'admin-sign-in-ip', points: 5, windowSeconds: 15 * MINUTE },
  /** For every address together. High enough that a few strangers cannot lock the one account out. */
  signIn: { name: 'admin-sign-in', points: 200, windowSeconds: 60 * MINUTE },
  password: { name: 'admin-password', points: 5, windowSeconds: 15 * MINUTE },
} satisfies Record<string, Limit>;

type Dependencies = { db: Database; limits: RateLimits; background: Background; mailer: Mailer; log: Logger; sessionTtlMs: number };

export type AdminAuth = Awaited<ReturnType<typeof createAdminAuth>>;

/** How the Super Admin signs in. The same building blocks as for owners, but another table, another cookie and other sessions. */
export async function createAdminAuth({ db, limits, background, mailer, log, sessionTtlMs }: Dependencies) {
  /** Checked when the email is wrong, so that answer takes as long as a wrong password. */
  const decoyHash = await hashPassword(createToken().token);
  const badCredentials = () => new AppError(401, 'BAD_CREDENTIALS', 'Email or password is incorrect.');

  /** Opens a session, unless the password changed since it was checked. Removes expired ones, and the one this browser had. */
  async function openSession(admin: { id: string; passwordHash: string }, currentToken: string | undefined) {
    const { token, tokenHash } = createToken();
    const opened = await inTransaction(db, async (tx) => {
      const [current] = await tx
        .select({ id: superAdmin.id })
        .from(superAdmin)
        .where(and(eq(superAdmin.id, admin.id), eq(superAdmin.passwordHash, admin.passwordHash)))
        .for('share');
      if (!current) return false;
      await tx.delete(superAdminSessions).where(lte(superAdminSessions.expiresAt, sql`now()`));
      if (currentToken) await tx.delete(superAdminSessions).where(eq(superAdminSessions.tokenHash, hashToken(currentToken)));
      await tx.insert(superAdminSessions).values({ tokenHash, adminId: admin.id, expiresAt: new Date(Date.now() + sessionTtlMs) });
      return true;
    });
    if (!opened) throw badCredentials();
    return token;
  }

  return {
    async signIn({ email, password, ip, currentToken }: { email: string; password: string; ip: string; currentToken: string | undefined }) {
      const byIp = ipKey(ip);
      await limits.consume(LIMITS.signInByIp, byIp);
      await limits.consume(LIMITS.signIn, 'all');
      const [admin] = await db.select().from(superAdmin).where(eq(superAdmin.email, email));
      const matches = await verifyPassword(admin?.passwordHash ?? decoyHash, password);
      if (!admin || !matches) {
        log.warn({ event: 'admin_sign_in_failed', ip }, 'Super Admin sign-in failed');
        throw badCredentials();
      }
      const token = await openSession(admin, currentToken);
      await Promise.all([limits.reset(LIMITS.signInByIp, byIp), limits.giveBack(LIMITS.signIn, 'all')]);
      log.info({ event: 'admin_signed_in', ip }, 'Super Admin signed in');
      return token;
    },

    async resolveSession(token: string): Promise<Admin | null> {
      const [row] = await db
        .select({ id: superAdmin.id, email: superAdmin.email })
        .from(superAdminSessions)
        .innerJoin(superAdmin, eq(superAdmin.id, superAdminSessions.adminId))
        .where(and(eq(superAdminSessions.tokenHash, hashToken(token)), gt(superAdminSessions.expiresAt, sql`now()`)));
      return row ?? null;
    },

    signOut: (token: string) => db.delete(superAdminSessions).where(eq(superAdminSessions.tokenHash, hashToken(token))),

    async profile({ id }: Admin) {
      const [row] = await db.select({ email: superAdmin.email, passwordChangedAt: superAdmin.passwordChangedAt }).from(superAdmin).where(eq(superAdmin.id, id));
      return row!;
    },

    /** Ends every session, also this one, and opens a new one for this browser. Returns its token. */
    async changePassword(admin: Admin, { currentPassword, newPassword }: { currentPassword: string; newPassword: string }, ip: string) {
      await limits.consume(LIMITS.password, admin.id);
      const [row] = await db.select({ passwordHash: superAdmin.passwordHash }).from(superAdmin).where(eq(superAdmin.id, admin.id));
      if (!(await verifyPassword(row!.passwordHash, currentPassword))) {
        log.warn({ event: 'admin_password_refused', ip }, 'Wrong current password');
        throw invalid({ currentPassword: 'This is not your current password.' });
      }
      const problem = adminPasswordProblem(newPassword, admin.email) ?? (newPassword === currentPassword ? 'Choose a password you are not using now.' : undefined);
      if (problem) throw invalid({ newPassword: problem });

      const passwordHash = await hashPassword(newPassword);
      await inTransaction(db, async (tx) => {
        // Only if it is still the password that was checked, so of two changes at once one wins.
        const changed = await tx
          .update(superAdmin)
          .set({ passwordHash, passwordChangedAt: new Date() })
          .where(and(eq(superAdmin.id, admin.id), eq(superAdmin.passwordHash, row!.passwordHash)))
          .returning({ id: superAdmin.id });
        if (changed.length === 0) throw invalid({ currentPassword: 'This is not your current password.' });
        await tx.delete(superAdminSessions).where(eq(superAdminSessions.adminId, admin.id));
        // That it changed, never to what.
        await record(tx, admin, { action: 'PASSWORD_CHANGED', targetType: 'super_admin', targetId: admin.id, target: admin.email });
      });
      await limits.reset(LIMITS.password, admin.id);
      log.info({ event: 'admin_password_changed', ip }, 'Super Admin changed the password; all sessions ended');
      background.run('tell the Super Admin about the password', () => mailer.send(admin.email, adminPasswordChangedMessage()));
      return openSession({ id: admin.id, passwordHash }, undefined);
    },
  };
}
