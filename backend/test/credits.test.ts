import { addDays, todayIn } from '../src/lib/localTime.ts';
import { asOwner, CUSTOMER, startApp, unexplainedMoney, type Harness, type OwnerApi } from './support/harness.ts';

/** A refund that is due can become credit, if the customer agrees, and pay for later bookings. */

const JO = 'jo@riverside.example';
const day = addDays(todayIn('America/Chicago'), 1);

type Payment = { id: string; amount: number; method: string; bookingCredited: number; creditFrom?: { bookingReference: string; amount: number }[] };
type Booking = { id: string; reference: string; total: number; paid: number; refunded: number; credited: number; refundDue: number; outstanding: number; paymentStatus: string; customerCredit: number; payments: Payment[]; adjustments: { kind: string; amount: number; description: string; note?: string }[]; history: { type: string; description: string }[] };
type Credits = { balance: number; credits: { id: string; amount: number; used: number; remaining: number; bookingReference: string; recordedBy: string; uses: { bookingReference: string; amount: number }[] }[] };
type Entity = { id: string };

let t: Harness;
let jo: OwnerApi;
let james: string;
let sara: string;
let courts: Record<80 | 100, string>;

beforeAll(async () => {
  t = await startApp();
});
beforeEach(async () => {
  await t.empty();
  jo = await asOwner(t, JO);
  james = (await jo.post<Entity>('/api/customers', CUSTOMER)).id;
  sara = (await jo.post<Entity>('/api/customers', { name: 'Sara Kim', phone: '+1 512 555 0111' })).id;
  const court = async (hourlyRate: number) => (await jo.post<Entity>('/api/courts', { name: `Court at ${hourlyRate}`, sport: 'Padel', indoor: true, hourlyRate, slotMinutes: 60 })).id;
  courts = { 80: await court(80), 100: await court(100) };
});
afterEach(async () => expect(await unexplainedMoney(t)).toEqual([]));
afterAll(() => t.stop());

const clock = (hour: number) => `${String(hour).padStart(2, '0')}:00:00`;
const slot = (price: keyof typeof courts, hour: number) => ({ courtId: courts[price], startAt: `${day}T${clock(hour)}`, endAt: `${day}T${clock(hour + 1)}` });
const book = (price: keyof typeof courts, hour: number, customerId = james) => jo.post<Booking>('/api/bookings', { ...slot(price, hour), customerId });
/** $100 paid, then moved to an $80 slot: $20 is due back. */
async function withRefundDue(hour = 10, customerId = james) {
  const { id } = await book(100, hour, customerId);
  await jo.post('/api/payments', { bookingId: id, amount: 100, method: 'CARD' });
  return jo.post<Booking>(`/api/bookings/${id}/reschedule`, slot(80, hour), 200);
}
const convert = (id: string, amount: number, extra = {}) => jo.post<Booking>(`/api/bookings/${id}/credits`, { amount, agreed: true, ...extra });
const payWithCredit = (id: string, amount: number) => jo.post<Booking>(`/api/bookings/${id}/credit-payments`, { amount });
const creditsOf = (customerId: string) => jo.get<Credits>(`/api/customers/${customerId}/credits`);
const refusal = async (url: string, body: object) => {
  const response = await jo.try('POST', url, body);
  return [response.status, response.json<{ code: string; message: string; fieldErrors?: object }>()] as const;
};

