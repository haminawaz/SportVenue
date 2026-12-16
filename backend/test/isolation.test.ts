import { addDays, todayIn } from '../src/lib/localTime.ts';
import { asOwner, COURT, CUSTOMER, startApp, type Harness, type OwnerApi } from './support/harness.ts';

/**
 * Two owners, and everything the second one could try with the first one's ids.
 * The list of attempts is checked against the routes the app really has, so a
 * new route with an id fails here until it is covered.
 */

const today = todayIn('America/Chicago');
const tomorrow = addDays(today, 1);

let t: Harness;
let jo: OwnerApi;
let sam: OwnerApi;
let ids: Record<'court' | 'customer' | 'note' | 'booking' | 'payment' | 'rule' | 'discount' | 'opportunity' | 'notification' | 'chat', string>;

const RULE = { name: 'Peak', courtId: null, weekdays: [1], startTime: '18:00', endTime: '20:00', hourlyRate: 64, active: true };
const DISCOUNT = { name: 'Students', kind: 'PERCENT', value: 10, courtIds: [], validFrom: today, weekdays: [], active: true };
const slot = (courtId: string) => ({ courtId, startAt: `${tomorrow}T10:00:00`, endAt: `${tomorrow}T11:00:00` });

beforeAll(async () => {
  t = await startApp();
  await t.empty();
  jo = await asOwner(t, 'jo@riverside.example');
  sam = await asOwner(t, 'sam@hilltop.example');

  type Saved = { id: string; notes: { id: string }[] };
  const court = await jo.post<Saved>('/api/courts', COURT);
  const customer = await jo.post<Saved>('/api/customers', { ...CUSTOMER, note: 'Private note' });
  const booking = await jo.post<Saved>('/api/bookings', { ...slot(court.id), customerId: customer.id });
  const payment = await jo.post<Saved>('/api/payments', { bookingId: booking.id, amount: 10, method: 'CASH' });
  const rule = await jo.post<Saved>('/api/pricing/rules', RULE);
  const discount = await jo.post<Saved>('/api/pricing/discounts', DISCOUNT);
  const chat = await jo.post<Saved>('/api/help/chats', { title: 'Private chat' });
  const { rows } = await t.owner.query<{ id: string }>(
    `insert into opportunities (facility_id, type, subject, title, description, recommended_action, customer_id) select facility_id, 'REPEAT_CUSTOMER', 'x', 'Private', 'Private', '{"type":"CONTACT"}', id from customers returning id`,
  );
  const notifications = await jo.get<{ items: { id: string }[] }>('/api/notifications');
  ids = { court: court.id, customer: customer.id, note: customer.notes[0]!.id, booking: booking.id, payment: payment.id, rule: rule.id, discount: discount.id, opportunity: rows[0]!.id, notification: notifications.items[0]!.id, chat: chat.id };
});
afterAll(() => t.stop());

/** Everything in the tables that belong to an owner, to prove nothing changed. */
async function everything() {
  const tables = ['facilities', 'facility_hours', 'subscriptions', 'courts', 'customers', 'customer_notes', 'bookings', 'booking_events', 'payments', 'booking_adjustments', 'customer_credits', 'credit_uses', 'plan_requests', 'pricing_rules', 'discounts', 'pricing_history', 'opportunities', 'notifications', 'help_chats', 'help_messages', 'users'];
  const contents = [];
  for (const table of tables) contents.push([table, (await t.owner.query<{ row: string }>(`select x::text as row from ${table} x order by 1`)).rows.map((r) => r.row)]);
  return contents;
}

