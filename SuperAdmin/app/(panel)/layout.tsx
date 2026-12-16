import { Suspense, type ReactNode } from 'react';

import { SignedIn, Waiting } from '@/session/Session';
import { Shell } from '@/session/Shell';

/** Every page but the sign-in page. Suspense: the filters of the lists are read from the address, which only the browser knows. */
export default function PanelLayout({ children }: { children: ReactNode }) {
  return (
    <SignedIn>
      <Shell>
        <Suspense fallback={<Waiting />}>{children}</Suspense>
      </Shell>
    </SignedIn>
  );
}
