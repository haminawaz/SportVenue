'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { CheckCircle, EnvelopeSimple, LockSimple } from '@phosphor-icons/react';

import { ApiError } from '@/api/client';
import { toUserFacingError } from '@/api/errors';
import { USE_MOCKS } from '@/config/env';
import { rules, useForm } from '@/lib/useForm';
import { routes } from '@/navigation/routes';
import { notePush } from '@/navigation/useAppRouter';
import { useAuth } from '@/session/SessionProvider';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { TextField } from '@/ui/Fields';
import { Notice } from '@/ui/States';

import { AuthLayout } from '../components/AuthLayout';

/** How long the welcome (message and the mascot's cheer) stays before the dashboard opens. */
const WELCOME_MS = 2500;

export function SignInScreen() {
  const { signIn } = useAuth();
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  /** Set once the credentials are accepted: the owner's first name, or '' when there is none. */
  const [welcome, setWelcome] = useState<string | null>(null);

  const form = useForm(
    { email: '', password: '' },
    useCallback((v: { email: string; password: string }) => ({
      email: rules.email(v.email),
      password: rules.required(v.password, 'Enter your password.'),
    }), []),
    // This screen prints its own inline error.
    { reportErrors: false },
  );

  const onSubmit = async () => {
    setSubmitting(true);
    setFormError(null);
    await form.submit(async (v) => {
      try {
        await signIn(v.email, v.password, {
          beforeEnter: async (session) => {
            setWelcome(session.user.firstName?.trim() ?? '');
            await new Promise((resolve) => setTimeout(resolve, WELCOME_MS));
          },
        });
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) setFormError(error.message || 'Email or password is incorrect.');
        else if (!(error instanceof ApiError && error.status === 422)) setFormError(toUserFacingError(error, "Couldn't log in").message);
        throw error;
      }
    });
    setSubmitting(false);
  };

  return (
    <AuthLayout eyebrow="Welcome back" title="Owner login" lead="See today’s bookings, payments and courts in one place." cheer={welcome !== null}>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void onSubmit();
        }}
      >
        {formError && <Notice tone="danger" message={formError} />}
        {/* Always in the page, so the welcome is announced when it appears; takes no room while empty. */}
        <div role="status" className="empty:-mb-4">
          {welcome !== null && <Notice icon={CheckCircle} title={welcome ? `Welcome back, ${welcome}!` : 'Welcome back!'} message="You're logged in. Taking you to your dashboard…" />}
        </div>
        <TextField
          label="Email"
          icon={EnvelopeSimple}
          placeholder="you@yourfacility.com"
          value={form.values.email}
          onChangeText={(t) => form.set('email', t)}
          error={form.errors.email}
          type="email"
          autoCapitalize="none"
          autoComplete="username"
          enterKeyHint="next"
        />
        <TextField
          label="Password"
          icon={LockSimple}
          value={form.values.password}
          onChangeText={(t) => form.set('password', t)}
          error={form.errors.password}
          secureTextEntry
          autoComplete="current-password"
          enterKeyHint="go"
        />
        <Link
          href={routes.forgotPassword(form.values.email.trim() || undefined)}
          onClick={notePush}
          className="-mt-2 self-end rounded-badge t-label text-accent underline-offset-4 hover:underline"
        >
          Forgot password?
        </Link>
        <Button type="submit" label="Log in" size="lg" block loading={submitting} />
      </form>

      <p className="text-center t-body-sm text-text-muted">
        New to SportVenue?{' '}
        <Link
          href={routes.requestDemo()}
          onClick={notePush}
          className="rounded-badge font-semibold text-accent underline-offset-4 hover:underline"
        >
          Get started
        </Link>
      </p>

      {USE_MOCKS && (
        <div className="flex flex-col items-center gap-3 rounded-card border border-dashed border-border p-4">
          <AppText variant="body-sm" tone="muted">
            Demo mode: sample owners
          </AppText>
          <div className="grid grid-cols-2 gap-2 self-stretch">
            <Button
              label="Seeded facility"
              variant="ghost"
              size="sm"
              block
              aria-label="Seeded facility: fill in the owner account with sample data"
              onPress={() => form.patch({ email: 'john@baselinepadel.example', password: 'sportvenue123' })}
            />
            <Button
              label="Empty facility"
              variant="ghost"
              size="sm"
              block
              aria-label="Empty facility: fill in the owner account with no data"
              onPress={() => form.patch({ email: 'emma@greenlinearena.example', password: 'sportvenue123' })}
            />
          </div>
        </div>
      )}
    </AuthLayout>
  );
}
