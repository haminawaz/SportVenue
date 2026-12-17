import { addDays, todayIn } from '../src/lib/localTime.ts';
import { asOwner, COURT, CUSTOMER, startApp, type Harness, type OwnerApi } from './support/harness.ts';

const JO = 'jo@riverside.example';
const today = () => todayIn('America/Chicago');

type Entity = { id: string };

let t: Harness;
let jo: OwnerApi;

beforeAll(async () => {
  t = await startApp();
});
beforeEach(async () => {
  await t.empty();
  jo = await asOwner(t, JO);
});
afterAll(() => t.stop());

const errorsOf = async (method: string, url: string, body?: object) => {
  const response = await jo.try(method, url, body);
  return { status: response.status, ...response.json<{ code: string; message: string; fieldErrors?: Record<string, string> }>() };
};

describe('facility', () => {
  test('starts from what the owner signed up with', async () => {
    const facility = await jo.get('/api/facility');
    expect(facility).toMatchObject({ name: 'Riverside Padel', city: 'Austin', address: '', sports: [], timezone: 'America/Chicago', currency: 'USD', settings: { defaultSlotMinutes: 60, bufferMinutes: 0, cancellationWindowHours: 12, bookingLeadDays: 30 } });
    expect(facility.businessHours).toHaveLength(7);
    expect(facility).not.toHaveProperty('website');
    expect(facility).not.toHaveProperty('signupNote');
  });

  test('only the fields sent change, and optional ones can be cleared', async () => {
    await jo.patch('/api/facility', { description: 'Three courts', website: 'riverside.example', sports: ['Padel'], address: '1 Main St', postalCode: '78702' });
    const saved = await jo.patch('/api/facility', { website: null, settings: { bookingLeadDays: 60 } });
    expect(saved).toMatchObject({ description: 'Three courts', sports: ['Padel'], postalCode: '78702', settings: { bookingLeadDays: 60, cancellationWindowHours: 12 } });
    expect(saved).not.toHaveProperty('website');
  });

  test('explains what is wrong', async () => {
    expect((await errorsOf('PATCH', '/api/facility', { name: ' ', email: 'x', phone: '1', sports: [], currency: 'ZZZ', timezone: 'Moon', website: 'javascript:alert(1)' })).fieldErrors).toEqual({
      name: 'Enter the facility name.',
      email: 'Enter a valid email address.',
      phone: 'Enter a valid phone number.',
      sports: 'Choose at least one sport.',
      currency: 'Choose a currency.',
      timezone: 'Choose a valid timezone.',
      website: 'Enter a valid web address.',
    });
    expect((await errorsOf('PATCH', '/api/facility', { postalCode: 'ABC' })).fieldErrors).toEqual({ postalCode: 'Enter a valid ZIP code, for example 78702.' });
    // Another country has its own format.
    expect(await jo.patch('/api/facility', { country: 'GB', postalCode: 'SW1A 1AA' })).toMatchObject({ postalCode: 'SW1A 1AA' });
  });

  test('a new time zone or currency shows in the session at once', async () => {
    await jo.patch('/api/facility', { timezone: 'Europe/Madrid', currency: 'EUR' });
    expect(await jo.get('/api/me')).toMatchObject({ facility: { timezone: 'Europe/Madrid', currency: 'EUR' } });
  });

  test('hours need all seven days, in order, and a closed day keeps its times', async () => {
    const { businessHours } = await jo.get<{ businessHours: { weekday: number; closed: boolean; open: string; close: string }[] }>('/api/facility');
    const save = (hours: object[]) => errorsOf('PUT', '/api/facility/hours', { businessHours: hours });
    expect((await save(businessHours.slice(1))).fieldErrors).toEqual({ businessHours: 'Provide hours for all 7 days.' });
    expect((await save(businessHours.map((h) => (h.weekday === 2 ? { ...h, close: h.open } : h)))).fieldErrors).toEqual({ day2: 'Closing time must be after opening time.' });
    const closed = businessHours.map((h) => (h.weekday === 0 ? { ...h, closed: true, open: '09:30' } : h)).reverse();
    expect(await jo.put('/api/facility/hours', { businessHours: closed })).toMatchObject({ businessHours: [{ weekday: 0, closed: true, open: '09:30', close: '22:00' }, { weekday: 1 }, {}, {}, {}, {}, { weekday: 6 }] });
  });
});

