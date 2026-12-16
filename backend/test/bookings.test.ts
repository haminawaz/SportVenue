import { addDays, todayIn, weekdayOf } from '../src/lib/localTime.ts';
import { asOwner, COURT, CUSTOMER, startApp, type Harness, type OwnerApi } from './support/harness.ts';

const JO = 'jo@riverside.example';
const tomorrow = () => addDays(todayIn('America/Chicago'), 1);

type Booking = { id: string; reference: string; status: string; price: number; discountAmount: number; discountName?: string; total: number; paid: number; outstanding: number; paymentStatus: string; notes?: string; customerId: string; startAt: string; history: { type: string; description: string; actor: string }[]; payments: { amount: number }[] };
type Entity = { id: string };

let t: Harness;
let jo: OwnerApi;
let court: Entity;
let customer: Entity;

beforeAll(async () => {
  t = await startApp();
});
beforeEach(async () => {
  await t.empty();
  jo = await asOwner(t, JO);
  court = await jo.post<Entity>('/api/courts', COURT);
  customer = await jo.post<Entity>('/api/customers', CUSTOMER);
});
afterAll(() => t.stop());

const slot = (from = '10:00', to = '11:00', date = tomorrow()) => ({ courtId: court.id, startAt: `${date}T${from}:00`, endAt: `${date}T${to}:00` });
const book = (extra: object = {}, times = slot()) => jo.post<Booking>('/api/bookings', { ...times, customerId: customer.id, ...extra });
const refusal = async (method: string, url: string, body?: object) => {
  const response = await jo.try(method, url, body);
  return [response.status, response.json<{ code: string; message: string; fieldErrors?: Record<string, string> }>()] as const;
};

describe('making a booking', () => {
  test('prices it, numbers it, records who made it, and tells the owner', async () => {
    const booking = await book({ notes: ' bring rackets ' });
    expect(booking).toMatchObject({ reference: 'RP-1001', status: 'CONFIRMED', price: 48, total: 48, paid: 0, outstanding: 48, paymentStatus: 'UNPAID', notes: 'bring rackets', startAt: slot().startAt, payments: [] });
    expect(booking.history).toMatchObject([{ type: 'CREATED', description: 'Booked Court 1', actor: 'Maria Lopez' }]);
    expect(await jo.get('/api/notifications')).toMatchObject({ total: 1, items: [{ type: 'BOOKING_CREATED', body: 'James Carter booked Court 1 at 10:00 AM.', link: { kind: 'booking', id: booking.id } }] });
    expect((await t.mailTo(JO)).text).toContain('James Carter booked Court 1 at 10:00 AM.');
    expect((await book({}, slot('11:00', '12:00'))).reference).toBe('RP-1002');
  });

  test('a time that is taken is refused, also partly; the next free minute is not', async () => {
    await book();
    for (const times of [slot(), slot('09:30', '10:30'), slot('10:30', '11:30'), slot('09:00', '12:00')]) {
      expect(await refusal('POST', '/api/bookings', { ...times, customerId: customer.id })).toMatchObject([409, { code: 'SLOT_TAKEN', message: 'Court 1 is already booked 10:00 AM - 11:00 AM. Pick another slot.' }]);
    }
    await book({}, slot('11:00', '12:00'));
    await book({}, slot('09:00', '10:00'));
  });

  test('of ten requests for one slot at the same moment, exactly one succeeds', async () => {
    const answers = await Promise.all(Array.from({ length: 10 }, () => jo.try('POST', '/api/bookings', { ...slot(), customerId: customer.id })));
    expect(answers.map((a) => a.status).sort()).toEqual([201, ...Array<number>(9).fill(409)]);
    expect(await jo.get('/api/bookings')).toMatchObject({ total: 1 });
  });

  test('the database refuses an overlap even without the check in the code', async () => {
    const { id } = await book();
    const copy = `insert into bookings (facility_id, reference, court_id, customer_id, start_at, end_at, status, price) select facility_id, 'X', court_id, customer_id, start_at + interval '30 minutes', end_at + interval '30 minutes', status, price from bookings where id = $1`;
    await expect(t.owner.query(copy, [id])).rejects.toMatchObject({ code: '23P01', constraint: 'bookings_no_overlap' });
  });

  test('says what is wrong with a slot', async () => {
    const attempt = async (times: object) => (await refusal('POST', '/api/bookings', { ...times, customerId: customer.id }))[1];
    expect((await attempt(slot('06:00', '07:00'))).fieldErrors).toEqual({ startAt: 'That time is outside business hours.' });
    expect((await attempt(slot('21:30', '22:30'))).fieldErrors).toEqual({ startAt: 'That time is outside business hours.' });
    expect((await attempt(slot('11:00', '10:00'))).fieldErrors).toEqual({ startAt: 'The end time must be after the start time.' });
    expect((await attempt(slot('10:00', '11:00', addDays(tomorrow(), -3)))).fieldErrors).toEqual({ startAt: 'Choose a time that has not passed.' });
    expect((await attempt(slot('10:00', '11:00', addDays(tomorrow(), 40)))).fieldErrors).toEqual({ startAt: 'Bookings open 30 days ahead.' });
    expect((await attempt({ ...slot(), startAt: '2026-02-31T10:00:00' })).fieldErrors).toMatchObject({ startAt: 'Choose a time slot.' });

    await jo.patch(`/api/courts/${court.id}`, { status: 'MAINTENANCE' });
    expect(await attempt(slot())).toMatchObject({ code: 'COURT_UNAVAILABLE', message: 'Court 1 is not accepting bookings right now.' });
    await jo.patch(`/api/courts/${court.id}`, { status: 'ACTIVE' });
    await jo.patch(`/api/customers/${customer.id}`, { status: 'INACTIVE' });
    expect((await attempt(slot())).fieldErrors).toEqual({ customerId: 'James Carter is inactive. Reactivate them first.' });
  });

  test('a closed day cannot be booked', async () => {
    const { businessHours } = await jo.get<{ businessHours: { weekday: number; closed: boolean }[] }>('/api/facility');
    await jo.put('/api/facility/hours', { businessHours: businessHours.map((h) => ({ ...h, closed: h.weekday === weekdayOf(tomorrow()) })) });
    expect((await refusal('POST', '/api/bookings', { ...slot(), customerId: customer.id }))[1].fieldErrors).toEqual({ startAt: 'That time is outside business hours.' });
    expect(await jo.get(`/api/courts/${court.id}/availability?date=${tomorrow()}`)).toMatchObject({ slots: [] });
  });
});

