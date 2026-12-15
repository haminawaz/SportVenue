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

/** This device's time zone if it is one we offer, because that is most likely where the facility is. The owner can change it in the facility settings. */
function likelyTimeZone() {
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return REGION.timeZones.includes(here) ? here : REGION.timeZone;
}

/**
 * Public endpoints: no session needed. "Get started" signs the owner up: the
 * account waits for approval, and the answer is the same if the email already
 * has one. The other two are requests we answer by hand.
 */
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

/**
 * Forgot password. The answer is the same whether or not the email has an
 * account. Demo builds have no inbox, so the mock server also returns the
 * reset link's token for the app to offer directly.
 */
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

/**
 * Confirms the email behind a link, and says whether that account is already
 * active or still waiting for approval. A 410 means invalid, expired or
 * already used (see the error code).
 */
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
