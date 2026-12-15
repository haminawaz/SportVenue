import type { Logger } from 'pino';

import type { Config } from '../../config/env.ts';
import type { Database } from '../../db/client.ts';
import { AppError } from '../../http/errors.ts';
import type { Background } from '../../lib/background.ts';
import { ipKey, type RateLimits } from '../../lib/rateLimits.ts';
import { createToken, hashToken } from '../../lib/tokens.ts';
import type { Mailer } from '../../mail/mailer.ts';
import { alreadyRegisteredMessage, passwordChangedMessage, resetPasswordMessage, verifyEmailMessage } from '../../mail/messages.ts';
import { LIMITS } from './limits.ts';
import { hashPassword, verifyPassword } from './password.ts';
import * as repository from './repository.ts';
import type { RegisterInput } from './schemas.ts';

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
    invalid: ['VERIFY_INVALID', 'This link is not valid. Log in to get a new one.'],
    expired: ['VERIFY_EXPIRED', 'This link has expired. Log in to get a new one.'],
    used: ['VERIFY_USED', 'This email is already confirmed. You can log in.'],
  },
} as const;

type LinkKind = keyof typeof LINKS;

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
  async function sendLink(kind: LinkKind, user: { id: string; email: string }) {
    const { path, ttlMs, message } = LINKS[kind];
    const { token, tokenHash } = createToken();
    await repository.saveUserToken(db, { userId: user.id, purpose: kind, tokenHash, expiresAt: new Date(Date.now() + ttlMs) });
    await mailer.send(user.email, message(webUrl(`${path}?token=${token}`)));
  }

  /** Counts by the address typed, whether or not it has an account, so the limit reveals nothing. */
  async function limitMail(email: string, ip: string) {
    await limits.consume(LIMITS.mailByIp, ipKey(ip));
    await limits.consume(LIMITS.mailByEmail, email);
  }

  /** The account behind a link, or a 410 that says what is wrong with it. */
  async function checkLink(kind: LinkKind, token: string) {
    const link = await repository.findUserToken(db, kind, hashToken(token));
    const problem = !link || link.status !== 'ACTIVE' ? 'invalid' : link.used ? 'used' : link.expired ? 'expired' : null;
    if (!link || problem) {
      const [code, text] = LINKS[kind][problem ?? 'invalid'];
      throw new AppError(410, code, text);
    }
    return link;
  }

  return {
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
        passwordHash: user.passwordHash,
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

    /** Ends the same way whether or not the email is taken. Only the inbox's owner learns which. */
    async register({ password, ...input }: RegisterInput, ip: string) {
      if (!config.allowRegistration) throw new AppError(403, 'REGISTRATION_CLOSED', 'New accounts cannot be created here.');
      await limits.consume(LIMITS.registerByIp, ipKey(ip));
      await limitMail(input.email, ip);
      // Before the email is looked up, so both outcomes take about as long.
      const passwordHash = await hashPassword(password);
      const user = await repository.createOwner(db, { ...input, passwordHash });
      if (user) {
        log.info({ event: 'registered', userId: user.id }, 'Account created');
        background.run('send verification email', () => sendLink('EMAIL_VERIFICATION', user));
      } else {
        background.run('send already registered email', () => mailer.send(input.email, alreadyRegisteredMessage(webUrl('/sign-in'), webUrl('/forgot-password'))));
      }
    },

    async resendVerification(email: string, ip: string) {
      await limitMail(email, ip);
      const user = await repository.findUserByEmail(db, email);
      if (user?.status === 'ACTIVE' && !user.emailVerifiedAt) background.run('send verification email', () => sendLink('EMAIL_VERIFICATION', user));
    },

    async verifyEmail(token: string, ip: string) {
      await limits.consume(LIMITS.linkByIp, ipKey(ip));
      await checkLink('EMAIL_VERIFICATION', token);
      const user = await repository.verifyEmail(db, hashToken(token));
      // Another request used the link since the check: run it again for the right error.
      if (!user) return void (await checkLink('EMAIL_VERIFICATION', token));
      log.info({ event: 'email_verified', userId: user.id }, 'Email confirmed');
    },

    async forgotPassword(email: string, ip: string) {
      await limitMail(email, ip);
      const user = await repository.findUserByEmail(db, email);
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
