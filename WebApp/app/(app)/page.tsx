import type { Metadata } from 'next';

import { FacilityDashboardScreen } from '@/features/dashboard/FacilityDashboardScreen';

/** Signed-out visitors and crawlers go on to /welcome from here, so keep "/" out of search results but followable. */
export const metadata: Metadata = { robots: { index: false, follow: true } };

export default function Page() {
  return <FacilityDashboardScreen />;
}
