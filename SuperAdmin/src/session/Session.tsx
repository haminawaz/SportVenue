'use client';

import { QueryClientProvider } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

import { request } from '@/api/client';
import { createQueryClient, useMe } from '@/api/queries';
import type { Me } from '@/api/types';
import { LoadError } from '@/ui/Page';
import { ToastProvider } from '@/ui/Toast';

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(createQueryClient);
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>{children}</ToastProvider>
    </QueryClientProvider>
  );
}

/** Where to go after signing in. Only a page of this panel: an address from outside could be a trap. */
export function safeNext(next: string | null): string {
  const here = 'http://panel.invalid';
  const url = next?.startsWith('/') && URL.canParse(next, here) ? new URL(next, here) : null;
  return url?.origin === here && !url.pathname.startsWith('/sign-in') ? url.pathname + url.search : '/';
}

export function Waiting() {
  return (
    <div role="status" className="flex min-h-dvh items-center justify-center text-accent">
      <span aria-hidden className="size-7 animate-spin rounded-full border-2 border-current border-r-transparent" />
      <span className="sr-only">Loading</span>
    </div>
  );
}

const AdminContext = createContext<Me | null>(null);

/** The signed-in Super Admin. */
export function useAdmin() {
  const admin = useContext(AdminContext);
  if (!admin) throw new Error('Only for pages behind SignedIn.');
  return admin;
}

/**
 * Shows the panel once the server has said who this is. This is for convenience
 * only: the pages hold no data, and the API answers nobody without a session.
 */
export function SignedIn({ children }: { children: ReactNode }) {
  const me = useMe();
  const router = useRouter();
  const signedOut = me.data === null;

  useEffect(() => {
    if (!signedOut) return;
    // Read here and not while rendering, so it happens once, also while the address is already changing.
    const here = window.location.pathname + window.location.search;
    router.replace(here === '/' ? '/sign-in' : `/sign-in?next=${encodeURIComponent(here)}`);
  }, [signedOut, router]);

  if (me.data) return <AdminContext value={me.data}>{children}</AdminContext>;
  if (me.isError) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <LoadError error={me.error} onRetry={() => void me.refetch()} busy={me.isFetching} />
      </div>
    );
  }
  return <Waiting />;
}

/** Ends the session on the server, then loads the sign-in page anew, which leaves nothing in memory. */
export async function signOut() {
  await request('/auth/sign-out', { method: 'POST' });
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- on purpose: a full load empties the memory.
  window.location.assign('/sign-in');
}