describe('rates and discounts on a booking', () => {
  const everyDay = [0, 1, 2, 3, 4, 5, 6];
  const discount = (extra: object = {}) => jo.post<Entity>('/api/pricing/discounts', { name: 'Students', kind: 'PERCENT', value: 10, courtIds: [], validFrom: todayIn('America/Chicago'), weekdays: [], active: true, ...extra });

  test('a game across two rates pays each for its part, and a court rate goes before one for all courts', async () => {
    const rule = { weekdays: everyDay, startTime: '18:00', endTime: '22:00', active: true };
    await jo.post('/api/pricing/rules', { ...rule, name: 'All evenings', courtId: null, hourlyRate: 100 });
    await jo.post('/api/pricing/rules', { ...rule, name: 'Evening peak', courtId: court.id, hourlyRate: 64 });
    expect(await jo.post('/api/bookings/quote', slot('17:30', '19:00'), 200)).toEqual({
      price: 88,
      discountAmount: 0,
      total: 88,
      breakdown: [
        { label: 'Standard rate, 30 min', amount: 24 },
        { label: 'Evening peak, 1 h', amount: 64 },
      ],
    });
  });

  test('keeps the price agreed when booked, whatever changes later', async () => {
    const { id: discountId } = await discount();
    const booking = await book({ discountId });
    expect(booking).toMatchObject({ price: 48, discountAmount: 4.8, discountName: 'Students', total: 43.2, outstanding: 43.2 });
    await jo.patch(`/api/courts/${court.id}`, { hourlyRate: 99 });
    await jo.patch(`/api/pricing/discounts/${discountId}`, { active: false });
    expect(await jo.get(`/api/bookings/${booking.id}`)).toMatchObject({ price: 48, total: 43.2 });
    expect(await refusal('DELETE', `/api/pricing/discounts/${discountId}`)).toMatchObject([409, { code: 'IN_USE' }]);
  });

  test('the last use of a discount goes to one of two bookings made at once', async () => {
    const { id: discountId } = await discount({ maxUses: 1 });
    const made = await Promise.all([book({ discountId }, slot('10:00', '11:00')), book({ discountId }, slot('12:00', '13:00'))]);
    expect(made.map((b) => b.discountAmount).sort()).toEqual([0, 4.8]);
    expect(await jo.get(`/api/pricing/discounts/${discountId}`)).toMatchObject({ usageCount: 1 });
  });

  test('moving a booking keeps its own discount, even when that was the last use', async () => {
    const { id: discountId } = await discount({ maxUses: 1 });
    const booking = await book({ discountId });
    expect(await jo.post(`/api/bookings/${booking.id}/reschedule`, slot('14:00', '16:00'), 200)).toMatchObject({ price: 96, discountAmount: 9.6, discountName: 'Students' });
  });
});

