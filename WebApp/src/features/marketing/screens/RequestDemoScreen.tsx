'use client';

import { useCallback, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Buildings, CheckCircle, EnvelopeSimple, MapPin, PaperPlaneTilt, Phone, User } from '@phosphor-icons/react';

import { toUserFacingError } from '@/api/errors';
import { USE_MOCKS } from '@/config/env';
import { rules, useForm } from '@/lib/useForm';
import { PHONE_EXAMPLE } from '@/lib/phone';
import { routes } from '@/navigation/routes';
import { notePush, useAppRouter } from '@/navigation/useAppRouter';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { FieldShell, TextField } from '@/ui/Fields';
import { Notice } from '@/ui/States';
import { SegmentedControl } from '@/ui/Tabs';

import { useRequestDemo, useResendVerification, type DemoRequest, type LeadIntent } from '../api';
import { AuthLayout } from '../components/AuthLayout';

type Values = Omit<DemoRequest, 'note' | 'intent'> & { note: string };

/** One form, three reasons to fill it in. */
const COPY: Record<LeadIntent, { eyebrow: string; title: string; lead: string; points: string[]; submit: string; done: string }> = {
  start: {
    eyebrow: 'Set up in an afternoon',
    title: 'Get started',
    lead: 'Tell us about your facility. We set up SportVenue with you.',
    points: ['We add your courts, hours and prices for you', 'A walkthrough of bookings and payments', 'One owner account for your whole facility'],
    submit: 'Send details',
    done: 'We have your details and will be in touch soon to set up SportVenue with your courts.',
  },
  demo: {
    eyebrow: 'See it first',
    title: 'Book a demo',
    lead: 'We will show you SportVenue running with courts like yours.',
    points: ['A live walkthrough of the app', 'Bookings, payments and pricing for your sport', 'Bring your questions, no commitment'],
    submit: 'Request demo',
    done: 'We have your details and will be in touch soon to arrange your demo.',
  },
  quote: {
    eyebrow: 'Pricing',
    title: 'Get a quote',
    lead: 'Plans depend on how many courts you run.',
    points: ['A price for your number of courts', 'Answers to your questions about plans', 'No commitment to ask'],
    submit: 'Request quote',
    done: 'We have your details and will send your quote soon.',
  },
};

const COURTS = ['1-2', '3-5', '6-10', '11+'];

/** The mock server drops leads, so demo builds must not promise a reply. */
const DEMO_NOTICE = 'This form is not connected to SportVenue yet, so nothing you enter here is sent to anyone.';
const DEMO_DONE = 'This is a demo, so your details were not sent and nobody will contact you.';

/** The owner tells us about the facility, to sign up, see a demo or get a quote (?intent=demo|quote). Signing up creates an account that waits for approval. */
export function RequestDemoScreen() {
  const raw = useSearchParams().get('intent');
  return <RequestDemoForm intent={raw === 'demo' || raw === 'quote' ? raw : 'start'} />;
}

/**
 * The intake form for one intent. Search params are only known in the
 * browser, so the page also prerenders this with "start" as the Suspense
 * fallback: the static HTML then carries the real form instead of nothing.
 */
