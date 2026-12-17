import { ApiError } from '@/api/client';
import type { Analytics, BookingDetail, BookingQuote, CourtAvailability, CourtSummary, Customer, CustomerCredits, CustomerDetail, Page, Payment } from '@/domain/types';
import { addDays, todayIn } from '@/lib/datetime';

import { handleMockRequest } from '..';

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

async function signIn(email: string) {
  const { accessToken } = (await handleMockRequest({ method: 'POST', path: '/api/auth/sign-in', query: {}, body: { email, password: 'sportvenue123' }, token: null })) as {
    accessToken: string;
  };
  return <T,>(method: Method, path: string, body?: unknown, query: Record<string, unknown> = {}) =>
    handleMockRequest({ method, path, query, body, token: accessToken }) as Promise<T>;
}

async function expectStatus(p: Promise<unknown>, status: number) {
  await expect(p).rejects.toBeInstanceOf(ApiError);
  await p.catch((e: ApiError) => expect(e.status).toBe(status));
}

const tomorrow = () => addDays(todayIn('America/Chicago'), 1);

describe('mock server', () => {
  test('rejects wrong passwords', async () => {
    await expectStatus(handleMockRequest({ method: 'POST', path: '/api/auth/sign-in', query: {}, body: { email: 'john@baselinepadel.example', password: 'nope' }, token: null }), 401);
  });

  test('requests without a session are unauthorized', async () => {
    await expectStatus(handleMockRequest({ method: 'GET', path: '/api/courts', query: {}, body: undefined, token: 'stale' }), 401);
  });

  test('gives every court’s day in one answer, the same as each court’s own', async () => {
    const api = await signIn('john@baselinepadel.example');
    const date = tomorrow();
    const courts = await api<CourtSummary[]>('GET', '/api/courts');
    const each = await Promise.all(courts.map((c) => api<CourtAvailability>('GET', `/api/courts/${c.id}/availability`, undefined, { date })));
    expect(await api<CourtAvailability[]>('GET', '/api/courts/availability', undefined, { date })).toEqual(each);
    await expectStatus(api('GET', '/api/courts/availability', undefined, { date: 'tomorrow' }), 422);
  });

  test('books a free slot, prices it server-side, and refuses a double booking', async () => {
    const api = await signIn('john@baselinepadel.example');
    const date = tomorrow();
    const availability = await api<CourtAvailability>('GET', '/api/courts/court_2/availability', undefined, { date });
    const free = availability.slots.find((s) => s.status === 'FREE');
    expect(free).toBeDefined();

    const customers = await api<Page<Customer>>('GET', '/api/customers', undefined, { filter: 'active' });
    const body = { courtId: 'court_2', customerId: customers.items[0].id, startAt: free!.startAt, endAt: free!.endAt };

    const booking = await api<BookingDetail>('POST', '/api/bookings', body);
    expect(booking.total).toBeGreaterThan(0);
    expect(booking.outstanding).toBe(booking.total);
    expect(booking.paymentStatus).toBe('UNPAID');

    await expectStatus(api('POST', '/api/bookings', body), 409);
  });

  test('a paid booking moved to a cheaper court says what is due back, as the real server does', async () => {
    const api = await signIn('john@baselinepadel.example');
    const courts = [...(await api<CourtSummary[]>('GET', '/api/courts', undefined, { status: 'ACTIVE' }))].sort((a, b) => b.hourlyRate - a.hourlyRate);
    const [dear, cheap] = [courts[0], courts.at(-1)!];
    const date = addDays(tomorrow(), 12);
    const at = (courtId: string) => ({ courtId, startAt: `${date}T09:00:00`, endAt: `${date}T10:00:00` });
    const booking = await api<BookingDetail>('POST', '/api/bookings', { ...at(dear.id), customerId: 'cust_10' });
    await api('POST', '/api/payments', { bookingId: booking.id, amount: booking.total, method: 'CARD' });

    const preview = await api<BookingQuote>('POST', '/api/bookings/quote', { ...at(cheap.id), bookingId: booking.id });
    const moved = await api<BookingDetail>('POST', `/api/bookings/${booking.id}/reschedule`, at(cheap.id));
    const due = Math.round((booking.total - moved.total) * 100) / 100;
    expect(due).toBeGreaterThan(0);
    expect(moved).toMatchObject({ paid: booking.total, refundDue: due, outstanding: 0, paymentStatus: 'REFUND_DUE', adjustments: [{ kind: 'REFUND_DUE', amount: due }] });
    expect(preview).toMatchObject({ total: moved.total, refundDue: due, outstanding: 0 });
    expect(moved.payments).toMatchObject([{ amount: booking.total, bookingRefundDue: due }]);

    await expectStatus(api('POST', `/api/bookings/${booking.id}/refunds`, { amount: due + 1, method: 'CASH' }), 422);
    expect(await api<BookingDetail>('POST', `/api/bookings/${booking.id}/refunds`, { amount: due, method: 'CASH' })).toMatchObject({ refunded: due, refundDue: 0, paymentStatus: 'PAID' });
    await expectStatus(api('POST', `/api/bookings/${booking.id}/refunds`, { amount: 1, method: 'CASH' }), 409);
    expect(await api<BookingDetail>('POST', `/api/bookings/${booking.id}/cancel`, { reason: 'Weather', refund: true })).toMatchObject({ refunded: booking.total, refundDue: 0, paymentStatus: 'REFUNDED' });
  });

  test('a refund kept as credit pays for a later booking, and no dollar counts twice', async () => {
    const api = await signIn('john@baselinepadel.example');
    const courts = [...(await api<CourtSummary[]>('GET', '/api/courts', undefined, { status: 'ACTIVE' }))].sort((a, b) => b.hourlyRate - a.hourlyRate);
    const date = addDays(tomorrow(), 14);
    const at = (courtId: string, hour: string) => ({ courtId, startAt: `${date}T${hour}:00:00`, endAt: `${date}T${String(Number(hour) + 1).padStart(2, '0')}:00:00` });
    const spent = async () => (await api<CustomerDetail>('GET', '/api/customers/cust_11')).totalSpent;
    const before = await spent();
    const booking = await api<BookingDetail>('POST', '/api/bookings', { ...at(courts[0].id, '09'), customerId: 'cust_11' });
    await api('POST', '/api/payments', { bookingId: booking.id, amount: booking.total, method: 'CARD' });
    const { refundDue } = await api<BookingDetail>('POST', `/api/bookings/${booking.id}/reschedule`, at(courts.at(-1)!.id, '09'));

    await expectStatus(api('POST', `/api/bookings/${booking.id}/credits`, { amount: refundDue }), 422);
    expect(await api<BookingDetail>('POST', `/api/bookings/${booking.id}/credits`, { amount: refundDue, agreed: true })).toMatchObject({ credited: refundDue, refundDue: 0, customerCredit: refundDue, paymentStatus: 'PAID' });
    await expectStatus(api('POST', `/api/bookings/${booking.id}/refunds`, { amount: 1, method: 'CASH' }), 409);

    const next = await api<BookingDetail>('POST', '/api/bookings', { ...at(courts[0].id, '11'), customerId: 'cust_11' });
    await expectStatus(api('POST', `/api/bookings/${next.id}/credit-payments`, { amount: refundDue + 0.01 }), 422);
    const paid = await api<BookingDetail>('POST', `/api/bookings/${next.id}/credit-payments`, { amount: refundDue });
    expect(paid).toMatchObject({ paid: refundDue, customerCredit: 0, payments: [{ method: 'CREDIT' }] });
    expect(await api<Payment>('GET', `/api/payments/${paid.payments[0].id}`)).toMatchObject({ creditFrom: [{ bookingReference: booking.reference, amount: refundDue }] });
    expect(await api<CustomerCredits>('GET', '/api/customers/cust_11/credits')).toMatchObject({ balance: 0, credits: [{ used: refundDue, remaining: 0, uses: [{ bookingReference: next.reference }] }] });
    await expectStatus(api('POST', `/api/bookings/${next.id}/credit-payments`, { amount: 1 }), 409);
    expect(await spent()).toBeCloseTo(before + booking.total, 2);
  });

  test('records partial then full payment and blocks overpayment', async () => {
    const api = await signIn('john@baselinepadel.example');
    const date = tomorrow();
    const slot = (await api<CourtAvailability>('GET', '/api/courts/court_1/availability', undefined, { date })).slots.filter((s) => s.status === 'FREE').at(-1)!;
    const booking = await api<BookingDetail>('POST', '/api/bookings', { courtId: 'court_1', customerId: 'cust_10', startAt: slot.startAt, endAt: slot.endAt });

    await expectStatus(api('POST', '/api/payments', { bookingId: booking.id, amount: booking.total + 1, method: 'CASH' }), 422);
    await api('POST', '/api/payments', { bookingId: booking.id, amount: 10, method: 'CARD' });
    let after = await api<BookingDetail>('GET', `/api/bookings/${booking.id}`);
    expect(after.paymentStatus).toBe('PARTIALLY_PAID');
    expect(after.outstanding).toBe(booking.total - 10);

    await api('POST', '/api/payments', { bookingId: booking.id, amount: after.outstanding, method: 'CARD' });
    after = await api<BookingDetail>('GET', `/api/bookings/${booking.id}`);
    expect(after.paymentStatus).toBe('PAID');
    expect(after.history.some((h) => h.type === 'PAYMENT')).toBe(true);
  });

  test('courts with booking history cannot be deleted', async () => {
    const api = await signIn('john@baselinepadel.example');
    await expectStatus(api('DELETE', '/api/courts/court_1'), 409);
  });

  test('overlapping time-based rates are rejected', async () => {
    const api = await signIn('john@baselinepadel.example');
    await expectStatus(api('POST', '/api/pricing/rules', { name: 'Clash', courtId: 'court_1', weekdays: [1], startTime: '19:00', endTime: '21:00', hourlyRate: 7000, active: true }), 409);
  });

  test('validates customer input and duplicate phones', async () => {
    const api = await signIn('john@baselinepadel.example');
    await expectStatus(api('POST', '/api/customers', { name: 'A', phone: '12' }), 422);
    const existing = (await api<Page<Customer>>('GET', '/api/customers')).items[0];
    await expectStatus(api('POST', '/api/customers', { name: 'New Person', phone: existing.phone }), 422);
  });

  test('court list reports utilization for active courts only', async () => {
    const api = await signIn('john@baselinepadel.example');
    const courts = await api<CourtSummary[]>('GET', '/api/courts');
    expect(courts.find((c) => c.id === 'court_5')?.todayUtilization).toBe(0);
    expect(courts.length).toBeGreaterThanOrEqual(5);
  });

  test('reports revenue already booked for the days after the period, apart from every total', async () => {
    const api = await signIn('john@baselinepadel.example');
    const today = todayIn('America/Chicago');
    const period = { startDate: addDays(today, -3), endDate: today };
    const plain = await api<Analytics>('GET', '/api/analytics', undefined, period);
    const withAhead = await api<Analytics>('GET', '/api/analytics', undefined, { ...period, aheadUntil: addDays(today, 3) });
    expect(plain.revenue.bookedAhead).toBeUndefined();
    expect(withAhead.revenue.total).toBe(plain.revenue.total);
    expect(withAhead.revenue.changePercent).toBe(plain.revenue.changePercent);
    expect(withAhead.revenue.bookedAhead?.map((d) => d.date)).toEqual([1, 2, 3].map((n) => addDays(today, n)));
    expect(withAhead.revenue.bookedAhead?.some((d) => d.amount > 0)).toBe(true);
    await expectStatus(api('GET', '/api/analytics', undefined, { ...period, aheadUntil: today }), 422);
    await expectStatus(api('GET', '/api/analytics', undefined, { ...period, aheadUntil: addDays(today, 100) }), 422);
  });

  test('measures changes against the comparison period asked for, and says which one it used', async () => {
    const api = await signIn('john@baselinepadel.example');
    const today = todayIn('America/Chicago');
    const period = { startDate: addDays(today, -2), endDate: today };
    const plain = await api<Analytics>('GET', '/api/analytics', undefined, period);
    expect(plain.comparison).toEqual({ startDate: addDays(today, -5), endDate: addDays(today, -3) });
    const lastWeek = { compareStartDate: addDays(today, -9), compareEndDate: addDays(today, -7) };
    const compared = await api<Analytics>('GET', '/api/analytics', undefined, { ...period, ...lastWeek });
    expect(compared.comparison).toEqual({ startDate: lastWeek.compareStartDate, endDate: lastWeek.compareEndDate });
    expect(compared.revenue.total).toBe(plain.revenue.total);
    // A comparison must end before the period starts.
    await expectStatus(api('GET', '/api/analytics', undefined, { ...period, compareStartDate: addDays(today, -3), compareEndDate: today }), 422);
  });
});

