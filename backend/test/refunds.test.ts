import { addDays, todayIn } from '../src/lib/localTime.ts';
import { asOwner, CUSTOMER, startApp, unexplainedMoney, type Harness, type OwnerApi } from './support/harness.ts';

/** What happens to money that was already paid when a booking is moved, cancelled or given back. */

const JO = 'jo@riverside.example';
const day = addDays(todayIn('America/Chicago'), 1);

type Adjustment = { kind: string; amount: number; method?: string; description: string; note?: string; recordedBy: string };
type Booking = { id: string; status: string; total: number; paid: number; refunded: number; refundDue: number; outstanding: number; paymentStatus: string; payments: { id: string; amount: number; method: string; bookingRefundDue: number; bookingRefunded: number }[]; adjustments: Adjustment[]; history: { type: string; description: string }[] };
type Entity = { id: string };

let t: Harness;
let jo: OwnerApi;
let customer: Entity;
/** Courts by what an hour costs. */
let courts: Record<60 | 80 | 100 | 120, string>;

beforeAll(async () => {
  t = await startApp();
});
beforeEach(async () => {
  await t.empty();
  jo = await asOwner(t, JO);
  customer = await jo.post<Entity>('/api/customers', CUSTOMER);
  const court = async (hourlyRate: number) => (await jo.post<Entity>('/api/courts', { name: `Court at ${hourlyRate}`, sport: 'Padel', indoor: true, hourlyRate, slotMinutes: 60 })).id;
  courts = { 60: await court(60), 80: await court(80), 100: await court(100), 120: await court(120) };
});
/** Whatever a test did, the records must explain the money of every booking. */
afterEach(async () => expect(await unexplainedMoney(t)).toEqual([]));
afterAll(() => t.stop());

type Price = keyof typeof courts;
const clock = (hour: number) => `${String(hour).padStart(2, '0')}:00:00`;
const slot = (price: Price, hour = 10) => ({ courtId: courts[price], startAt: `${day}T${clock(hour)}`, endAt: `${day}T${clock(hour + 1)}` });
const book = (price: Price, hour?: number) => jo.post<Booking>('/api/bookings', { ...slot(price, hour), customerId: customer.id });
const pay = (id: string, amount: number) => jo.post('/api/payments', { bookingId: id, amount, method: 'CARD' });
const move = (id: string, price: Price, hour?: number) => jo.post<Booking>(`/api/bookings/${id}/reschedule`, slot(price, hour), 200);
const give = (id: string, amount: number, extra = {}) => jo.post<Booking>(`/api/bookings/${id}/refunds`, { amount, method: 'CASH', ...extra });
const get = (id: string) => jo.get<Booking>(`/api/bookings/${id}`);
const refusal = async (url: string, body: object) => {
  const response = await jo.try('POST', url, body);
  return [response.status, response.json<{ code: string; message: string; fieldErrors?: object }>()] as const;
};
const paidBooking = async (price: Price, hour?: number) => {
  const { id } = await book(price, hour);
  await pay(id, price);
  return id;
};