describe('changing a booking', () => {
  test('moving it frees the old time, and may overlap itself', async () => {
    const booking = await book();
    const moved = await jo.post<Booking>(`/api/bookings/${booking.id}/reschedule`, slot('10:30', '11:30'), 200);
    expect(moved.history[0]).toMatchObject({ type: 'RESCHEDULED', description: `Moved from Court 1, ${tomorrow()} 10:00 AM to Court 1, ${tomorrow()} 10:30 AM` });
    await book({}, slot('09:30', '10:30'));
    expect(await refusal('POST', `/api/bookings/${booking.id}/reschedule`, slot('09:00', '10:00'))).toMatchObject([409, { code: 'SLOT_TAKEN' }]);
  });

  test('cancelling frees the time, needs a reason, and cannot be repeated', async () => {
    const booking = await book();
    const cancel = `/api/bookings/${booking.id}/cancel`;
    expect((await refusal('POST', cancel, { refund: false }))[1].fieldErrors).toEqual({ reason: 'Choose a reason.' });
    await jo.post('/api/payments', { bookingId: booking.id, amount: 20, method: 'CASH' });
    const cancelled = await jo.post<Booking>(cancel, { reason: 'Weather', refund: true }, 200);
    expect(cancelled).toMatchObject({ status: 'CANCELLED', cancelReason: 'Weather', paymentStatus: 'REFUNDED', outstanding: 0 });
    expect(cancelled.history[0]!.description).toBe('Cancelled: Weather. Payment marked as refunded.');
    expect((await refusal('POST', cancel, { reason: 'Weather' }))[0]).toBe(409);
    expect((await refusal('PATCH', `/api/bookings/${booking.id}`, { notes: 'x' }))[0]).toBe(409);
    await book();
  });

  test('notes can be changed and cleared; the customer only while nothing is paid', async () => {
    const booking = await book({ notes: 'old' });
    const other = await jo.post<Entity>('/api/customers', { name: 'Olivia Brown', phone: '+1 (512) 555-0111' });
    expect(await jo.patch(`/api/bookings/${booking.id}`, { customerId: other.id, notes: null })).toMatchObject({ customerId: other.id, customerName: 'Olivia Brown' });
    expect(await jo.get(`/api/bookings/${booking.id}`)).not.toHaveProperty('notes');
    expect((await jo.get<Booking>(`/api/bookings/${booking.id}`)).history[0]!.description).toBe('Customer changed to Olivia Brown, notes updated');
    await jo.post('/api/payments', { bookingId: booking.id, amount: 1, method: 'CASH' });
    expect((await refusal('PATCH', `/api/bookings/${booking.id}`, { customerId: customer.id }))[0]).toBe(409);
  });

  test('it can be completed or a no-show only once it has started', async () => {
    const booking = await book();
    const status = `/api/bookings/${booking.id}/status`;
    expect(await refusal('POST', status, { status: 'COMPLETED' })).toMatchObject([409, { message: 'This booking has not started yet.' }]);
    await t.owner.query(`update bookings set start_at = start_at - interval '3 days', end_at = end_at - interval '3 days'`);
    expect(await jo.post(status, { status: 'NO_SHOW' }, 200)).toMatchObject({ status: 'NO_SHOW', outstanding: 48 });
    expect(await jo.post(status, { status: 'COMPLETED' }, 200)).toMatchObject({ status: 'COMPLETED' });
    expect((await refusal('POST', status, { status: 'CANCELLED' }))[0]).toBe(422);
  });
});

