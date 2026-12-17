import { keepPreviousData, MutationCache, QueryCache, QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useToast } from '@/ui/Toast';

import { ApiError, messageOf, request } from './client';
import type { AuditEntry, Dashboard, HistoryEntry, Me, Owner, OwnerRow, Page, Plan, RenewalRequest, Rule } from './types';

const ME = ['me'];

/** The session ended on the server, wherever the app noticed. The panel then goes to the sign-in page. */
const isSignedOut = (error: unknown) => error instanceof ApiError && error.status === 401 && error.code !== 'BAD_CREDENTIALS';

export function createQueryClient() {
  const onError = (error: unknown) => {
    if (isSignedOut(error)) client.setQueryData(ME, null);
  };
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      queries: {
        // A refusal stays a refusal. Only a lost connection or a failure of the server is worth another try.
        retry: (failures, error) => failures < 2 && !(error instanceof ApiError && error.status < 500),
        staleTime: 5_000,
      },
    },
  });
  return client;
}

/** The Super Admin, null when nobody is signed in, undefined while that is not known yet. */
export const useMe = () =>
  useQuery({
    queryKey: ME,
    queryFn: () =>
      request<Me>('/me').catch((error: unknown) => {
        if (isSignedOut(error)) return null;
        throw error;
      }),
    staleTime: Infinity,
  });

type Query = Record<string, string | number | undefined>;

const useRead = <T>(path: string, query: Query = {}, enabled = true) =>
  useQuery({ queryKey: [path, query], queryFn: ({ signal }) => request<T>(path, { query, signal }), placeholderData: keepPreviousData, enabled });

export const useDashboard = () => useRead<Dashboard>('/dashboard');
export const useOwners = (query: Query) => useRead<Page<OwnerRow>>('/owners', query);
export const useRenewalRequests = (query: Query) => useRead<Page<RenewalRequest>>('/renewal-requests', query);
/** Only this panel changes plans, and every change refetches them, so four screens can share one answer for a minute. */
export const usePlans = () => useQuery({ queryKey: ['/plans', {}], queryFn: ({ signal }) => request<Plan[]>('/plans', { signal }), placeholderData: keepPreviousData, staleTime: 60_000 });
export const useRules = () => useRead<Rule[]>('/opportunity-rules');
export const useAudit = (query: Query) => useRead<Page<AuditEntry>>('/audit', query);
export const useHistory = (ownerId: string, query: Query) => useRead<Page<HistoryEntry>>(`/owners/${ownerId}/subscription/history`, query);
/** Never shows one owner while another is loading. */
export const useOwner = (id: string) => useQuery({ queryKey: [`/owners/${id}`], queryFn: ({ signal }) => request<Owner>(`/owners/${id}`, { signal }) });

export type Change = {
  path: string;
  method?: 'POST' | 'PUT';
  body?: object;
  /** Said once it is saved. */
  done: string;
};

/** Refetches everything after refusals too (data often changed); field errors go to the form, others to a toast. */
export function useChange({ onDone, inline }: { onDone?: () => void; /** The form shows every error itself. */ inline?: boolean } = {}) {
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ path, method = 'POST', body }: Change) => request<{ emailSent?: boolean } | undefined>(path, { method, body }),
    onSuccess: (answer, { done }) => {
      if (answer?.emailSent === false) toast(`${done} The email to the owner could not be sent, so tell them yourself.`, 'error');
      else toast(done);
      onDone?.();
    },
    onError: (error) => {
      const forTheForm = inline || (error instanceof ApiError && Object.keys(error.fieldErrors).length > 0);
      if (!forTheForm && !isSignedOut(error)) toast(messageOf(error), 'error');
    },
    onSettled: () => client.invalidateQueries({ predicate: (query) => query.queryKey[0] !== 'me' }),
  });
}

export const fieldErrorsOf = (error: unknown): Record<string, string | undefined> => (error instanceof ApiError ? error.fieldErrors : {});