describe('courts', () => {
  test('are created, changed and cleared, and the price change is recorded', async () => {
    const court = await jo.post<Entity>('/api/courts', { ...COURT, surface: 'Turf', notes: 'Net is new' });
    expect(court).toMatchObject({ name: 'Court 1', status: 'ACTIVE', surface: 'Turf', todayUtilization: 0, todayTotalSlots: 14, upcomingBookings: 0, revenue30d: 0 });
    const saved = await jo.patch(`/api/courts/${court.id}`, { hourlyRate: 52.5, surface: null });
    expect(saved).toMatchObject({ hourlyRate: 52.5, notes: 'Net is new' });
    expect(saved).not.toHaveProperty('surface');
    expect(await jo.get('/api/pricing/history')).toMatchObject({ items: [{ subject: 'COURT_RATE', change: 'Base rate changed from $48 to $52.50 per hour', actor: 'Maria Lopez' }, { change: 'Created with a base rate of $48 per hour' }] });
  });

  test('closing one tells the owner, and it shows no share of the day', async () => {
    const court = await jo.post<Entity>('/api/courts', COURT);
    expect(await jo.patch(`/api/courts/${court.id}`, { status: 'MAINTENANCE' })).toMatchObject({ status: 'MAINTENANCE', todayTotalSlots: 0 });
    expect(await jo.get('/api/notifications?type=SYSTEM')).toMatchObject({ items: [{ title: 'Court 1 is in maintenance', link: { kind: 'court', id: court.id } }] });
    expect(await jo.get('/api/courts?status=ACTIVE')).toEqual([]);
    const day = await jo.get<{ slots: { status: string }[] }>(`/api/courts/${court.id}/availability?date=${addDays(today(), 1)}`);
    expect(new Set(day.slots.map((s) => s.status))).toEqual(new Set(['CLOSED']));
  });

  /** A plan with four courts. */
  const onPlan = async () => {
    await t.decide('update plans set approved = true');
    await t.assign(JO, 'Starter', 'ACTIVE', 'Anna Admin');
  };

  test('names are unique in any case, and the plan limits how many there are', async () => {
    await onPlan();
    await jo.post('/api/courts', COURT);
    expect((await errorsOf('POST', '/api/courts', { ...COURT, name: 'COURT 1' })).fieldErrors).toEqual({ name: 'Another court already uses this name.' });
    for (const name of ['Court 2', 'Court 3', 'Court 4']) await jo.post('/api/courts', { ...COURT, name });
    expect(await errorsOf('POST', '/api/courts', { ...COURT, name: 'One more' })).toMatchObject({ code: 'PLAN_LIMIT', message: 'Your plan includes 4 courts. Upgrade to add more.' });
  });

  test('two courts added at the same moment cannot both take the last place in the plan', async () => {
    await onPlan();
    for (const name of ['Court 1', 'Court 2', 'Court 3']) await jo.post('/api/courts', { ...COURT, name });
    // Holding the facility makes both requests wait, so they really do meet.
    const blocker = await t.db.$client.connect();
    const waiting = async () => (await t.db.$client.query<{ n: number }>('select count(*)::int as n from pg_locks where not granted')).rows[0]!.n;
    try {
      await blocker.query('begin');
      await blocker.query('select 1 from facilities for update');
      const both = Promise.all(['Left', 'Right'].map((name) => jo.try('POST', '/api/courts', { ...COURT, name })));
      await vi.waitFor(async () => expect(await waiting()).toBeGreaterThanOrEqual(2), { timeout: 5_000 });
      await blocker.query('commit');
      expect((await both).map((answer) => answer.status).sort()).toEqual([201, 409]);
    } finally {
      blocker.release();
    }
  });

  test('explains what is wrong', async () => {
    expect((await errorsOf('POST', '/api/courts', { name: '', sport: '', indoor: true, hourlyRate: 0, slotMinutes: 45 })).fieldErrors).toEqual({
      name: 'Enter a court name.',
      sport: 'Choose a sport.',
      hourlyRate: 'Enter an hourly rate above zero.',
      slotMinutes: 'Choose a slot length.',
    });
  });

  test('deleting one also removes its rates and usual slots, but never widens a discount', async () => {
    const court = await jo.post<Entity>('/api/courts', COURT);
    await jo.post('/api/pricing/rules', { name: 'Peak', courtId: court.id, weekdays: [1], startTime: '18:00', endTime: '20:00', hourlyRate: 64, active: true });
    const discount = await jo.post<Entity>('/api/pricing/discounts', { name: 'Only here', kind: 'PERCENT', value: 10, courtIds: [court.id], validFrom: today(), weekdays: [], active: true });
    const regular = await jo.post<Entity>('/api/customers', { ...CUSTOMER, isRegular: true, regularSlot: { courtId: court.id, weekday: 2, startTime: '18:00', durationMinutes: 60 } });
    await jo.delete(`/api/courts/${court.id}`);
    expect(await jo.get('/api/pricing/rules')).toEqual([]);
    expect(await jo.get(`/api/customers/${regular.id}`)).not.toHaveProperty('regularSlot');
    // An empty list would mean every court.
    expect(await jo.get(`/api/pricing/discounts/${discount.id}`)).toMatchObject({ courtIds: [court.id] });
    expect(await jo.patch(`/api/pricing/discounts/${discount.id}`, { active: false })).toMatchObject({ active: false, courtIds: [court.id] });
  });

  test('one with bookings stays', async () => {
    const court = await jo.post<Entity>('/api/courts', COURT);
    const customer = await jo.post<Entity>('/api/customers', CUSTOMER);
    const date = addDays(today(), 1);
    await jo.post('/api/bookings', { courtId: court.id, customerId: customer.id, startAt: `${date}T10:00`, endAt: `${date}T11:30` });
    expect(await errorsOf('DELETE', `/api/courts/${court.id}`)).toMatchObject({ status: 409, code: 'HAS_BOOKINGS', message: "Court 1 has 1 bookings on record, so it can't be deleted. Deactivate it instead to keep its history." });
    expect(await errorsOf('DELETE', `/api/customers/${customer.id}`)).toMatchObject({ status: 409, code: 'HAS_BOOKINGS' });
    const { slots } = await jo.get<{ slots: object[] }>(`/api/courts/${court.id}/availability?date=${date}`);
    expect(slots.slice(1, 5)).toMatchObject([{ status: 'FREE', rate: 48 }, { status: 'BOOKED', customerName: 'James Carter' }, { status: 'BOOKED' }, { status: 'FREE' }]);
  });

  test('the day of every court at once is the day of each court, and only of this facility', async () => {
    const first = await jo.post<Entity>('/api/courts', COURT);
    const second = await jo.post<Entity>('/api/courts', { ...COURT, name: 'Court 2', slotMinutes: 90 });
    const closed = await jo.post<Entity>('/api/courts', { ...COURT, name: 'Court 3' });
    await jo.patch(`/api/courts/${closed.id}`, { status: 'MAINTENANCE' });
    const rule = { weekdays: [0, 1, 2, 3, 4, 5, 6], startTime: '18:00', endTime: '22:00', active: true };
    await jo.post('/api/pricing/rules', { ...rule, name: 'All evenings', courtId: null, hourlyRate: 100 });
    await jo.post('/api/pricing/rules', { ...rule, name: 'Evening peak', courtId: second.id, hourlyRate: 64 });
    const customer = await jo.post<Entity>('/api/customers', CUSTOMER);
    const date = addDays(today(), 1);
    await jo.post('/api/bookings', { courtId: first.id, customerId: customer.id, startAt: `${date}T10:00`, endAt: `${date}T11:30` });
    await jo.post('/api/bookings', { courtId: second.id, customerId: customer.id, startAt: `${date}T19:00`, endAt: `${date}T20:30` });

    const each = await Promise.all([first, second, closed].map((c) => jo.get(`/api/courts/${c.id}/availability?date=${date}`)));
    expect(await jo.get(`/api/courts/availability?date=${date}`)).toEqual(each);
    const sam = await asOwner(t, 'sam@hilltop.example');
    expect(await sam.get(`/api/courts/availability?date=${date}`)).toEqual([]);
    expect((await errorsOf('GET', '/api/courts/availability?date=tomorrow')).fieldErrors).toEqual({ date: 'Choose a date.' });
  });
});

