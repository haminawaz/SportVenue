import { Brand } from '@/session/Shell';
import { SignInForm } from '@/session/SignInForm';

export const metadata = { title: 'Sign in' };

export default function SignInPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-ink px-4 py-10">
      <div className="w-full max-w-[400px] rounded-hero bg-surface p-6 sm:p-8">
        <Brand />
        <h1 className="t-page-title mt-6">Sign in</h1>
        <p className="t-text mt-1 mb-6 text-text-muted">Only for the person who runs SportVenue. Facility owners sign in on the SportVenue website.</p>
        <SignInForm />
      </div>
    </main>
  );
}
