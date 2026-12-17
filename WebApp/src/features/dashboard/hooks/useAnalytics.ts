import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { apiRequest } from '@/api/client';
import { qk } from '@/api/queryKeys';
import type { Analytics } from '@/domain/types';
import type { CalendarDate } from '@/lib/datetime';

type Period = { startDate: CalendarDate; endDate: CalendarDate };

/** Facility report compared with `compare` (default: the period before); `aheadUntil` adds booked future days. */
export function useAnalytics(startDate: CalendarDate, endDate: CalendarDate, aheadUntil?: CalendarDate, compare?: Period) {
  return useQuery({
    queryKey: [...qk.analytics, startDate, endDate, aheadUntil ?? null, compare?.startDate ?? null, compare?.endDate ?? null],
    queryFn: () =>
      apiRequest<Analytics>('/api/analytics', {
        query: { startDate, endDate, aheadUntil, compareStartDate: compare?.startDate, compareEndDate: compare?.endDate },
      }),
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
  });
}