describe('customers', () => {
  test('are created with a first note, and every field can be changed or cleared', async () => {
    const court = await jo.post<Entity>('/api/courts', COURT);
    const slot = { courtId: court.id, weekday: 2, startTime: '20:00', durationMinutes: 90 };
    const customer = await jo.post<Entity & { notes: Entity[] }>('/api/customers', { ...CUSTOMER, isRegular: true, regularSlot: slot, note: 'Pays by card' });
    expect(customer).toMatchObject({ isRegular: true, regularSlot: { ...slot, courtName: 'Court 1' }, status: 'ACTIVE', totalBookings: 0, totalSpent: 0, outstanding: 0, notes: [{ body: 'Pays by card', author: 'Maria Lopez' }] });
    const url = `/api/customers/${customer.id}`;
    const saved = await jo.patch(url, { name: 'James B. Carter', phone: CUSTOMER.phone, email: null, isRegular: false, regularSlot: null });
    expect(saved).toMatchObject({ name: 'James B. Carter', isRegular: false });
    expect(saved).not.toHaveProperty('email');
    expect(saved).not.toHaveProperty('regularSlot');
    expect(await jo.patch(url, { status: 'INACTIVE' })).toMatchObject({ status: 'INACTIVE', name: 'James B. Carter' });

    expect(await jo.post(`${url}/notes`, { body: 'Second' })).toMatchObject({ notes: [{ body: 'Second' }, { body: 'Pays by card' }] });
    expect(await jo.delete(`${url}/notes/${customer.notes[0]!.id}`, 200)).toMatchObject({ notes: [{ body: 'Second' }] });
    await jo.delete(url);
    expect((await jo.try('GET', url)).status).toBe(404);
  });

  test('a phone number belongs to one customer, however it is written', async () => {
    await jo.post('/api/customers', CUSTOMER);
    expect((await errorsOf('POST', '/api/customers', { name: 'Someone Else', phone: '1.512.555.0110' })).fieldErrors).toEqual({ phone: 'Another customer already uses this phone number.' });
    expect((await errorsOf('POST', '/api/customers', { name: 'J', phone: '12', email: 'x', isRegular: true, regularSlot: { courtId: '', weekday: 1, startTime: '', durationMinutes: 60 } })).fieldErrors).toMatchObject({
      name: 'Enter the customer name.',
      phone: 'Enter a valid phone number, for example +1 (512) 555-0142.',
      email: 'Enter a valid email address.',
    });
    expect((await errorsOf('POST', '/api/customers', { name: 'Jo Do', phone: '5125550123', isRegular: true, regularSlot: { courtId: '', weekday: 1, startTime: '', durationMinutes: 60 } })).fieldErrors).toEqual({ regularCourt: 'Choose a court.', regularTime: 'Choose a start time.' });
  });

  test('are found by name, phone digits or email, and paged', async () => {
    const people = ['Ana Ruiz', 'Ben Ode', 'Cleo Park'];
    for (const [i, name] of people.entries()) await jo.post('/api/customers', { name, phone: `(512) 555-01${30 + i}`, email: `${name.split(' ')[0]!.toLowerCase()}@mail.example` });
    const names = async (query: string) => (await jo.get<{ items: { name: string }[] }>(`/api/customers?${query}`)).items.map((c) => c.name);
    expect(await names('')).toEqual(people);
    expect(await names('q=RUIZ')).toEqual(['Ana Ruiz']);
    expect(await names('q=555-0131')).toEqual(['Ben Ode']);
    expect(await names('q=cleo@')).toEqual(['Cleo Park']);
    expect(await names('q=%25')).toEqual([]);
    expect(await names('filter=balance')).toEqual([]);
    expect(await jo.get('/api/customers?limit=2')).toMatchObject({ total: 3, nextCursor: '2' });
    expect(await names('limit=2&cursor=2')).toEqual(['Cleo Park']);
    expect(await names('cursor=-5&limit=abc&sort=nonsense')).toEqual(people);
  });
});