/** Valid requests, so that only the owner is wrong. */
const attempts = (): Record<string, object | undefined> => ({
  'GET /api/courts/:court': undefined,
  'PATCH /api/courts/:court': { name: 'Stolen' },
  'DELETE /api/courts/:court': undefined,
  [`GET /api/courts/:court/availability?date=${tomorrow}`]: undefined,
  'GET /api/customers/:customer': undefined,
  'PATCH /api/customers/:customer': { name: 'Stolen', phone: '+1 512 555 0199' },
  'DELETE /api/customers/:customer': undefined,
  'POST /api/customers/:customer/notes': { body: 'Stolen' },
  'DELETE /api/customers/:customer/notes/:note': undefined,
  'GET /api/bookings/:booking': undefined,
  'PATCH /api/bookings/:booking': { notes: 'Stolen' },
  'POST /api/bookings/:booking/reschedule': slot(ids.court),
  'POST /api/bookings/:booking/cancel': { reason: 'Stolen' },
  'POST /api/bookings/:booking/refunds': { amount: 1, method: 'CASH' },
  'POST /api/bookings/:booking/credits': { amount: 1, agreed: true },
  'POST /api/bookings/:booking/credit-payments': { amount: 1 },
  'GET /api/customers/:customer/credits': undefined,
  'POST /api/bookings/:booking/status': { status: 'CONFIRMED' },
  'POST /api/bookings/:booking/payment-reminders': undefined,
  'GET /api/payments/:payment': undefined,
  'GET /api/pricing/rules/:rule': undefined,
  'PATCH /api/pricing/rules/:rule': { hourlyRate: 1 },
  'DELETE /api/pricing/rules/:rule': undefined,
  'GET /api/pricing/discounts/:discount': undefined,
  'PATCH /api/pricing/discounts/:discount': { active: false },
  'DELETE /api/pricing/discounts/:discount': undefined,
  'GET /api/opportunities/:opportunity': undefined,
  'POST /api/opportunities/:opportunity/start': {},
  'POST /api/opportunities/:opportunity/resolve': {},
  'POST /api/opportunities/:opportunity/dismiss': { note: 'Stolen' },
  'POST /api/opportunities/:opportunity/reopen': {},
  'GET /api/notifications/:notification': undefined,
  'POST /api/notifications/:notification/read': undefined,
  'POST /api/notifications/:notification/unread': undefined,
  'GET /api/help/chats/:chat': undefined,
  'POST /api/help/chats/:chat/messages': { messages: [{ from: 'owner', kind: 'question', topic: 'payments' }] },
  'DELETE /api/help/chats/:chat': undefined,
});

/** "GET /api/courts/:court?x=1" as the app registers it: "GET /api/courts/:id". */
const asRegistered = (attempt: string) => attempt.replace(/\?.*/, '').replace(/:(?!note\b)\w+/g, ':id').replace(':note', ':noteId');

test('every route with an id is tried', () => {
  const withIds = t.routes.filter((r) => r.includes(':') && !r.includes('/api/auth/'));
  expect(withIds.length).toBeGreaterThan(30);
  expect(Object.keys(attempts()).map(asRegistered).sort()).toEqual(withIds.sort());
});

test("another owner's ids do not exist, whatever is done with them, and nothing changes", async () => {
  const before = await everything();
  for (const [attempt, body] of Object.entries(attempts())) {
    const [method, path] = attempt.split(' ') as [string, string];
    const url = path.replace(/:(\w+)/g, (_, kind: keyof typeof ids) => ids[kind]);
    const response = await sam.try(method, url, body);
    expect([attempt, response.status, response.json<{ code: string }>().code]).toEqual([attempt, 404, 'NOT_FOUND']);
  }
  expect(await everything()).toEqual(before);
});

test("another owner's things cannot be used in one's own", async () => {
  const court = await sam.post<{ id: string }>('/api/courts', COURT);
  const customer = await sam.post<{ id: string }>('/api/customers', CUSTOMER);
  const status = async (url: string, body: object) => (await sam.try('POST', url, body)).status;
  expect(await status('/api/bookings', { ...slot(ids.court), customerId: customer.id })).toBe(404);
  expect(await status('/api/bookings', { ...slot(court.id), customerId: ids.customer })).toBe(404);
  expect(await status('/api/bookings', { ...slot(court.id), customerId: customer.id, discountId: ids.discount })).toBe(422);
  expect(await status('/api/bookings/quote', slot(ids.court))).toBe(404);
  expect(await status('/api/bookings/quote', { ...slot(court.id), bookingId: ids.booking })).toBe(404);
  expect(await status('/api/bookings/quote', { ...slot(court.id), discountId: ids.discount })).toBe(422);
  expect(await status('/api/payments', { bookingId: ids.booking, amount: 1, method: 'CASH' })).toBe(404);
  expect(await status('/api/pricing/rules', { ...RULE, courtId: ids.court })).toBe(404);
  expect(await status('/api/pricing/discounts', { ...DISCOUNT, courtIds: [ids.court] })).toBe(422);
  expect(await status('/api/customers', { name: 'New Person', phone: '+1 512 555 0177', isRegular: true, regularSlot: { courtId: ids.court, weekday: 2, startTime: '18:00', durationMinutes: 60 } })).toBe(422);
});