describe('turning a refund into credit', () => {
  test('$20 due back becomes $20 of credit, traceable to its booking, and is no longer due', async () => {
    const booking = await withRefundDue();
    expect(booking).toMatchObject({ refundDue: 20, credited: 0, customerCredit: 0 });
    const after = await convert(booking.id, 20, { note: 'Asked by phone' });

    expect(after).toMatchObject({ total: 80, paid: 100, refunded: 0, credited: 20, refundDue: 0, outstanding: 0, paymentStatus: 'PAID', customerCredit: 20 });
    expect(after.payments).toMatchObject([{ amount: 100, method: 'CARD', bookingCredited: 20 }]);
    expect(after.adjustments).toMatchObject([{ kind: 'CREDITED', amount: 20, description: 'Kept as credit, as the customer agreed', note: 'Asked by phone' }, { kind: 'REFUND_DUE', amount: 20 }]);
    expect(after.history[0]!.description).toBe('$20 kept as customer credit');
    expect(await creditsOf(james)).toMatchObject({ balance: 20, credits: [{ amount: 20, used: 0, remaining: 20, bookingReference: booking.reference, recordedBy: 'Maria Lopez', uses: [] }] });
    expect(await jo.get(`/api/customers/${james}`)).toMatchObject({ credit: 20, totalSpent: 80 });
    expect(await creditsOf(sara)).toEqual({ balance: 0, credits: [] });
  });

  test('only with the agreement of the customer, and only what is due', async () => {
    const { id } = await withRefundDue();
    const url = `/api/bookings/${id}/credits`;
    for (const agreed of [undefined, false, 'yes']) expect(await refusal(url, { amount: 20, agreed })).toMatchObject([422, { fieldErrors: { agreed: 'Confirm that the customer agrees.' } }]);
    expect(await refusal(url, { amount: 20.01, agreed: true })).toMatchObject([422, { fieldErrors: { amount: '$20 is due back. Enter that amount or less.' } }]);
    const { id: paid } = await book(100, 14);
    await jo.post('/api/payments', { bookingId: paid, amount: 100, method: 'CASH' });
    expect(await refusal(`/api/bookings/${paid}/credits`, { amount: 1, agreed: true })).toMatchObject([409, { code: 'NOTHING_DUE' }]);
  });

  test('part can be given back and part become credit, but never the same dollar twice', async () => {
    const { id } = await withRefundDue();
    await convert(id, 12.5);
    expect(await refusal(`/api/bookings/${id}/refunds`, { amount: 10, method: 'CASH' })).toMatchObject([422, { fieldErrors: { amount: '$7.50 is due back. Enter that amount or less.' } }]);
    expect(await jo.post<Booking>(`/api/bookings/${id}/refunds`, { amount: 7.5, method: 'CASH' })).toMatchObject({ refunded: 7.5, credited: 12.5, refundDue: 0 });
    expect(await refusal(`/api/bookings/${id}/credits`, { amount: 1, agreed: true })).toMatchObject([409, {}]);
    expect(await refusal(`/api/bookings/${id}/refunds`, { amount: 1, method: 'CASH' })).toMatchObject([409, {}]);
    expect((await creditsOf(james)).balance).toBe(12.5);
  });

  test('all of a cancelled booking can become credit', async () => {
    const { id } = await withRefundDue();
    await jo.post(`/api/bookings/${id}/cancel`, { reason: 'Weather', payment: 'DUE' }, 200);
    expect(await convert(id, 100)).toMatchObject({ credited: 100, refundDue: 0, paymentStatus: 'CREDITED', customerCredit: 100 });
    expect(await jo.get(`/api/customers/${james}`)).toMatchObject({ totalSpent: 0, credit: 100 });
  });
});

