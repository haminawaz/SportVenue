import { useInfiniteQuery, useQuery } from '@tanstack/react-query';

import { apiRequest } from '@/api/client';
import { bookingEffects, qk } from '@/api/queryKeys';
import { useAppMutation } from '@/api/useAppMutation';
import type { OutstandingBalance, Page, Payment, PaymentMethod } from '@/domain/types';
import type { CalendarDate } from '@/lib/datetime';

export type OutstandingSort = 'amount' | 'oldest';
export type RecordPaymentInput = { bookingId: string; amount: number; method: PaymentMethod; note?: string };

const enc = encodeURIComponent;

/** `from`/`to` are inclusive facility-local days of receipt; with either set the response adds `totalAmount`. */
export type PaymentFilters = { customerId?: string; bookingId?: string; from?: CalendarDate; to?: CalendarDate };

export const paymentsService = {
  list: (p: PaymentFilters, cursor?: string | null, limit = 20) =>
    apiRequest<Page<Payment> & { totalAmount?: number }>('/api/payments', { query: { ...p, cursor: cursor ?? undefined, limit } }),
  outstanding: (p: { sort?: OutstandingSort; customerId?: string }, cursor?: string | null) =>
    apiRequest<Page<OutstandingBalance> & { totalAmount: number }>('/api/payments/outstanding', { query: { ...p, cursor: cursor ?? undefined, limit: 20 } }),
  get: (id: string) => apiRequest<Payment>(`/api/payments/${enc(id)}`),
  record: (input: RecordPaymentInput) => apiRequest<Payment>('/api/payments', { method: 'POST', body: input }),
};

export function usePayments(params: { customerId?: string; bookingId?: string }) {
  return useInfiniteQuery({
    queryKey: [...qk.payments, 'list', params],
    queryFn: ({ pageParam }) => paymentsService.list(params, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 30_000,
  });
}

export function useOutstanding(params: { sort?: OutstandingSort; customerId?: string }) {
  return useInfiniteQuery({
    queryKey: [...qk.payments, 'outstanding', params],
    queryFn: ({ pageParam }) => paymentsService.outstanding(params, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 30_000,
  });
}

export function usePayment(id: string) {
  return useQuery({ queryKey: [...qk.payments, 'detail', id], queryFn: () => paymentsService.get(id), staleTime: 15_000 });
}

export function useRecordPayment() {
  return useAppMutation({
    mutationFn: paymentsService.record,
    invalidate: bookingEffects,
    successMessage: 'Payment recorded',
    errorTitle: "Couldn't record payment",
  });
}
