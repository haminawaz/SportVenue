import type { Message } from './mailer.ts';

/**
 * The emails authentication sends. They never contain anything a visitor
 * typed, such as a name: anyone can enter someone else's address, and must not
 * be able to send them words of their own.
 */

const message = (subject: string, ...paragraphs: string[]): Message => ({ subject, text: ['Hello,', ...paragraphs, 'SportVenue'].join('\n\n') });

export const verifyEmailMessage = (link: string) =>
  message(
    'Confirm your email for SportVenue',
    'Please confirm this email address to finish setting up your SportVenue account:',
    link,
    'The link works once and expires in 24 hours.',
    'If you did not create a SportVenue account, ignore this email. The account cannot be used until someone confirms it from this inbox.',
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

export const alreadyRegisteredMessage = (signInUrl: string, forgotPasswordUrl: string) =>
  message(
    'You already have a SportVenue account',
    'Someone tried to create a SportVenue account with this email address, but you already have one. Nothing has changed.',
    `Log in: ${signInUrl}`,
    `Forgot your password? ${forgotPasswordUrl}`,
    'If this was not you, you can ignore this email.',
  );