describe('payments', () => {
  test('part, then the rest, and never more than is owed', async () => {
    const booking = await book();
    const pay = (amount: number) => ({ bookingId: booking.id, amount, method: 'CARD' });
    expect((await refusal('POST', '/api/payments', pay(48.01)))[1].fieldErrors).toEqual({ amount: 'The balance is $48. Enter that amount or less.' });
    expect((await refusal('POST', '/api/payments', pay(0)))[1].fieldErrors).toEqual({ amount: 'Enter an amount above zero.' });
    expect(await jo.post('/api/payments', { ...pay(10.5), note: 'deposit' })).toMatchObject({ amount: 10.5, bookingReference: 'RP-1001', customerName: 'James Carter', recordedBy: 'Maria Lopez', note: 'deposit' });
    expect(await jo.get(`/api/bookings/${booking.id}`)).toMatchObject({ paymentStatus: 'PARTIALLY_PAID', paid: 10.5, outstanding: 37.5 });
    await jo.post('/api/payments', pay(37.5));
    const paid = await jo.get<Booking>(`/api/bookings/${booking.id}`);
    expect(paid).toMatchObject({ paymentStatus: 'PAID', outstanding: 0 });
    expect(paid.history.slice(0, 2).map((h) => h.description)).toEqual(['$37.50 received, paid in full', '$10.50 received, $37.50 still due']);
    expect((await refusal('POST', '/api/payments', pay(1)))[0]).toBe(422);
  });

  test('two full payments at the same moment: only one is recorded, and the totals agree', async () => {
    const booking = await book();
    const answers = await Promise.all(Array.from({ length: 5 }, () => jo.try('POST', '/api/payments', { bookingId: booking.id, amount: 48, method: 'CASH' })));
    expect(answers.map((a) => a.status).sort()).toEqual([201, 422, 422, 422, 422]);
    const { rows } = await t.owner.query('select b.amount_paid, (select sum(amount) from payments p where p.booking_id = b.id) as recorded from bookings b');
    expect(rows).toEqual([{ amount_paid: '48.00', recorded: '48.00' }]);
  });

  test('a cancelled booking takes no payment', async () => {
    const booking = await book();
    await jo.post(`/api/bookings/${booking.id}/cancel`, { reason: 'Illness' }, 200);
    expect((await refusal('POST', '/api/payments', { bookingId: booking.id, amount: 5, method: 'CASH' }))[0]).toBe(409);
  });

  test('the list filters by day at the facility, and totals everything that matches', async () => {
    const first = await book();
    const second = await book({}, slot('12:00', '13:00'));
    await jo.post('/api/payments', { bookingId: first.id, amount: 20, method: 'CASH' });
    await jo.post('/api/payments', { bookingId: second.id, amount: 30, method: 'CARD' });
    // 11:30 PM on the 14th in Chicago is already the 15th in UTC.
    // Payments never change, so the test has to switch off the trigger that says so.
    await t.owner.query(`alter table payments disable trigger payments_permanent`);
    await t.owner.query(`update payments set received_at = timestamp '2026-11-14 23:30' at time zone 'America/Chicago' where amount = 20`);
    await t.owner.query('alter table payments enable trigger payments_permanent');
    expect(await jo.get('/api/payments?from=2026-11-14&to=2026-11-14')).toMatchObject({ total: 1, totalAmount: 20, items: [{ receivedAt: '2026-11-14T23:30:00' }] });
    expect(await jo.get('/api/payments?from=2026-11-15&to=2026-11-15')).toMatchObject({ total: 0, totalAmount: 0 });
    expect(await jo.get(`/api/payments?from=2026-11-01&to=${todayIn('America/Chicago')}&limit=1`)).toMatchObject({ total: 2, totalAmount: 50, nextCursor: '1' });
    expect(await jo.get('/api/payments')).not.toHaveProperty('totalAmount');
  });

  test('only games up to today count as owed', async () => {
    await book();
    expect(await jo.get('/api/payments/outstanding')).toMatchObject({ total: 0, totalAmount: 0 });
    await t.owner.query(`update bookings set start_at = start_at - interval '10 days', end_at = end_at - interval '10 days'`);
    expect(await jo.get('/api/payments/outstanding?sort=oldest')).toMatchObject({ total: 1, totalAmount: 48, items: [{ reference: 'RP-1001', outstanding: 48, paymentStatus: 'UNPAID', daysOverdue: 9 }] });
    expect(await jo.get(`/api/customers/${customer.id}`)).toMatchObject({ outstanding: 48, totalBookings: 1 });
  });
});