export function RequestDemoForm({ intent }: { intent: LeadIntent }) {
  const router = useAppRouter();
  const copy = COPY[intent];
  const request = useRequestDemo();
  const [done, setDone] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const form = useForm<Values>(
    { name: '', facilityName: '', city: '', phone: '', email: '', courts: '3-5', note: '' },
    useCallback(
      (v: Values) => ({
        name: v.name.trim().length < 2 ? 'Enter your name.' : undefined,
        facilityName: v.facilityName.trim().length < 2 ? 'Enter your facility name.' : undefined,
        city: v.city.trim() ? undefined : 'Enter your city.',
        phone: rules.phone(v.phone),
        email: rules.email(v.email),
      }),
      [],
    ),
    // This screen prints its own inline error.
    { reportErrors: false },
  );

  const submit = async () => {
    setSaving(true);
    setFormError(null);
    const ok = await form.submit(async (v) => {
      try {
        await request.mutateAsync({ ...v, intent, note: v.note.trim() || undefined });
      } catch (e) {
        setFormError(toUserFacingError(e, "Couldn't send your details").message);
        throw e;
      }
    });
    setSaving(false);
    if (ok) setDone(form.values.name.trim().split(' ')[0]);
  };

  const home = () => router.back(routes.welcome);

  if (done && intent === 'start' && !USE_MOCKS) return <SignedUp name={done} email={form.values.email.trim()} onHome={home} />;

  if (done) {
    return (
      <AuthLayout eyebrow={copy.eyebrow} title={USE_MOCKS ? 'Demo complete' : 'Request sent'} cheer>
        <div className="surface-card flex flex-col items-center gap-3 p-8">
          <span className="mb-1 flex h-[72px] w-[72px] items-center justify-center rounded-full bg-accent-soft text-accent">
            <CheckCircle size={40} weight="fill" aria-hidden />
          </span>
          <AppText as="h2" variant="display-md" className="text-center">
            Thanks, {done}.
          </AppText>
          <AppText variant="body-md" tone="muted" className="text-center">
            {USE_MOCKS ? DEMO_DONE : copy.done}
          </AppText>
          <Button label="Back to home" size="lg" variant="secondary" block onPress={home} className="w-full" />
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout eyebrow={copy.eyebrow} title={copy.title} lead={copy.lead} points={copy.points} wide>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {USE_MOCKS && <Notice tone="warning" message={`Demo mode: ${DEMO_NOTICE}`} />}
        {formError && <Notice tone="danger" message={formError} />}

        <FormGroup title="About you">
          <TextField label="Your name" icon={User} value={form.values.name} onChangeText={(t) => form.set('name', t)} error={form.errors.name} autoCapitalize="words" autoComplete="name" />
          <TextField label="Phone" icon={Phone} value={form.values.phone} onChangeText={(t) => form.set('phone', t)} error={form.errors.phone} type="tel" autoComplete="tel" placeholder={PHONE_EXAMPLE} />
          <TextField
            label="Email"
            icon={EnvelopeSimple}
            value={form.values.email}
            onChangeText={(t) => form.set('email', t)}
            error={form.errors.email}
            type="email"
            autoCapitalize="none"
            autoComplete="email"
            placeholder="you@yourfacility.com"
            className="sm:col-span-2"
          />
        </FormGroup>

        <FormGroup title="Your facility">
          <TextField label="Facility name" icon={Buildings} value={form.values.facilityName} onChangeText={(t) => form.set('facilityName', t)} error={form.errors.facilityName} autoCapitalize="words" autoComplete="organization" />
          <TextField label="City" icon={MapPin} value={form.values.city} onChangeText={(t) => form.set('city', t)} error={form.errors.city} autoCapitalize="words" autoComplete="address-level2" />
          <FieldShell label="How many courts?">
            <div>
              <SegmentedControl label="How many courts?" value={form.values.courts} options={COURTS.map((c) => ({ value: c, label: c }))} onChange={(c) => form.set('courts', c)} />
            </div>
          </FieldShell>
          <TextField
            label="Anything else?"
            optional
            multiline
            rows={2}
            value={form.values.note}
            onChangeText={(t) => form.set('note', t)}
            maxLength={500}
            placeholder="For example: we run a padel league on weekends"
          />
        </FormGroup>

        <Button type="submit" label={copy.submit} variant="accent" size="lg" block loading={saving} />
        <AppText as="p" variant="small" tone="muted" className="-mt-2 text-center">
          {intent === 'start' ? 'We use these details to set up your account.' : 'We use these details only to reply to your request.'} See our{' '}
          <Link href={routes.privacy} onClick={notePush} className="font-semibold text-accent underline underline-offset-2">
            Privacy Policy
          </Link>
          .
        </AppText>
      </form>

      <div className="flex items-center justify-center gap-1">
        <AppText variant="body-sm" tone="muted">
          Already on SportVenue?
        </AppText>
        <Button label="Log in" variant="tertiary" size="sm" onPress={() => router.push(routes.signIn)} className="self-center" />
      </div>
    </AuthLayout>
  );
}

/** After signing up: what happens next, and the confirmation email again if it does not arrive. */
function SignedUp({ name, email, onHome }: { name: string; email: string; onHome: () => void }) {
  const resend = useResendVerification();
  return (
    <AuthLayout eyebrow={COPY.start.eyebrow} title="Check your email" lead={`Thanks, ${name}. Open the link we sent to ${email} to confirm your address.`} cheer>
      <div className="surface-card flex flex-col gap-4 p-6">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-accent-soft text-accent">
          <PaperPlaneTilt size={24} weight="fill" aria-hidden />
        </span>
        <AppText variant="body-md" tone="muted">
          First, open the link in the email we just sent you. We then review your details, and once your account is active we email you a link to choose a password and log in.
        </AppText>
        {resend.isError && <Notice tone="danger" message={toUserFacingError(resend.error, "Couldn't send the link").message} />}
        <div role="status" className="empty:-mb-4">
          {resend.isSuccess && <Notice icon={CheckCircle} message="We sent it again. Check your spam folder too." />}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button label="Back to home" size="lg" block onPress={onHome} />
          <Button label="Send again" variant="secondary" size="lg" block loading={resend.isPending} onPress={() => resend.mutate(email)} />
        </div>
      </div>
    </AuthLayout>
  );
}

/** A titled block of fields: one a row on phones, two a row from sm up (a field can span both with sm:col-span-2). */
function FormGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={title} className="flex flex-col gap-3">
      <AppText variant="caption-uppercase" tone="muted">
        {title}
      </AppText>
      <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">{children}</div>
    </div>
  );
}