describe('pricing', () => {
  const rule = { name: 'Evening peak', courtId: null, weekdays: [5, 1, 1], startTime: '18:00', endTime: '22:00', hourlyRate: 64, active: true };
  const discount = { name: 'Students', code: 'STUDENT10', kind: 'PERCENT', value: 10, courtIds: [], validFrom: '2026-11-01', weekdays: [], active: true };

  test('rates are saved, changed and deleted, each with a line in the history', async () => {
    const saved = await jo.post<Entity>('/api/pricing/rules', rule);
    expect(saved).toMatchObject({ courtName: 'All courts', weekdays: [1, 5], startTime: '18:00', endTime: '22:00' });
    await jo.patch(`/api/pricing/rules/${saved.id}`, { hourlyRate: 70, active: false, name: 'Peak' });
    await jo.patch(`/api/pricing/rules/${saved.id}`, { weekdays: [1] });
    await jo.delete(`/api/pricing/rules/${saved.id}`);
    const { items } = await jo.get<{ items: { change: string }[] }>('/api/pricing/history');
    expect(items.map((h) => h.change)).toEqual(['Deleted', 'Rate changed from $64 to $70 per hour, deactivated, renamed from "Evening peak"', 'Created: All courts, 6:00 PM - 10:00 PM, $64 per hour']);
  });

  test('two active rates for the same court cannot overlap, also when saved at once', async () => {
    const answers = await Promise.all([rule, { ...rule, name: 'Other', startTime: '21:00', endTime: '22:00' }].map((r) => jo.try('POST', '/api/pricing/rules', r)));
    expect(answers.map((a) => a.status).sort()).toEqual([201, 409]);
    expect(await errorsOf('POST', '/api/pricing/rules', { ...rule, startTime: '17:00', endTime: '23:00' })).toMatchObject({ code: 'RULE_OVERLAP' });
    await jo.post('/api/pricing/rules', { ...rule, weekdays: [2] });
    const paused = await jo.post<Entity>('/api/pricing/rules', { ...rule, active: false });
    expect((await errorsOf('PATCH', `/api/pricing/rules/${paused.id}`, { active: true })).status).toBe(409);
  });

  test('discounts keep a unique code, and optional limits can be cleared', async () => {
    const saved = await jo.post<Entity>('/api/pricing/discounts', { ...discount, validTo: '2026-12-31', startTime: '13:00', endTime: '17:00', maxUses: 5 });
    expect(saved).toMatchObject({ usageCount: 0, maxUses: 5, validTo: '2026-12-31', startTime: '13:00' });
    expect((await errorsOf('POST', '/api/pricing/discounts', discount)).fieldErrors).toEqual({ code: 'Another discount already uses this code.' });
    const cleared = await jo.patch(`/api/pricing/discounts/${saved.id}`, { code: null, validTo: null, startTime: null, endTime: null, maxUses: null });
    for (const field of ['code', 'validTo', 'startTime', 'endTime', 'maxUses']) expect(cleared).not.toHaveProperty(field);
    await jo.patch(`/api/pricing/discounts/${saved.id}`, { active: false });
    expect(await jo.get('/api/pricing/history?limit=1')).toMatchObject({ items: [{ subject: 'DISCOUNT', subjectName: 'Students', change: 'Deactivated' }] });
    await jo.delete(`/api/pricing/discounts/${saved.id}`);
  });

  test('explains what is wrong', async () => {
    expect((await errorsOf('POST', '/api/pricing/rules', { ...rule, name: '', weekdays: [], hourlyRate: -1 })).fieldErrors).toEqual({ name: 'Name this rate, for example "Evening peak".', weekdays: 'Choose at least one day.', hourlyRate: 'Enter an hourly rate above zero.' });
    expect((await errorsOf('POST', '/api/pricing/rules', { ...rule, endTime: '18:00' })).fieldErrors).toEqual({ endTime: 'The end time must be after the start time.' });
    expect((await errorsOf('POST', '/api/pricing/discounts', { ...discount, value: 101, validTo: '2026-10-01', startTime: '10:00' })).fieldErrors).toEqual({
      value: 'A percentage discount cannot be over 100%.',
      validTo: 'The end date must be on or after the start date.',
      endTime: 'Set both a start and end time, or neither.',
    });
  });
});

