import type { Logger } from 'pino';

import type { Config } from '../../config/env.ts';
import { inTransaction, type Database } from '../../db/client.ts';
import { AppError, invalid } from '../../http/errors.ts';
import type { Owner } from '../../http/owner.ts';
import type { Background } from '../../lib/background.ts';
import { ipKey, type RateLimits } from '../../lib/rateLimits.ts';
import { createToken, hashToken } from '../../lib/tokens.ts';
import type { Mailer, Message } from '../../mail/mailer.ts';
import {
  accountActiveMessage,
  alreadyRegisteredMessage,
  emailChangedMessage,
  notApprovedMessage,
  operatorNotice,
  passwordChangedMessage,
  resetPasswordMessage,
  verifyEmailMessage,
  waitingForApprovalMessage,
} from '../../mail/messages.ts';
import { LIMITS } from './limits.ts';
import { hashPassword, verifyPassword } from './password.ts';
import * as repository from './repository.ts';
import type { ProfileInput, RegisterInput } from './schemas.ts';

/** The two kinds of emailed link. The web app picks its page text from the error codes. */
const LINKS = {
  PASSWORD_RESET: {
    path: '/reset-password',
    ttlMs: 30 * 60_000,
    message: resetPasswordMessage,
    invalid: ['RESET_INVALID', 'This reset link is not valid. Request a new one.'],
    expired: ['RESET_EXPIRED', 'This reset link has expired. Request a new one.'],
    used: ['RESET_USED', 'This reset link has already been used. Request a new one if you need to.'],
  },
  EMAIL_VERIFICATION: {
    path: '/verify-email',
    ttlMs: 24 * 60 * 60_000,
    message: verifyEmailMessage,
    invalid: ['VERIFY_INVALID', 'This link is not valid. Ask for a new one.'],
    expired: ['VERIFY_EXPIRED', 'This link has expired. Ask for a new one.'],
    used: ['VERIFY_USED', 'This email is already confirmed.'],
  },
} as const;

type LinkKind = keyof typeof LINKS;

/** The first link to set a password waits in an inbox until the owner has time, so it lasts longer. */
const FIRST_PASSWORD_TTL_MS = 7 * 24 * 60 * 60_000;

/** "j***@baselinepadel.example": enough to recognise the account. The same as the web app's maskEmail. */
function maskEmail(email: string) {
  const at = email.lastIndexOf('@');
  return `${email.slice(0, 1)}${'*'.repeat(Math.max(2, Math.min(at - 1, 4)))}${email.slice(at)}`;
}

/** One visitor trying one account. */
const signInPair = (email: string, ip: string) => `${email} ${ipKey(ip)}`;

const badCredentials = () => new AppError(401, 'BAD_CREDENTIALS', 'Email or password is incorrect.');

type Dependencies = { config: Config; db: Database; mailer: Mailer; limits: RateLimits; background: Background; log: Logger };

type SignInInput = { email: string; password: string; ip: string; currentToken: string | undefined };

export type AuthService = Awaited<ReturnType<typeof createAuthService>>;

