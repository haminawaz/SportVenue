'use client';

import { useEffect, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';

import { routes } from '@/navigation/routes';
import { useAuth } from '@/session/SessionProvider';
import { Spinner } from '@/ui/Spinner';

/** Signed-out screens render while the session loads, so prerendered HTML has the real page; signed-in ones wait. */
export function AuthGate({ require, children }: { require: 'signedIn' | 'signedOut'; children: ReactNode }) {
  const { status } = useAuth();
  const router = useRouter();
  const wrongSide = status !== 'loading' && status !== require;

  useEffect(() => {
    if (wrongSide) router.replace(require === 'signedIn' ? routes.welcome : routes.home);
  }, [wrongSide, require, router]);

  const show = status === require || (status === 'loading' && require === 'signedOut');
  if (!show) {
    return (
      <div className="flex min-h-dvh flex-1 items-center justify-center bg-background text-accent">
        <Spinner size={28} label="Loading" />
      </div>
    );
  }
  return <>{children}</>;
}