describe('notifications, plan and help', () => {
  test('are read, unread, filtered and counted', async () => {
    const court = await jo.post<Entity>('/api/courts', COURT);
    await jo.patch(`/api/courts/${court.id}`, { status: 'INACTIVE' });
    const { items } = await jo.get<{ items: Entity[] }>('/api/notifications?filter=unread');
    const url = `/api/notifications/${items[0]!.id}`;
    expect(await jo.post(`${url}/read`, undefined, 200)).toMatchObject({ read: true });
    expect(await jo.get('/api/notifications/unread-count')).toEqual({ count: 0 });
    expect(await jo.post(`${url}/unread`, undefined, 200)).toMatchObject({ read: false });
    await jo.post('/api/notifications/read-all', undefined, 204);
    expect(await jo.get('/api/notifications?filter=unread')).toMatchObject({ total: 0 });
    expect(await jo.get('/api/notifications?type=BOOKING')).toMatchObject({ total: 0 });
  });

  test('preferences start with the defaults and change one at a time', async () => {
    expect(await jo.get('/api/me/notification-preferences')).toEqual({ push: true, email: true, bookingReminders: true, reminderLeadMinutes: 60, newBookings: true, cancellations: true, paymentReminders: true, paymentsReceived: false, dailySummary: true });
    expect(await jo.put('/api/me/notification-preferences', { reminderLeadMinutes: 120 })).toMatchObject({ reminderLeadMinutes: 120, email: true });
    expect(await jo.put('/api/me/notification-preferences', { email: false })).toMatchObject({ reminderLeadMinutes: 120, email: false });
    expect((await errorsOf('PUT', '/api/me/notification-preferences', { reminderLeadMinutes: 45 })).status).toBe(422);
  });

  test('help chats keep questions and dates only, at most ten of them', async () => {
    const chat = await jo.post<Entity>('/api/help/chats', { title: 'Payments' });
    const saved = await jo.post<{ messages: object[] }>(`/api/help/chats/${chat.id}/messages`, {
      messages: [
        { from: 'owner', kind: 'question', topic: 'payments', secret: 'James owes $48' },
        { from: 'assistant', kind: 'ask-dates', topic: 'payments' },
        { from: 'owner', kind: 'dates', startDate: '2026-11-01', endDate: '2026-11-07', label: 'Nov 1 - Nov 7' },
        { from: 'assistant', kind: 'answer', topic: 'payments', startDate: '2026-11-01', endDate: '2026-11-07' },
      ],
    });
    expect(saved.messages).toMatchObject([{ from: 'owner', kind: 'question' }, { from: 'assistant', kind: 'ask-dates' }, { from: 'owner', kind: 'dates', label: 'Nov 1 - Nov 7' }, { from: 'assistant', kind: 'answer' }]);
    expect(JSON.stringify(saved)).not.toContain('James');
    for (const bad of [[], [{ from: 'owner', kind: 'answer', topic: 'x' }], [{ from: 'owner', kind: 'dates', startDate: '2026-11-09', endDate: '2026-11-01', label: 'x' }]]) {
      expect((await errorsOf('POST', `/api/help/chats/${chat.id}/messages`, { messages: bad })).status).toBe(422);
    }
    const answers = await Promise.all(Array.from({ length: 11 }, (_, i) => jo.try('POST', '/api/help/chats', { title: `Chat ${i}` })));
    expect(answers.filter((a) => a.status === 201)).toHaveLength(9);
    expect(answers.find((a) => a.status === 409)!.json()).toMatchObject({ code: 'HELP_CHAT_LIMIT' });
    const list = await jo.get<{ id: string; messageCount: number }[]>('/api/help/chats');
    expect(list.at(-1)).toMatchObject({ id: chat.id, messageCount: 4 });
    await jo.delete(`/api/help/chats/${chat.id}`);
  });
});

