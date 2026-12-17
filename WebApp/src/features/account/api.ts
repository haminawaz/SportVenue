import { useQuery } from '@tanstack/react-query';

import { apiDownload, apiRequest } from '@/api/client';
import { qk } from '@/api/queryKeys';
import { useAppMutation } from '@/api/useAppMutation';
import type { NotificationPreferences, PlanOffer, Subscription } from '@/domain/types';
import type { MeResponse } from '@/session/types';


export type ProfileInput = { firstName: string; lastName: string; email: string; phone?: string };

export const accountService = {
  updateProfile: (input: ProfileInput) => apiRequest<MeResponse>('/api/me', { method: 'PATCH', body: input }),
  preferences: () => apiRequest<NotificationPreferences>('/api/me/notification-preferences'),
  savePreferences: (input: Partial<NotificationPreferences>) => apiRequest<NotificationPreferences>('/api/me/notification-preferences', { method: 'PUT', body: input }),
  subscription: () => apiRequest<Subscription>('/api/billing/subscription'),
  plans: () => apiRequest<PlanOffer[]>('/api/billing/plans'),
  exportData: () => apiDownload('/api/export'),
  /** Without a plan: to go on with the one they have. */
  requestPlan: (input: { planId?: string }) => apiRequest<{ plan: string | null }>('/api/billing/requests', { method: 'POST', body: input }),
};

export function usePreferences() {
  return useQuery({ queryKey: qk.preferences, queryFn: accountService.preferences, staleTime: 60_000 });
}
export function useSavePreferences() {
  return useAppMutation({ mutationFn: accountService.savePreferences, invalidate: [qk.preferences], errorTitle: "Couldn't save preferences" });
}
export function useSubscription() {
  return useQuery({ queryKey: qk.billing, queryFn: accountService.subscription, staleTime: 60_000 });
}
export function usePlanOffers() {
  return useQuery({ queryKey: [...qk.billing, 'plans'], queryFn: accountService.plans, staleTime: 60_000 });
}
export function useRequestPlan() {
  return useAppMutation({ mutationFn: accountService.requestPlan, invalidate: [qk.billing], successMessage: 'Request sent', errorTitle: "Couldn't send your request", toastValidationErrors: true });
}
