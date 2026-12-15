'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { CheckCircle, EnvelopeSimple, LinkBreak } from '@phosphor-icons/react';

import { ApiError } from '@/api/client';
import { toUserFacingError } from '@/api/errors';
import { routes } from '@/navigation/routes';
import { notePush } from '@/navigation/useAppRouter';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Notice } from '@/ui/States';

import { useVerifyEmail } from '../api';
import { AuthLayout } from '../components/AuthLayout';

/** The link is unusable: the server's 410 codes, or no token in the URL at all. */
const LINK_PROBLEMS: Record<string, { title: string; message: string }> = {
  VERIFY_EXPIRED: { title: 'This link has expired', message: 'Confirmation links work for 24 hours. If you are signing up, send the "Get started" form again with the same email and we will send you a new one. If you changed your email, save it again in your profile.' },
  VERIFY_USED: { title: 'Your email is already confirmed', message: 'This link was used before, so there is nothing left to do here. Once your account is active you can log in.' },
  VERIFY_INVALID: { title: 'This link is not valid', message: 'It may be incomplete, or replaced by a newer one. Use the link in the latest email we sent you.' },
};

/**
 * Opened from the link in the confirmation email (/verify-email?token=...).
 * It waits for a press instead of confirming by itself, because some mail
 * services open every link in a message to scan it.
 */
export function VerifyEmailScreen() {
  const token = useSearchParams().get('token') ?? '';
  const verify = useVerifyEmail();
  const [linkProblem, setLinkProblem] = useState<string | null>(token ? null : 'VERIFY_INVALID');
  const [formError, setFormError] = useState<string | null>(null);

  const confirm = async () => {
    setFormError(null);
    try {
      await verify.mutateAsync(token);
    } catch (error) {
      if (error instanceof ApiError && error.status === 410) setLinkProblem(error.code ?? 'VERIFY_INVALID');
      else setFormError(toUserFacingError(error, "Couldn't confirm your email").message);
    }
  };

  const logIn = <Button label="Log in" size="lg" block href={routes.signIn} onPress={notePush} />;

  if (linkProblem) {
    const copy = LINK_PROBLEMS[linkProblem] ?? LINK_PROBLEMS.VERIFY_INVALID;
    return (
      <AuthLayout eyebrow="Your account" title={copy.title}>
        <div className="surface-card flex flex-col gap-4 p-6">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-warning-soft text-warning">
            <LinkBreak size={24} weight="bold" aria-hidden />
          </span>
          <AppText variant="body-md" tone="muted">
            {copy.message}
          </AppText>
          {logIn}
        </div>
      </AuthLayout>
    );
  }

  if (verify.isSuccess) {
    const active = verify.data.status === 'ACTIVE';
    return (
      <AuthLayout eyebrow="Your account" title="Email confirmed" cheer>
        <div role="status" className="surface-card flex flex-col gap-4 p-6">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-accent-soft text-accent">
            <CheckCircle size={24} weight="fill" aria-hidden />
          </span>
          <AppText variant="body-md" tone="muted">
            {active ? 'You can use this address to log in from now on.' : 'Thank you. We are reviewing your details, and we will email you a link to choose a password as soon as your account is active.'}
          </AppText>
          {active ? logIn : <Button label="Back to home" size="lg" block href={routes.welcome} onPress={notePush} />}
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout eyebrow="Your account" title="Confirm your email" lead="Let us know that we can reach you at this address.">
      <div className="surface-card flex flex-col gap-4 p-6">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-accent-soft text-accent">
          <EnvelopeSimple size={24} weight="fill" aria-hidden />
        </span>
        <AppText variant="body-md" tone="muted">
          Press the button to confirm that this email address is yours.
        </AppText>
        {formError && <Notice tone="danger" message={formError} />}
        <Button label="Confirm my email" size="lg" block loading={verify.isPending} onPress={() => void confirm()} />
      </div>
    </AuthLayout>
  );
}