describe('second owner with an empty facility', () => {
  const EMPTY = 'emma@greenlinearena.example';
  const range = () => {
    const end = todayIn('America/Chicago');
    return { startDate: addDays(end, -29), endDate: end };
  };
  /** No NaN, Infinity or null where a number is expected, anywhere in a response. */
  const expectFiniteNumbers = (value: unknown) => {
    const json = JSON.stringify(value, (_k, v) => (typeof v === 'number' && !Number.isFinite(v) ? '__NOT_FINITE__' : v));
    expect(json).not.toContain('__NOT_FINITE__');
  };

  test('signs in to its own facility with nothing seeded', async () => {
    const api = await signIn(EMPTY);
    const me = await api<{ facility: { name: string } }>('GET', '/api/me');
    expect(me.facility.name).toBe('Greenline Sports Arena');

    expect(await api<unknown[]>('GET', '/api/courts')).toEqual([]);
    for (const path of ['/api/bookings', '/api/customers', '/api/payments', '/api/payments/outstanding', '/api/notifications', '/api/pricing/history']) {
      const page = await api<Page<unknown>>('GET', path);
      expect(page.items).toEqual([]);
    }
    expect(await api<unknown[]>('GET', '/api/opportunities')).toEqual([]);
    expect(await api<unknown[]>('GET', '/api/pricing/rules')).toEqual([]);
    expect(await api<unknown[]>('GET', '/api/pricing/discounts')).toEqual([]);
    expect(await api<{ count: number }>('GET', '/api/notifications/unread-count')).toEqual({ count: 0 });
  });

  test('dashboard and analytics are all zeros, never NaN', async () => {
    const api = await signIn(EMPTY);
    const dashboard = await api<{ summary: { revenue: { amount: number }; bookings: { count: number }; utilization: { percentage: number } } }>('GET', '/api/owner/dashboard', undefined, range());
    expect(dashboard.summary.revenue.amount).toBe(0);
    expect(dashboard.summary.bookings.count).toBe(0);
    expect(dashboard.summary.utilization.percentage).toBe(0);
    expectFiniteNumbers(dashboard);
    expectFiniteNumbers(await api('GET', '/api/analytics', undefined, range()));
    expectFiniteNumbers(await api('GET', '/api/billing/subscription'));
  });

  test("owners never see each other's data", async () => {
    const seededApi = await signIn('john@baselinepadel.example');
    const emptyApi = await signIn(EMPTY);
    expect((await seededApi<unknown[]>('GET', '/api/courts')).length).toBeGreaterThan(0);
    expect(await emptyApi<unknown[]>('GET', '/api/courts')).toEqual([]);
    expect((await seededApi<Page<unknown>>('GET', '/api/customers')).items.length).toBeGreaterThan(0);
  });

  test('the empty owner can add a first court and customer, and they stay in their facility', async () => {
    const api = await signIn(EMPTY);
    await api('POST', '/api/courts', { name: 'Court A', sport: 'Padel', indoor: true, hourlyRate: 4000, slotMinutes: 60 });
    await api('POST', '/api/customers', { name: 'Mark Stevens', phone: '+1 (512) 555-0199' });
    expect((await api<unknown[]>('GET', '/api/courts')).length).toBe(1);
    expect((await api<Page<unknown>>('GET', '/api/customers')).items.length).toBe(1);

    const seededApi = await signIn('john@baselinepadel.example');
    const seededCourts = await seededApi<CourtSummary[]>('GET', '/api/courts');
    expect(seededCourts.some((c) => c.name === 'Court A')).toBe(false);
  });
});
