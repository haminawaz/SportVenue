import type { Message } from './mailer.ts';

/**
 * Every email the server sends. Those sent to an address a visitor typed never
 * contain anything else they typed, such as a name: anyone can enter someone
 * else's address, and must not be able to send them words of their own.
 */

const message = (subject: string, ...paragraphs: string[]): Message => ({ subject, text: ['Hello,', ...paragraphs, 'SportVenue'].join('\n\n') });

export const verifyEmailMessage = (link: string) =>
  message(
    'Confirm your email for SportVenue',
    'Please confirm this email address for your SportVenue account:',
    link,
    'The link works once and expires in 24 hours.',
    'If you did not enter this address at SportVenue, ignore this email. Nobody can use it there without opening the link.',
  );

/** For someone who signed up and is still waiting, however they ask. */
export const waitingForApprovalMessage = () =>
  message('Your SportVenue account is being reviewed', 'We have your details, and your account is waiting for approval. We will email you a link to choose a password as soon as it is active.', 'If you did not sign up for SportVenue, you can ignore this email.');

export const accountActiveMessage = (link: string) =>
  message('Your SportVenue account is active', 'Welcome to SportVenue. Choose a password to log in for the first time:', link, 'The link works once and expires in 7 days. If it has expired, use "Forgot password?" on the login page to get a new one.');

export const emailChangedMessage = () =>
  message(
    'Your SportVenue login email was changed',
    'Your SportVenue account now uses a different email address to log in. This address no longer works.',
    'If this was not you, someone else may have access to your account. Contact SportVenue as soon as you can.',
  );

export const resetPasswordMessage = (link: string) =>
  message(
    'Reset your SportVenue password',
    'Someone asked to reset the password for your SportVenue account. To choose a new one, open this link:',
    link,
    'The link works once and expires in 30 minutes.',
    'If this was not you, ignore this email. Your password has not changed.',
  );

export const passwordChangedMessage = (forgotPasswordUrl: string) =>
  message(
    'Your SportVenue password was changed',
    'The password for your SportVenue account was just changed, and every device was signed out.',
    'If this was not you, reset your password now:',
    forgotPasswordUrl,
  );

/** For someone whose sign-up was not approved, when it is decided and whenever they ask again. */
export const notApprovedMessage = () =>
  message('About your SportVenue sign-up', 'Thank you for your interest in SportVenue. We have looked at your details and cannot set up an account for you.', 'If you did not sign up for SportVenue, you can ignore this email.');

export const adminPasswordChangedMessage = () =>
  message('The SportVenue Super Admin password was changed', 'The password of the Super Admin account was just changed, and every other device was signed out.', 'If this was not you, replace it now with the seed command on the server: npm run admin:seed -- --reset-password');

export const alreadyRegisteredMessage = (signInUrl: string, forgotPasswordUrl: string) =>
  message(
    'You already have a SportVenue account',
    'Someone tried to create a SportVenue account with this email address, but you already have one. Nothing has changed.',
    `Log in: ${signInUrl}`,
    `Forgot your password? ${forgotPasswordUrl}`,
    'If this was not you, you can ignore this email.',
  );

/** News for the owner about their own facility. */
export const ownerNotice = ({ title, body, link, settingsLink }: { title: string; body: string; link: string; settingsLink?: string }) =>
  message(title, body, `Open in SportVenue: ${link}`, ...(settingsLink ? [`Choose which emails you get: ${settingsLink}`] : []));

type PaymentReminder = { facility: { name: string; phone: string; email: string }; amount: string; reference: string; what: string };

/** To a customer, when the owner presses "Remind". It speaks for the facility, so answers go there. */
export function paymentReminder({ facility, amount, reference, what }: PaymentReminder): Message {
  const contact = [facility.phone, facility.email].filter(Boolean).join(' or ');
  return {
    ...message(
      `Payment reminder from ${facility.name}`,
      `${amount} is still to be paid for your booking ${reference} at ${facility.name}: ${what}.`,
      contact ? `To pay, or if you have already paid, contact ${facility.name}: ${contact}.` : `To pay, or if you have already paid, contact ${facility.name}.`,
      `${facility.name} sent this with`,
    ),
    ...(facility.email && { replyTo: facility.email }),
  };
}

/** To whoever runs SportVenue, so a form on the website reaches a person. */
export const operatorNotice = (subject: string, details: Record<string, string | null | undefined>) =>
  message(
    subject,
    Object.entries(details)
      .filter(([, value]) => value)
      .map(([name, value]) => `${name}: ${value}`)
      .join('\n'),
  );
