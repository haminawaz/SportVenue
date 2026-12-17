import { Suspense, type ReactNode } from 'react';

import { SignedIn, Waiting } from '@/session/Session';
import { Shell } from '@/session/Shell';

/** Every page but sign-in. Suspense because list filters are read from the address, which only the browser knows. */
export default function PanelLayout({ children }: { children: ReactNode }) {
  return (
    <SignedIn>
      <Shell>
        <Suspense fallback={<Waiting />}>{children}</Suspense>
      </Shell>
    </SignedIn>
  );
}