describe('payment reminders', () => {
  test('are emailed to the customer in the name of the facility', async () => {
    const booking = await book();
    await jo.post(`/api/bookings/${booking.id}/payment-reminders`, undefined, 204);
    const mail = await t.mailTo(CUSTOMER.email);
    expect(mail.subject).toBe('Payment reminder from Riverside Padel');
    expect(mail.text).toContain(`$48 is still to be paid for your booking RP-1001 at Riverside Padel: Court 1, ${tomorrow()} 10:00 AM - 11:00 AM.`);
    expect(mail.replyTo).toBe(JO);
    expect((await jo.get<Booking>(`/api/bookings/${booking.id}`)).history[0]!.description).toBe('Payment reminder sent for $48');
  });

  test('are never claimed when nothing can be sent', async () => {
    const booking = await book();
    const remind = `/api/bookings/${booking.id}/payment-reminders`;
    await jo.patch(`/api/customers/${customer.id}`, { name: CUSTOMER.name, phone: CUSTOMER.phone });
    expect(await refusal('POST', remind)).toMatchObject([409, { code: 'NO_EMAIL', message: 'James Carter has no email address. Add one to their profile, or call them.' }]);
    await jo.post('/api/payments', { bookingId: booking.id, amount: 48, method: 'CASH' });
    expect(await refusal('POST', remind)).toMatchObject([409, { code: 'ALREADY_PAID' }]);
    expect((await jo.get<Booking>(`/api/bookings/${booking.id}`)).history.some((h) => h.type === 'REMINDER')).toBe(false);
  });

  test('a customer gets at most three a day for one booking', async () => {
    const booking = await book();
    const answers = [];
    for (let i = 0; i < 4; i++) answers.push((await jo.try('POST', `/api/bookings/${booking.id}/payment-reminders`)).status);
    expect(answers).toEqual([204, 204, 204, 429]);
  });
});

test('the list filters, searches and pages', async () => {
  const olivia = await jo.post<Entity>('/api/customers', { name: 'Olivia 100%_Brown', phone: '+1 (512) 555-0111' });
  for (let h = 8; h < 12; h++) await book({}, slot(`${String(h).padStart(2, '0')}:00`, `${String(h + 1).padStart(2, '0')}:00`));
  const hers = await book({ customerId: olivia.id }, slot('15:00', '16:00'));
  const references = async (query: string) => (await jo.get<{ items: Booking[] }>(`/api/bookings?${query}`)).items.map((b) => b.reference);
  expect(await references('order=desc&limit=2')).toEqual(['RP-1005', 'RP-1004']);
  expect(await jo.get('/api/bookings?limit=2&cursor=4')).toMatchObject({ total: 5, nextCursor: null, items: [{ reference: 'RP-1005' }] });
  expect(await references('q=olivia')).toEqual([hers.reference]);
  expect(await references('q=rp-1003')).toEqual(['RP-1003']);
  // Characters that mean "anything" in SQL are only characters here.
  expect(await references('q=100%25_')).toEqual([hers.reference]);
  expect(await references('q=%25')).toEqual([hers.reference]);
  expect(await references(`from=${addDays(tomorrow(), 1)}`)).toEqual([]);
  expect(await references('status=CANCELLED')).toEqual([]);
  expect(await references('customerId=not-an-id')).toEqual([]);
  expect((await refusal('GET', '/api/bookings?from=yesterday'))[0]).toBe(422);
});