describe('moving a paid booking to a cheaper slot', () => {
  test('$100 paid, $80 now: the payment stays, and $20 is due back, said in so many words', async () => {
    const id = await paidBooking(100);
    const [payment] = (await get(id)).payments;
    const moved = await move(id, 80);

    expect(moved).toMatchObject({ total: 80, paid: 100, refunded: 0, refundDue: 20, outstanding: 0, paymentStatus: 'REFUND_DUE' });
    expect(moved.payments).toMatchObject([{ id: payment!.id, amount: 100, method: 'CARD', bookingRefundDue: 20, bookingRefunded: 0 }]);
    expect(moved.adjustments).toMatchObject([{ kind: 'REFUND_DUE', amount: 20, description: 'Moved to a cheaper slot, from $100 to $80', recordedBy: 'Maria Lopez' }]);
    expect(moved.history[0]).toMatchObject({ type: 'RESCHEDULED', description: expect.stringMatching(/Price changed from \$100 to \$80\. \$20 is due back to the customer$/) as string });

    // The same in every list, so nothing says only "paid".
    expect(await jo.get('/api/bookings')).toMatchObject({ items: [{ paymentStatus: 'REFUND_DUE', refundDue: 20 }] });
    expect(await jo.get('/api/payments')).toMatchObject({ items: [{ amount: 100, bookingRefundDue: 20, bookingRefunded: 0 }] });
    expect(await jo.get(`/api/payments/${payment!.id}`)).toMatchObject({ amount: 100, bookingRefundDue: 20 });
    // Nobody is asked for money while they are owed some.
    expect(await refusal('/api/payments', { bookingId: id, amount: 1, method: 'CASH' })).toMatchObject([422, {}]);
    expect(await refusal(`/api/bookings/${id}/payment-reminders`, {})).toMatchObject([409, { code: 'ALREADY_PAID' }]);
  });

  test('giving it back is recorded in parts, never more than is due, and sends nobody anything', async () => {
    const id = await paidBooking(100);
    expect(await refusal(`/api/bookings/${id}/refunds`, { amount: 1, method: 'CASH' })).toMatchObject([409, { code: 'NOTHING_DUE' }]);
    await move(id, 80);
    t.mails.length = 0;
    expect(await refusal(`/api/bookings/${id}/refunds`, { amount: 20.01, method: 'CASH' })).toMatchObject([422, { fieldErrors: { amount: '$20 is due back. Enter that amount or less.' } }]);
    expect(await refusal(`/api/bookings/${id}/refunds`, { amount: 0, method: 'GIFT' })).toMatchObject([422, { fieldErrors: { amount: 'Enter an amount above zero.', method: 'Choose how you gave the money back.' } }]);

    expect(await give(id, 5.5, { note: 'Coins' })).toMatchObject({ refunded: 5.5, refundDue: 14.5, paymentStatus: 'REFUND_DUE' });
    const done = await give(id, 14.5, { method: 'BANK_TRANSFER' });
    expect(done).toMatchObject({ total: 80, paid: 100, refunded: 20, refundDue: 0, outstanding: 0, paymentStatus: 'PAID' });
    expect(done.adjustments).toMatchObject([
      { kind: 'REFUNDED', amount: 14.5, method: 'BANK_TRANSFER' },
      { kind: 'REFUNDED', amount: 5.5, method: 'CASH', note: 'Coins' },
      { kind: 'REFUND_DUE', amount: 20 },
    ]);
    expect(done.payments).toMatchObject([{ amount: 100, bookingRefunded: 20, bookingRefundDue: 0 }]);
    expect(done.history[0]).toMatchObject({ type: 'REFUND', description: '$14.50 given back' });
    expect(await jo.get(`/api/customers/${customer.id}`)).toMatchObject({ totalSpent: 80, outstanding: 0 });
    await t.settle();
    expect(t.mails).toEqual([]);
  });

  test('a booking that is not fully paid only owes less', async () => {
    const { id } = await book(100);
    await pay(id, 50);
    const moved = await move(id, 80);
    expect(moved).toMatchObject({ paid: 50, refundDue: 0, outstanding: 30, paymentStatus: 'PARTIALLY_PAID', adjustments: [] });
    expect(moved.history[0]!.description).toMatch(/Price changed from \$100 to \$80$/);
  });
});