/** The rules of authentication. Knows nothing about HTTP except which status an error should have. */
export async function createAuthService({ config, db, mailer, limits, background, log }: Dependencies) {
  /** Checked when there is no account, so that answer takes as long as a wrong password. */
  const decoyHash = await hashPassword(createToken().token);

  const webUrl = (path: string) => new URL(path, config.webOrigin).toString();

  /** Creates a link and emails it. The token exists only in that email. */
  async function sendLink(kind: LinkKind, user: { id: string; email: string }, { ttlMs, message }: { ttlMs: number; message: (link: string) => Message } = LINKS[kind]) {
    const { token, tokenHash } = createToken();
    await repository.saveUserToken(db, { userId: user.id, purpose: kind, tokenHash, expiresAt: new Date(Date.now() + ttlMs) });
    await mailer.send(user.email, message(webUrl(`${LINKS[kind].path}?token=${token}`)));
  }

  /** Counts by the address typed, whether or not it has an account, so the limit reveals nothing. */
  async function limitMail(email: string, ip: string) {
    await limits.consume(LIMITS.mailByIp, ipKey(ip));
    await limits.consume(LIMITS.mailByEmail, email);
  }

  /** The account behind a link, or a 410 that says what is wrong with it. */
  async function checkLink(kind: LinkKind, token: string) {
    const link = await repository.findUserToken(db, kind, hashToken(token));
    // Someone who is waiting for approval can confirm their email, but not set a password yet.
    const allowed = link?.status === 'ACTIVE' || (link?.status === 'PENDING' && kind === 'EMAIL_VERIFICATION');
    const problem = !link || !allowed ? 'invalid' : link.used ? 'used' : link.expired ? 'expired' : null;
    if (!link || problem) {
      const [code, text] = LINKS[kind][problem ?? 'invalid'];
      throw new AppError(410, code, text);
    }
    return link;
  }

  /** Emails an owner who was just approved the link to choose their first password. */
  async function welcome(user: { id: string; email: string }) {
    log.info({ event: 'activated', userId: user.id }, 'Owner approved');
    await sendLink('PASSWORD_RESET', user, { ttlMs: FIRST_PASSWORD_TTL_MS, message: accountActiveMessage });
  }

  return {
    /** For the Super Admin panel, which approves in its own transaction. */
    welcome,

    /** Checks the credentials and opens a session. Returns the token for the cookie. */
    async signIn({ email, password, ip, currentToken }: SignInInput) {
      const byIp = ipKey(ip);
      const pair = signInPair(email, ip);
      await limits.consume(LIMITS.signInByIp, byIp);
      await limits.consume(LIMITS.signInByEmailAndIp, pair);
      await limits.consume(LIMITS.signInByEmail, email);

      const user = await repository.findUserByEmail(db, email);
      const matches = await verifyPassword(user?.passwordHash ?? decoyHash, password);
      if (!user || !matches) {
        log.warn({ event: 'sign_in_failed', userId: user?.id, ip }, 'Sign-in failed');
        throw badCredentials();
      }

      // From here on the password was right, so these answers tell an outsider nothing.
      if (user.status !== 'ACTIVE') {
        log.warn({ event: 'sign_in_disabled', userId: user.id, ip }, 'Sign-in to a disabled account');
        throw new AppError(401, 'ACCOUNT_DISABLED', 'This account is not active.');
      }
      if (!user.emailVerifiedAt) {
        await limitMail(email, ip);
        background.run('send verification email', () => sendLink('EMAIL_VERIFICATION', user));
        throw new AppError(401, 'EMAIL_NOT_VERIFIED', 'Confirm your email first. We sent a new link to your inbox.');
      }

      const { token, tokenHash } = createToken();
      const opened = await repository.createSession(db, {
        userId: user.id,
        // It matched, so there is one.
        passwordHash: user.passwordHash!,
        tokenHash,
        expiresAt: new Date(Date.now() + config.sessionTtlMs),
        replaces: currentToken && hashToken(currentToken),
      });
      if (!opened) throw badCredentials();

      await Promise.all([limits.reset(LIMITS.signInByEmailAndIp, pair), limits.giveBack(LIMITS.signInByIp, byIp), limits.giveBack(LIMITS.signInByEmail, email)]);
      log.info({ event: 'signed_in', userId: user.id }, 'Signed in');
      return token;
    },

    resolveSession: (token: string) => repository.findSession(db, hashToken(token)),

    signOut: (token: string) => repository.deleteSession(db, hashToken(token)),

    /**
     * Signs an owner up from the "Get started" form. The account waits for
     * approval and has no password. Ends the same way whether or not the email
     * is taken. Only the inbox's owner learns which.
     */
    async register(input: RegisterInput, ip: string) {
      await limits.consume(LIMITS.registerByIp, ipKey(ip));
      await limitMail(input.email, ip);
      const user = await repository.createOwner(db, input);
      if (!user) {
        background.run('answer a repeated sign-up', async () => {
          const existing = await repository.findUserByEmail(db, input.email);
          if (existing?.status === 'REJECTED') return mailer.send(existing.email, notApprovedMessage());
          if (existing?.status !== 'PENDING') return mailer.send(input.email, alreadyRegisteredMessage(webUrl('/sign-in'), webUrl('/forgot-password')));
          return existing.emailVerifiedAt ? mailer.send(existing.email, waitingForApprovalMessage()) : sendLink('EMAIL_VERIFICATION', existing);
        });
        return;
      }
      log.info({ event: 'registered', userId: user.id }, 'Owner signed up, waiting for approval');
      background.run('send verification email', () => sendLink('EMAIL_VERIFICATION', user));
      const { operator } = config.mail;
      if (operator) {
        const { name, facilityName, city, phone, email, courts, note } = input;
        background.run('tell the operator about a sign-up', () =>
          mailer.send(operator, operatorNotice('New owner waiting for approval', { Name: name, Facility: facilityName, City: city, Phone: phone, Email: email, Courts: courts, Note: note })),
        );
      }
    },

    async resendVerification(email: string, ip: string) {
      await limitMail(email, ip);
      const user = await repository.findUserByEmail(db, email);
      if (user && (user.status === 'ACTIVE' || user.status === 'PENDING') && !user.emailVerifiedAt) background.run('send verification email', () => sendLink('EMAIL_VERIFICATION', user));
    },

    async verifyEmail(token: string, ip: string) {
      await limits.consume(LIMITS.linkByIp, ipKey(ip));
      await checkLink('EMAIL_VERIFICATION', token);
      const user = await repository.verifyEmail(db, hashToken(token));
      if (!user) {
        // Another request used the link since the check: run it again for the right error.
        await checkLink('EMAIL_VERIFICATION', token);
        // Still unused, so the new address was taken by another account in the meantime.
        const [code, text] = LINKS.EMAIL_VERIFICATION.invalid;
        throw new AppError(410, code, text);
      }
      const { replacedEmail } = user;
      log.info({ event: replacedEmail ? 'email_changed' : 'email_verified', userId: user.id }, 'Email confirmed');
      if (replacedEmail) background.run('tell the old address', () => mailer.send(replacedEmail, emailChangedMessage()));
      return { status: user.status };
    },

    /**
     * Lets in an owner who signed up, and emails them a link to choose their
     * password. Waits for the mail server, so whoever runs it sees a failure.
     * Null when nobody with this email is waiting.
     */
    async activate(email: string, actor = 'Owner approval') {
      const user = await inTransaction(db, (tx) => repository.activateOwner(tx, { email }, actor));
      if (!user) return null;
      await welcome(user);
      return { emailConfirmed: user.emailVerifiedAt !== null, plan: user.terms && { name: user.terms.plan, trialEnds: user.terms.renewsOn } };
    },

    /** A new email takes over only once the link sent to it is opened, so a typo or a stranger cannot lock the owner out. */
    async updateProfile({ userId }: Owner, currentEmail: string, { email, ...names }: ProfileInput, ip: string) {
      const changesEmail = email !== currentEmail;
      if (changesEmail) {
        // Counted first: the answer below tells whether an address has an account, so nobody may ask it freely.
        await limitMail(email, ip);
        if (await repository.findUserByEmail(db, email)) throw invalid({ email: 'Another account uses this email.' });
      }
      await repository.updateProfile(db, userId, { ...names, ...(changesEmail && { pendingEmail: email }) });
      if (changesEmail) background.run('confirm a new email', () => sendLink('EMAIL_VERIFICATION', { id: userId, email }));
    },

    pendingEmail: ({ userId }: Owner) => repository.findPendingEmail(db, userId),

    async forgotPassword(email: string, ip: string) {
      await limitMail(email, ip);
      const user = await repository.findUserByEmail(db, email);
      if (user?.status === 'PENDING') background.run('say the account is waiting', () => mailer.send(user.email, waitingForApprovalMessage()));
      if (user?.status === 'REJECTED') background.run('say the sign-up was not approved', () => mailer.send(user.email, notApprovedMessage()));
      if (user?.status !== 'ACTIVE') return;
      log.info({ event: 'password_reset_requested', userId: user.id }, 'Password reset requested');
      background.run('send password reset email', () => sendLink('PASSWORD_RESET', user));
    },

    /** Lets the web app check a link before it shows the form, and say whose account it is. */
    async checkResetLink(token: string, ip: string) {
      await limits.consume(LIMITS.linkByIp, ipKey(ip));
      const { email } = await checkLink('PASSWORD_RESET', token);
      return { email: maskEmail(email) };
    },

    async resetPassword({ token, password }: { token: string; password: string }, ip: string) {
      await limits.consume(LIMITS.linkByIp, ipKey(ip));
      await checkLink('PASSWORD_RESET', token);
      const user = await repository.resetPassword(db, hashToken(token), await hashPassword(password));
      if (!user) return void (await checkLink('PASSWORD_RESET', token));
      // Whoever can open the inbox is the owner, so earlier wrong guesses must not keep them out.
      await Promise.all([limits.reset(LIMITS.signInByEmail, user.email), limits.reset(LIMITS.signInByEmailAndIp, signInPair(user.email, ip))]);
      log.info({ event: 'password_reset', userId: user.id }, 'Password reset; all sessions ended');
      background.run('send password changed email', () => mailer.send(user.email, passwordChangedMessage(webUrl('/forgot-password'))));
    },
  };
}