describe('paying with credit', () => {
  test('a later booking uses the oldest credit first, and every payment says where its money came from', async () => {
    const first = await withRefundDue(8);
    await convert(first.id, 20);
    const second = await withRefundDue(9);
    await convert(second.id, 20);
    const next = await book(100, 12);
    const paid = await payWithCredit(next.id, 30);

    expect(paid).toMatchObject({ paid: 30, outstanding: 70, paymentStatus: 'PARTIALLY_PAID', customerCredit: 10 });
    expect(paid.history[0]).toMatchObject({ type: 'PAYMENT', description: '$30 paid with customer credit, $70 still due' });
    const [payment] = paid.payments;
    expect(payment).toMatchObject({ amount: 30, method: 'CREDIT' });
    expect((await jo.get<Payment>(`/api/payments/${payment!.id}`)).creditFrom).toMatchObject([{ bookingReference: first.reference, amount: 20 }, { bookingReference: second.reference, amount: 10 }]);
    const { balance, credits } = await creditsOf(james);
    expect(balance).toBe(10);
    expect(credits).toMatchObject([
      { bookingReference: second.reference, used: 10, remaining: 10, uses: [{ bookingReference: next.reference, amount: 10 }] },
      { bookingReference: first.reference, used: 20, remaining: 0, uses: [{ bookingReference: next.reference, amount: 20 }] },
    ]);
    await jo.post('/api/payments', { bookingId: next.id, amount: 70, method: 'CASH' });
    expect(await jo.get(`/api/bookings/${next.id}`)).toMatchObject({ outstanding: 0, paymentStatus: 'PAID' });
  });

  test('is not new money: totals count each dollar once', async () => {
    const { id } = await withRefundDue(8);
    await convert(id, 20);
    const next = await book(80, 12);
    await payWithCredit(next.id, 20);
    const today = todayIn('America/Chicago');
    expect(await jo.get(`/api/payments?from=${today}&to=${today}`)).toMatchObject({ total: 2, totalAmount: 100 });
    expect(await jo.get(`/api/customers/${james}`)).toMatchObject({ totalSpent: 100, credit: 0 });
  });

  test('never more than the credit or the balance, and never for somebody else', async () => {
    const { id } = await withRefundDue(8);
    await convert(id, 20);
    const next = await book(80, 12);
    expect(await refusal(`/api/bookings/${next.id}/credit-payments`, { amount: 20.01 })).toMatchObject([422, { fieldErrors: { amount: 'The customer has $20 of credit. Enter that amount or less.' } }]);
    await jo.post('/api/payments', { bookingId: next.id, amount: 70, method: 'CASH' });
    expect(await refusal(`/api/bookings/${next.id}/credit-payments`, { amount: 11 })).toMatchObject([422, { fieldErrors: { amount: 'The balance is $10. Enter that amount or less.' } }]);
    const hers = await book(80, 14, sara);
    expect(await refusal(`/api/bookings/${hers.id}/credit-payments`, { amount: 1 })).toMatchObject([409, { code: 'NO_CREDIT' }]);
    // A payment cannot simply claim to be credit.
    expect(await refusal('/api/payments', { bookingId: next.id, amount: 5, method: 'CREDIT' })).toMatchObject([422, { fieldErrors: { method: 'Choose how the customer paid.' } }]);
    expect(await refusal(`/api/bookings/${id}/refunds`, { amount: 5, method: 'CREDIT' })).toMatchObject([422, {}]);
  });

  test('a booking paid with credit can itself be cancelled, and the credit comes back as new credit', async () => {
    const { id } = await withRefundDue(8);
    await convert(id, 20);
    const next = await book(80, 12);
    await payWithCredit(next.id, 20);
    await jo.post(`/api/bookings/${next.id}/cancel`, { reason: 'Weather', payment: 'DUE' }, 200);
    expect(await convert(next.id, 20)).toMatchObject({ credited: 20, customerCredit: 20 });
    expect((await creditsOf(james)).credits.map((c) => [c.bookingReference, c.remaining])).toEqual([[next.reference, 20], ['RP-1001', 0]]);
  });
});