describe('moving a paid booking to a dearer slot', () => {
  test('the difference is still to be paid', async () => {
    const id = await paidBooking(100);
    expect(await move(id, 120)).toMatchObject({ total: 120, paid: 100, outstanding: 20, refundDue: 0, paymentStatus: 'PARTIALLY_PAID', adjustments: [] });
    await pay(id, 20);
    expect(await get(id)).toMatchObject({ paid: 120, outstanding: 0, paymentStatus: 'PAID' });
  });

  test('what is due back pays for it first', async () => {
    const id = await paidBooking(100);
    await move(id, 60);
    const back = await move(id, 80);
    expect(back).toMatchObject({ refundDue: 20, outstanding: 0 });
    expect(back.adjustments).toMatchObject([{ kind: 'USED', amount: 20, description: 'Used for a dearer slot, from $60 to $80' }, { kind: 'REFUND_DUE', amount: 40 }]);
    expect(await move(id, 120)).toMatchObject({ refundDue: 0, outstanding: 20, paymentStatus: 'PARTIALLY_PAID' });
  });

  test('after money was given back, that part is owed again', async () => {
    const id = await paidBooking(100);
    await move(id, 80);
    await give(id, 20);
    expect(await move(id, 100)).toMatchObject({ paid: 100, refunded: 20, outstanding: 20, paymentStatus: 'PARTIALLY_PAID' });
    await t.owner.query(`update bookings set start_at = start_at - interval '3 days', end_at = end_at - interval '3 days'`);
    expect(await jo.get('/api/payments/outstanding')).toMatchObject({ totalAmount: 20, items: [{ outstanding: 20, paid: 80 }] });
    expect(await jo.get(`/api/customers/${customer.id}`)).toMatchObject({ outstanding: 20, totalSpent: 80 });
    await pay(id, 20);
    expect(await get(id)).toMatchObject({ outstanding: 0, refundDue: 0, paymentStatus: 'PAID' });
  });
});

describe('the price shown before a move', () => {
  const preview = (id: string, price: Price) => jo.post<Booking>('/api/bookings/quote', { ...slot(price), bookingId: id }, 200);

  test('is what the move then does, also with the discount of the booking', async () => {
    const { id: discountId } = await jo.post<Entity>('/api/pricing/discounts', { name: 'Students', kind: 'PERCENT', value: 10, courtIds: [], validFrom: day, maxUses: 1, weekdays: [], active: true });
    const { id } = await jo.post<Booking>('/api/bookings', { ...slot(100), customerId: customer.id, discountId });
    await pay(id, 90);
    for (const [price, expected] of [
      [80, { total: 72, refundDue: 18, outstanding: 0 }],
      [120, { total: 108, refundDue: 0, outstanding: 18 }],
      [60, { total: 54, refundDue: 36, outstanding: 0 }],
    ] as const) {
      expect(await preview(id, price)).toMatchObject(expected);
      expect(await move(id, price)).toMatchObject(expected);
    }
    expect((await jo.try('POST', '/api/bookings/quote', { ...slot(80), bookingId: customer.id })).status).toBe(404);
  });
});

describe('cancelling', () => {
  const cancel = (id: string, refund: boolean) => jo.post<Booking>(`/api/bookings/${id}/cancel`, { reason: 'Weather', refund }, 200);

  test('with everything given back, also after a move', async () => {
    const id = await paidBooking(100);
    await move(id, 80);
    const cancelled = await cancel(id, true);
    expect(cancelled).toMatchObject({ status: 'CANCELLED', paid: 100, refunded: 100, refundDue: 0, outstanding: 0, paymentStatus: 'REFUNDED' });
    expect(cancelled.adjustments.map((a) => [a.kind, a.amount])).toEqual([['REFUNDED', 100], ['REFUND_DUE', 80], ['REFUND_DUE', 20]]);
    expect(cancelled.payments).toMatchObject([{ amount: 100 }]);
  });

  test('keeping the payment does not keep what was already due back', async () => {
    const id = await paidBooking(100);
    await move(id, 80);
    const cancelled = await cancel(id, false);
    expect(cancelled).toMatchObject({ status: 'CANCELLED', refunded: 0, refundDue: 20, paymentStatus: 'REFUND_DUE' });
    expect(cancelled.history[0]!.description).toBe('Cancelled: Weather. $20 is due back to the customer');
    expect(await give(id, 20)).toMatchObject({ refundDue: 0, refunded: 20, paymentStatus: 'PAID' });
  });
});

