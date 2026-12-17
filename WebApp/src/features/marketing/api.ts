import { useMutation, useQuery } from '@tanstack/react-query';

import { apiRequest } from '@/api/client';
import { REGION } from '@/config/region';

/** Why the owner filled in the form: sign up, see a demo first, or get pricing. */
export type LeadIntent = 'start' | 'demo' | 'quote';

export type DemoRequest = {
  intent?: LeadIntent;
  name: string;
  facilityName: string;
  city: string;
  phone: string;
  email: string;
  courts: string;
  note?: string;
};

/** This device's time zone if we offer it, since the facility is most likely there. */
function likelyTimeZone() {
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return REGION.timeZones.includes(here) ? here : REGION.timeZone;
}

/** Public endpoints; sign-up answers the same whether or not the email already has an account. */
export function useRequestDemo() {
  return useMutation({
    mutationFn: ({ intent = 'start', ...input }: DemoRequest) =>
      intent === 'start'
        ? apiRequest<unknown>('/api/auth/register', { method: 'POST', body: { ...input, timezone: likelyTimeZone(), currency: REGION.currency } })
        : apiRequest<unknown>('/api/leads', { method: 'POST', body: { ...input, intent } }),
  });
}

/** Sends the confirmation link again. The answer is the same whatever the address. */
export function useResendVerification() {
  return useMutation({
    mutationFn: (email: string) => apiRequest<unknown>('/api/auth/resend-verification', { method: 'POST', body: { email } }),
  });
}

/** Same answer for any email; the mock server also returns the token because demo builds have no inbox. */
export type ForgotPasswordResponse = { demoResetToken?: string };

export function useForgotPassword() {
  return useMutation({
    mutationFn: (email: string) => apiRequest<ForgotPasswordResponse>('/api/auth/forgot-password', { method: 'POST', body: { email } }),
  });
}

/** Checks a reset link before showing the form. A 410 means invalid, expired or already used (see the error code). */
export function useResetLink(token: string) {
  return useQuery({
    queryKey: ['auth', 'reset-link', token],
    queryFn: () => apiRequest<{ email: string }>(`/api/auth/reset-password/${encodeURIComponent(token)}`),
    enabled: token.length > 0,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
}

/** Confirms the email and says if the account is active or awaiting approval; 410 means invalid, expired or used. */
export function useVerifyEmail() {
  return useMutation({
    mutationFn: (token: string) => apiRequest<{ status: 'PENDING' | 'ACTIVE' }>('/api/auth/verify-email', { method: 'POST', body: { token } }),
  });
}

export function useResetPassword() {
  return useMutation({
    mutationFn: (input: { token: string; password: string }) => apiRequest<void>('/api/auth/reset-password', { method: 'POST', body: input }),
  });
}
