import { QueryClient } from '@tanstack/react-query';

import { ApiError } from './client';

const MAX_RETRIES = 2;

function shouldRetry(failureCount: number, error: unknown) {
  if (failureCount >= MAX_RETRIES) return false;
  if (error instanceof ApiError) {
    // Client errors will not fix themselves, except rate limiting.
    return error.status === 429 || error.status >= 500;
  }
  return true;
}

/** Returning to the tab counts as focus, so stale queries refetch; going offline pauses queries. */
export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: shouldRetry,
        retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 8000),
      },
      mutations: { retry: false },
    },
  });
}