describe('cancelling, with the money to be given back later', () => {
  test('all of it is due, and can then be given back', async () => {
    const id = await paidBooking(100);
    await move(id, 80);
    const cancelled = await jo.post<Booking>(`/api/bookings/${id}/cancel`, { reason: 'Weather', payment: 'DUE' }, 200);
    expect(cancelled).toMatchObject({ status: 'CANCELLED', refunded: 0, refundDue: 100, outstanding: 0, paymentStatus: 'REFUND_DUE' });
    expect(cancelled.adjustments.map((a) => [a.kind, a.amount])).toEqual([['REFUND_DUE', 80], ['REFUND_DUE', 20]]);
    expect(await give(id, 100)).toMatchObject({ refunded: 100, refundDue: 0, paymentStatus: 'REFUNDED' });
  });

  test('an unpaid booking owes and is owed nothing, whatever is chosen', async () => {
    for (const [payment, hour] of [['KEEP', 8], ['REFUNDED', 9], ['DUE', 10]] as const) {
      const { id } = await book(100, hour);
      expect(await jo.post<Booking>(`/api/bookings/${id}/cancel`, { reason: 'Weather', payment }, 200)).toMatchObject({ refundDue: 0, refunded: 0, outstanding: 0, paymentStatus: 'UNPAID', adjustments: [] });
    }
    const { id } = await book(100, 11);
    expect(await refusal(`/api/bookings/${id}/cancel`, { reason: 'Weather', payment: 'LATER' })).toMatchObject([422, { fieldErrors: { payment: 'Choose what happens to the payment.' } }]);
  });
});

describe('at the same moment', () => {
  test('the same refund sent twice is recorded once', async () => {
    const id = await paidBooking(100);
    await move(id, 80);
    const answers = await Promise.all(Array.from({ length: 6 }, () => jo.try('POST', `/api/bookings/${id}/refunds`, { amount: 20, method: 'CASH' })));
    expect(answers.map((a) => a.status).sort()).toEqual([201, 409, 409, 409, 409, 409]);
    expect(await get(id)).toMatchObject({ refunded: 20, refundDue: 0 });
  });

  test('moves, payments, refunds and a cancellation never leave money unexplained', async () => {
    const ids = await Promise.all([8, 10, 12, 14, 16].map((hour) => paidBooking(100, hour)));
    const prices = [60, 80, 120, 100] as const;
    const work = ids.flatMap((id, i) => [
      ...prices.map((price) => () => jo.try('POST', `/api/bookings/${id}/reschedule`, slot(price, 8 + 2 * i))),
      () => jo.try('POST', '/api/payments', { bookingId: id, amount: 20, method: 'CASH' }),
      () => jo.try('POST', `/api/bookings/${id}/refunds`, { amount: 10, method: 'CASH' }),
      () => jo.try('POST', `/api/bookings/${id}/refunds`, { amount: 20, method: 'CASH' }),
      () => jo.try('POST', `/api/bookings/${id}/cancel`, { reason: 'Weather', refund: i % 2 === 0 }),
    ]);
    const answers = await Promise.all(work.map((run) => run()));
    expect(answers.map((a) => a.status).filter((status) => ![200, 201, 409, 422].includes(status))).toEqual([]);
    // afterEach checks every booking's money.
  });
});

test('the database keeps payments and adjustments as they were written', async () => {
  const id = await paidBooking(100);
  await move(id, 80);
  for (const change of ['update payments set amount = 80', 'delete from payments', 'update booking_adjustments set amount = 1', 'delete from booking_adjustments']) await expect(t.owner.query(change)).rejects.toThrow(/never changed or deleted/);
  await expect(t.owner.query('update bookings set refund_due = 0')).rejects.toMatchObject({ code: '428C9' });
  await expect(t.owner.query('update bookings set amount_refunded = 101')).rejects.toMatchObject({ constraint: 'bookings_money_back' });
});
