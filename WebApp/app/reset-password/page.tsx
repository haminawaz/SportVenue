import { Suspense } from 'react';
import type { Metadata } from 'next';

import { ResetPasswordScreen } from '@/features/marketing/screens/ResetPasswordScreen';

/** Reset links carry a private token: never index them. */
export const metadata: Metadata = {
  title: 'Set a new password',
  robots: { index: false, follow: false },
};

/** Outside the signed-out group so a signed-in owner can use the emailed link too; the reset ends every session. */
export default function Page() {
  return (
    <Suspense fallback={null}>
      <ResetPasswordScreen />
    </Suspense>
  );
}