describe('analytics', () => {
  /** Adds played games straight to the database, because the API only books the future. */
  async function play(rows: [court: string, customer: string, start: string, hours: number, total: number, paid: number, status?: string, reason?: string][]) {
    for (const [i, [court, customer, start, hours, total, paid, status = 'COMPLETED', reason]] of rows.entries()) {
      await t.owner.query(
        `insert into bookings (facility_id, reference, court_id, customer_id, start_at, end_at, status, price, amount_paid, cancel_reason)
         select facility_id, $1, id, $2, $3::timestamp, $3::timestamp + $4::int * interval '1 hour', $5, $6, $7, $8 from courts where id = $9`,
        [`T-${i}`, customer, start, hours, status, total, paid, reason, court],
      );
    }
  }

  test('adds up a week by hand', async () => {
    const one = (await jo.post<Entity>('/api/courts', COURT)).id;
    const two = (await jo.post<Entity>('/api/courts', { ...COURT, name: 'Court 2' })).id;
    const ana = (await jo.post<Entity>('/api/customers', { name: 'Ana Ruiz', phone: '5125550130' })).id;
    const ben = (await jo.post<Entity>('/api/customers', { name: 'Ben Ode', phone: '5125550131' })).id;
    // Ana joined during the week, Ben long before.
    await t.owner.query(`update customers set created_at = case id when $1 then timestamptz '2026-03-03 12:00Z' else timestamptz '2025-01-01 12:00Z' end`, [ana]);
    await play([
      // Monday 2 to Sunday 8 March 2026, open 8 AM to 10 PM: 14 hours a day.
      [one, ana, '2026-03-02 18:00', 2, 100, 100],
      [one, ben, '2026-03-03 18:00', 1, 50.5, 0],
      [two, ana, '2026-03-08 21:00', 1, 49.5, 20],
      [two, ben, '2026-03-04 10:00', 1, 40, 0, 'CANCELLED', 'Weather'],
      [two, ben, '2026-03-05 10:00', 1, 40, 40, 'NO_SHOW'],
      // The week before, and the day after.
      [one, ben, '2026-02-25 10:00', 1, 100, 100],
      [one, ben, '2026-03-09 10:00', 1, 70, 0],
    ]);
    const report = await jo.get<{ peakHours: { weekday: number; hour: number; utilization: number }[] }>('/api/analytics?startDate=2026-03-02&endDate=2026-03-08&aheadUntil=2026-03-10');
    expect(report).toMatchObject({
      currency: 'USD',
      comparison: { startDate: '2026-02-23', endDate: '2026-03-01' },
      revenue: { total: 240, changePercent: 140, byDay: [{ date: '2026-03-02', amount: 100 }, { amount: 50.5 }, { amount: 0 }, { amount: 40 }, { amount: 0 }, { amount: 0 }, { date: '2026-03-08', amount: 49.5 }], bookedAhead: [{ date: '2026-03-09', amount: 70 }, { date: '2026-03-10', amount: 0 }] },
      bookings: { total: 4, changePercent: 300, averagePerDay: 0.57, averageValue: 60 },
      // 5 of 196 open hours; Court 1 has 3 of 98.
      utilization: { overall: 2.55, byCourt: [{ courtName: 'Court 1', utilization: 3.06 }, { courtName: 'Court 2', utilization: 2.04 }] },
      revenueByCourt: [{ courtName: 'Court 1', amount: 150.5 }, { courtName: 'Court 2', amount: 89.5 }],
      customers: { active: 2, new: 1, returning: 1, top: [{ name: 'Ana Ruiz', spent: 149.5, bookings: 2 }, { name: 'Ben Ode', spent: 90.5, bookings: 2 }] },
      // Owed today, over the whole history: 50.50 + 29.50 + 70.
      outstanding: { total: 150, bookingCount: 3, aging: [{ label: '0-7 days', amount: 0 }, { label: '8-30 days', amount: 0 }, { label: 'Over 30 days', amount: 150 }] },
      cancellations: { count: 1, rate: 20, noShows: 1, reasons: [{ reason: 'Weather', count: 1 }] },
    });
    expect(report.peakHours).toHaveLength(7 * 16);
    expect(report.peakHours.filter((h) => h.utilization > 0)).toEqual([
      { weekday: 0, hour: 21, utilization: 50 },
      { weekday: 1, hour: 18, utilization: 50 },
      { weekday: 1, hour: 19, utilization: 50 },
      { weekday: 2, hour: 18, utilization: 50 },
      { weekday: 4, hour: 10, utilization: 50 },
    ]);
  });

  test('a facility with nothing yet is all zeros', async () => {
    const report = await jo.get(`/api/analytics?startDate=${addDays(today(), -29)}&endDate=${today()}`);
    expect(report).toMatchObject({ revenue: { total: 0, changePercent: null }, bookings: { total: 0, averageValue: 0 }, utilization: { overall: 0, byCourt: [] }, customers: { active: 0, top: [] }, cancellations: { rate: 0, reasons: [] } });
    expect(report.revenue).not.toHaveProperty('bookedAhead');
  });

  test('refuses periods that make no sense', async () => {
    const status = async (query: string) => (await jo.try('GET', `/api/analytics?${query}`)).status;
    expect(await status('')).toBe(422);
    expect(await status('startDate=2026-03-08&endDate=2026-03-02')).toBe(422);
    expect(await status('startDate=2024-01-01&endDate=2026-01-01')).toBe(422);
    expect(await status('startDate=2026-03-02&endDate=2026-03-08&aheadUntil=2026-03-08')).toBe(422);
    expect(await status('startDate=2026-03-02&endDate=2026-03-08&compareStartDate=2026-03-01&compareEndDate=2026-03-02')).toBe(422);
    expect(await status('startDate=2026-03-02&endDate=2026-03-08&compareStartDate=2026-02-23')).toBe(422);
  });
});