describe('at the same moment', () => {
  test('a refund and a conversion of the same $20: one of them wins', async () => {
    for (const hour of [8, 10, 12, 14]) {
      const { id } = await withRefundDue(hour);
      const answers = await Promise.all(
        Array.from({ length: 6 }, (_, i) => (i % 2 ? jo.try('POST', `/api/bookings/${id}/credits`, { amount: 20, agreed: true }) : jo.try('POST', `/api/bookings/${id}/refunds`, { amount: 20, method: 'CASH' }))),
      );
      expect(answers.map((a) => a.status).sort()).toEqual([201, 409, 409, 409, 409, 409]);
      const after = await jo.get<Booking>(`/api/bookings/${id}`);
      expect(after.refunded + after.credited).toBe(20);
    }
  });

  test('two bookings cannot both be paid with the same credit', async () => {
    const { id } = await withRefundDue(8);
    await convert(id, 20);
    const next = await Promise.all([9, 10, 11, 12, 13].map((hour) => book(80, hour)));
    const answers = await Promise.all(next.map((b) => jo.try('POST', `/api/bookings/${b.id}/credit-payments`, { amount: 20 })));
    expect(answers.map((a) => a.status).sort()).toEqual([201, 409, 409, 409, 409]);
    expect((await creditsOf(james)).balance).toBe(0);
  });

  test('everything at once never loses or invents a dollar', async () => {
    const due = await Promise.all([8, 9, 10, 11].map((hour) => withRefundDue(hour)));
    const next = await Promise.all([14, 15, 16].map((hour) => book(100, hour)));
    const work = [
      ...due.flatMap(({ id }, i) => [
        () => jo.try('POST', `/api/bookings/${id}/credits`, { amount: 15, agreed: true }),
        () => jo.try('POST', `/api/bookings/${id}/credits`, { amount: 10, agreed: true }),
        () => jo.try('POST', `/api/bookings/${id}/refunds`, { amount: 10, method: 'CASH' }),
        () => jo.try('POST', `/api/bookings/${id}/reschedule`, slot(100, 8 + i)),
        () => jo.try('POST', `/api/bookings/${id}/cancel`, { reason: 'Weather', payment: ['KEEP', 'REFUNDED', 'DUE', 'DUE'][i] }),
      ]),
      ...next.flatMap(({ id }) => [5, 10, 20].map((amount) => () => jo.try('POST', `/api/bookings/${id}/credit-payments`, { amount }))),
    ];
    const answers = await Promise.all(work.map((run) => run()));
    expect(answers.map((a) => a.status).filter((status) => ![200, 201, 409, 422].includes(status))).toEqual([]);
    // afterEach checks every booking, payment and credit.
  });
});

test('the database itself refuses double use, other customers, other facilities and changes to credit', async () => {
  const { id } = await withRefundDue(8);
  await convert(id, 20);
  const hers = await book(80, 14, sara);
  await jo.post('/api/payments', { bookingId: hers.id, amount: 80, method: 'CASH' });
  const next = await book(80, 12);
  await payWithCredit(next.id, 15);

  const use = (amount: number, customer: string) => t.owner.query(`insert into credit_uses (facility_id, customer_id, credit_id, payment_id, amount) select c.facility_id, $2, c.id, (select id from payments where customer_id = $2 and method <> 'CREDIT' limit 1), $1 from customer_credits c`, [amount, customer]);
  await expect(use(5.01, james)).rejects.toMatchObject({ constraint: 'customer_credits_amounts' });
  await expect(use(1, sara)).rejects.toMatchObject({ constraint: 'credit_uses_credit_fk' });
  await expect(t.owner.query(`insert into customer_credits (facility_id, customer_id, booking_id, adjustment_id, amount, recorded_by) select facility_id, customer_id, booking_id, adjustment_id, amount, 'x' from customer_credits`)).rejects.toMatchObject({ constraint: 'customer_credits_adjustment_id_unique' });
  await expect(t.owner.query(`insert into customer_credits (facility_id, customer_id, booking_id, adjustment_id, amount, recorded_by) select facility_id, $1, booking_id, (select id from booking_adjustments where kind = 'REFUND_DUE' limit 1), amount, 'x' from customer_credits`, [sara])).rejects.toMatchObject({ constraint: 'customer_credits_booking_fk' });
  for (const change of ['update customer_credits set used = 0', 'update customer_credits set amount = 500', 'delete from customer_credits']) await expect(t.owner.query(change)).rejects.toThrow(/changes only when it is used/);
  for (const change of ['update credit_uses set amount = 1', 'delete from credit_uses']) await expect(t.owner.query(change)).rejects.toThrow(/never changed or deleted/);
  await expect(t.owner.query(`update bookings set amount_refunded = amount_paid where amount_credited > 0`)).rejects.toMatchObject({ constraint: 'bookings_money_back' });
});