test("lists, searches and totals never include another owner's data", async () => {
  for (const url of ['/api/bookings', `/api/bookings?customerId=${ids.customer}`, '/api/bookings?q=RP-1001', `/api/payments?bookingId=${ids.booking}`, '/api/payments/outstanding', '/api/pricing/history?limit=100', '/api/notifications']) {
    expect(JSON.stringify(await sam.get(url))).not.toContain(ids.booking);
  }
  expect(await sam.get('/api/bookings')).toMatchObject({ total: 0 });
  expect(await sam.get('/api/pricing/discounts')).toEqual([]);
  expect(await sam.get('/api/opportunities')).toEqual([]);
  expect(await sam.get('/api/help/chats')).toEqual([]);
  expect(await sam.get('/api/notifications/unread-count')).toEqual({ count: 0 });
  expect(await sam.get(`/api/analytics?startDate=${today}&endDate=${tomorrow}`)).toMatchObject({ revenue: { total: 0 }, bookings: { total: 0 } });
  expect(await jo.get(`/api/analytics?startDate=${today}&endDate=${tomorrow}`)).toMatchObject({ revenue: { total: 48 }, bookings: { total: 1 } });
});

test('an owner named in the request is ignored', async () => {
  const { rows } = await t.owner.query<{ facility_id: string }>('select facility_id from courts where id = $1', [ids.court]);
  const facilityId = rows[0]!.facility_id;
  const court = await sam.post<{ id: string }>('/api/courts', { ...COURT, name: 'Sneaky', facilityId, facility_id: facilityId, id: ids.court });
  expect(court.id).not.toBe(ids.court);
  expect((await t.owner.query<{ facility_id: string }>(`select facility_id from courts where name = 'Sneaky'`)).rows[0]!.facility_id).not.toBe(facilityId);
  expect(await sam.patch('/api/facility', { id: facilityId, name: 'Hilltop Padel', nextBookingNumber: 1, courtsLimit: 99 })).toMatchObject({ name: 'Hilltop Padel' });
  expect(await jo.get('/api/facility')).toMatchObject({ name: 'Riverside Padel' });
});

test('the database itself refuses a booking that mixes two facilities', async () => {
  const mixed = `insert into bookings (facility_id, reference, court_id, customer_id, start_at, end_at, status, price)
    select (select facility_id from users where email = 'sam@hilltop.example'), 'X-1', $1, $2, '2030-01-01 10:00', '2030-01-01 11:00', 'CONFIRMED', 1`;
  await expect(t.owner.query(mixed, [ids.court, ids.customer])).rejects.toMatchObject({ code: '23503' });
});

test('without a session, every route except the public ones answers 401', async () => {
  const open = t.routes.filter((r) => /\/api\/auth\/|\/health|\/api\/leads/.test(r));
  const closed = t.routes.filter((r) => !open.includes(r));
  expect(open).toHaveLength(10);
  for (const route of closed) {
    const [method, path] = route.split(' ') as [string, string];
    const response = await t.send({ method, url: path.replace(/:\w+/g, ids.court), payload: method === 'GET' ? undefined : {}, headers: { origin: 'http://localhost:3000' } });
    expect([route, response.status]).toEqual([route, 401]);
  }
});

test('an id that cannot exist is a 404, not an error', async () => {
  for (const url of ['/api/courts/court_1', '/api/bookings/1', "/api/customers/'%20or%201=1--", '/api/payments/null', '/api/help/chats/00000000-0000-0000-0000-000000000000']) {
    expect([url, (await jo.try('GET', url)).status]).toEqual([url, 404]);
  }
});
