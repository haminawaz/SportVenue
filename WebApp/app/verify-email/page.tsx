import { Suspense } from 'react';
import type { Metadata } from 'next';

import { VerifyEmailScreen } from '@/features/marketing/screens/VerifyEmailScreen';

/** Confirmation links carry a private token: never index them. */
export const metadata: Metadata = {
  title: 'Confirm your email',
  robots: { index: false, follow: false },
};

/** Outside the signed-out group, like the password reset, so it works signed in or not. */
export default function Page() {
  return (
    <Suspense fallback={null}>
      <VerifyEmailScreen />
    </Suspense>
  );
}
