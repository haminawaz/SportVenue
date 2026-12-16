import { and, eq, gt, inArray, isNull, lte, sql } from 'drizzle-orm';

import { inTransaction, type Database, type Transaction } from '../../db/client.ts';
import { isUniqueViolation } from '../../db/errors.ts';
import { facilities, facilityHours, sessions, users, userTokens, type UserTokenPurpose } from '../../db/schema/index.ts';
import type { AuthContext } from '../../http/authenticate.ts';
import { assignPlan, findSignupPlan, findTerms } from '../billing/repository.ts';
import type { RegisterInput } from './schemas.ts';

/** Every query authentication makes. No rules here: the service decides, this file reads and writes. */

/** The database's clock, so every instance agrees on what has expired. */
const now = sql`now()`;

export async function findUserByEmail(db: Database, email: string) {
  const [user] = await db
    .select({ id: users.id, email: users.email, passwordHash: users.passwordHash, status: users.status, emailVerifiedAt: users.emailVerifiedAt })
    .from(users)
    .where(eq(users.email, email));
  return user ?? null;
}

/** What a new facility starts with, until the owner changes it. */
const DEFAULT_HOURS = { opens: '08:00', closes: '22:00' };

/** "Maria Lopez Garcia" is Maria, Lopez Garcia. The owner can correct it in their profile. */
function splitName(name: string) {
  const [firstName = '', ...rest] = name.split(/\s+/);
  return { firstName, lastName: rest.join(' ') };
}

/** Creates the facility, its defaults and its owner together, or none of them. Null when the email already has an account. */
export async function createOwner(db: Database, input: RegisterInput) {
  try {
    return await inTransaction(db, async (tx) => {
      const { name, facilityName, city, phone, email, courts, note, timezone, currency } = input;
      const [facility] = await tx
        .insert(facilities)
        .values({ name: facilityName, city, phone, email, timezone, currency, signupCourts: courts, signupNote: note })
        .returning({ id: facilities.id });
      const facilityId = facility!.id;
      await tx.insert(facilityHours).values(Array.from({ length: 7 }, (_, weekday) => ({ facilityId, weekday, ...DEFAULT_HOURS })));
      const [user] = await tx
        .insert(users)
        .values({ facilityId, email, phone, ...splitName(name), status: 'PENDING' })
        .returning({ id: users.id, email: users.email });
      return user!;
    });
  } catch (error) {
    if (isUniqueViolation(error, 'users_email_unique')) return null;
    throw error;
  }
}

type NewSession = { userId: string; passwordHash: string; tokenHash: string; expiresAt: Date; replaces: string | undefined };

/**
 * Opens a session, and removes the one this browser had and the user's expired
 * ones. False if the password changed since it was checked: without that, a
 * sign-in running alongside a password reset could outlive it.
 */
export async function createSession(db: Database, { userId, passwordHash, tokenHash, expiresAt, replaces }: NewSession) {
  return inTransaction(db, async (tx) => {
    const [current] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.passwordHash, passwordHash), eq(users.status, 'ACTIVE')))
      .for('share');
    if (!current) return false;
    await tx.delete(sessions).where(and(eq(sessions.userId, userId), lte(sessions.expiresAt, now)));
    if (replaces) await tx.delete(sessions).where(eq(sessions.tokenHash, replaces));
    await tx.insert(sessions).values({ tokenHash, userId, expiresAt });
    return true;
  });
}

/** The user and facility behind a session, if it has not expired and the account is active. */
export async function findSession(db: Database, tokenHash: string): Promise<AuthContext | null> {
  const [row] = await db
    .select({
      user: { id: users.id, firstName: users.firstName, lastName: users.lastName, email: users.email, phone: users.phone, role: users.role },
      facility: { id: facilities.id, name: facilities.name, timezone: facilities.timezone, currency: facilities.currency },
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .innerJoin(facilities, eq(facilities.id, users.facilityId))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now), eq(users.status, 'ACTIVE')));
  return row ?? null;
}

export async function deleteSession(db: Database, tokenHash: string) {
  await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
}

/** Stores a new link for the user. Their earlier link of the same kind stops working. */
export async function saveUserToken(db: Database, token: { userId: string; purpose: UserTokenPurpose; tokenHash: string; expiresAt: Date }) {
  await db
    .insert(userTokens)
    .values(token)
    .onConflictDoUpdate({
      target: [userTokens.userId, userTokens.purpose],
      set: { tokenHash: token.tokenHash, expiresAt: token.expiresAt, usedAt: null, createdAt: now },
    });
}

export async function findUserToken(db: Database, purpose: UserTokenPurpose, tokenHash: string) {
  const [row] = await db
    .select({
      email: users.email,
      status: users.status,
      used: sql<boolean>`${userTokens.usedAt} is not null`,
      expired: sql<boolean>`${userTokens.expiresAt} <= now()`,
    })
    .from(userTokens)
    .innerJoin(users, eq(users.id, userTokens.userId))
    .where(and(eq(userTokens.tokenHash, tokenHash), eq(userTokens.purpose, purpose)));
  return row ?? null;
}

/** Uses up a link. One statement, so of two simultaneous requests only one gets the user id. */
async function redeemToken(tx: Transaction, purpose: UserTokenPurpose, tokenHash: string) {
  const [row] = await tx
    .update(userTokens)
    .set({ usedAt: now })
    .where(and(eq(userTokens.tokenHash, tokenHash), eq(userTokens.purpose, purpose), isNull(userTokens.usedAt), gt(userTokens.expiresAt, now)))
    .returning({ userId: userTokens.userId });
  return row?.userId ?? null;
}

/** Keeps the first confirmation date if there is one. */
const verifiedNow = sql`coalesce(${users.emailVerifiedAt}, now())`;

/**
 * Sets the new password, uses up the link and signs the user out everywhere,
 * all or nothing. Opening the link also proves the inbox is theirs, so it
 * confirms the email. Null when the link can no longer be used.
 */
export async function resetPassword(db: Database, tokenHash: string, passwordHash: string) {
  return inTransaction(db, async (tx) => {
    const userId = await redeemToken(tx, 'PASSWORD_RESET', tokenHash);
    if (!userId) return null;
    const [user] = await tx.update(users).set({ passwordHash, emailVerifiedAt: verifiedNow }).where(eq(users.id, userId)).returning({ id: users.id, email: users.email });
    await tx.delete(sessions).where(eq(sessions.userId, userId));
    return user!;
  });
}

/**
 * Confirms the email behind a link. If the owner asked for a new address, this
 * is the moment it replaces the old one. Null when the link can no longer be
 * used, or the new address has meanwhile become someone else's.
 */
export async function verifyEmail(db: Database, tokenHash: string) {
  try {
    return await inTransaction(db, async (tx) => {
      const userId = await redeemToken(tx, 'EMAIL_VERIFICATION', tokenHash);
      if (!userId) return null;
      const [before] = await tx.select({ email: users.email, pendingEmail: users.pendingEmail }).from(users).where(eq(users.id, userId)).for('update');
      const { email, pendingEmail } = before!;
      const [after] = await tx
        .update(users)
        .set(pendingEmail ? { email: pendingEmail, pendingEmail: null, emailVerifiedAt: now } : { emailVerifiedAt: verifiedNow })
        .where(eq(users.id, userId))
        .returning({ status: users.status });
      return { id: userId, status: after!.status, replacedEmail: pendingEmail ? email : null };
    });
  } catch (error) {
    if (isUniqueViolation(error, 'users_email_unique')) return null;
    throw error;
  }
}

/**
 * Lets a signed-up owner in, and starts their trial: waiting for approval does
 * not use it up. Without an approved plan for new facilities they have none
 * until somebody gives them one. Null when nobody with this email is waiting.
 */
export async function activateOwner(tx: Transaction, waiting: { email: string } | { id: string }, actor: string) {
  const [user] = await tx
    .update(users)
    .set({ status: 'ACTIVE' })
    // Somebody who was rejected by mistake can still be let in, by id.
    .where('id' in waiting ? and(eq(users.id, waiting.id), inArray(users.status, ['PENDING', 'REJECTED'])) : and(eq(users.email, waiting.email), eq(users.status, 'PENDING')))
    .returning({ id: users.id, email: users.email, emailVerifiedAt: users.emailVerifiedAt, facilityId: users.facilityId });
  if (!user) return null;
  const plan = (await findTerms(tx, user.facilityId)) ? null : await findSignupPlan(tx);
  if (plan) await assignPlan(tx, user.facilityId, plan, { as: 'TRIALING', actor });
  return { ...user, terms: await findTerms(tx, user.facilityId) };
}

export async function updateProfile(db: Database, userId: string, values: { firstName: string; lastName: string; phone: string | null; pendingEmail?: string }) {
  await db.update(users).set(values).where(eq(users.id, userId));
}

export async function findPendingEmail(db: Database, userId: string) {
  const [row] = await db.select({ pendingEmail: users.pendingEmail }).from(users).where(eq(users.id, userId));
  return row?.pendingEmail ?? null;
}
