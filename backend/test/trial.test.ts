import { addDays, nowIn, todayIn } from '../src/lib/localTime.ts';
import { asOwner, COURT, CUSTOMER, OPERATOR, startApp, type Harness, type OwnerApi } from './support/harness.ts';

/** What happens when a trial ends: nothing is lost, nothing new can be added, and the owner can ask to go on. */

const JO = 'jo@riverside.example';
/** A zone where it is past the morning and not near midnight, so the daily jobs run now. */
const zone = ['UTC', 'Asia/Tokyo', 'America/Los_Angeles', 'Asia/Dubai', 'America/New_York', 'Pacific/Auckland'].find((z) => Number(nowIn(z).slice(11, 13)) >= 9 && Number(nowIn(z).slice(11, 13)) < 17)!;
const today = () => todayIn(zone);

type Entity = { id: string };
type Ids = Record<'court' | 'customer' | 'booking' | 'rule' | 'discount' | 'note', string>;

let t: Harness;
let jo: OwnerApi;
let ids: Ids;

const slot = (hour: number) => ({ courtId: ids.court, startAt: `${addDays(today(), 1)}T${hour}:00:00`, endAt: `${addDays(today(), 1)}T${hour + 1}:00:00` });
/** Moves the day the trial ends: 0 is today, so it is over. */
const endsIn = (days: number) => t.decide(`update subscriptions set renews_on = $1`, [addDays(today(), days)]);

beforeAll(async () => {
  t = await startApp();
});
beforeEach(async () => {
  await t.empty();
  await t.decide(`update plans set name = 'Club', price = 120, trial_days = 14, courts_limit = 6, approved = true`);
  jo = await asOwner(t, JO);
  await jo.patch('/api/facility', { timezone: zone });
  const court = (await jo.post<Entity>('/api/courts', COURT)).id;
  const customer = await jo.post<Entity & { notes: Entity[] }>('/api/customers', { ...CUSTOMER, note: 'Pays by card' });
  ids = { court, customer: customer.id, note: customer.notes[0]!.id } as Ids;
  ids.booking = (await jo.post<Entity>('/api/bookings', { ...slot(10), customerId: ids.customer })).id;
  ids.rule = (await jo.post<Entity>('/api/pricing/rules', { name: 'Peak', courtId: null, weekdays: [1], startTime: '18:00', endTime: '20:00', hourlyRate: 64, active: true })).id;
  ids.discount = (await jo.post<Entity>('/api/pricing/discounts', { name: 'Students', kind: 'PERCENT', value: 10, courtIds: [], validFrom: today(), weekdays: [], active: true })).id;
  t.mails.length = 0;
});
afterAll(() => t.stop());

const everything = async () => {
  const tables = ['facilities', 'facility_hours', 'courts', 'customers', 'customer_notes', 'bookings', 'booking_events', 'payments', 'booking_adjustments', 'pricing_rules', 'discounts', 'pricing_history'];
  return Promise.all(tables.map(async (table) => [table, (await t.owner.query<{ row: string }>(`select (to_jsonb(x) - 'daily_jobs_ran_on')::text as row from ${table} x order by 1`)).rows.map((r) => r.row)]));
};

describe('before the end', () => {
  const morning = async () => {
    await t.owner.query(`update facilities set daily_jobs_ran_on = null`);
    await t.jobs.morning();
  };
  const notices = async () => (await jo.get<{ items: { title: string; type: string }[] }>('/api/notifications?type=SYSTEM')).items.map((n) => n.title);
  const mailed = () => t.mails.filter((m) => m.to === JO && m.subject.includes('trial')).map((m) => m.subject);

  test('the owner is told a week ahead, the day before, and when it is over: once each, in the app and by email', async () => {
    // These are about the account itself, so the switches for other emails do not stop them.
    await jo.put('/api/me/notification-preferences', { email: false, push: false });
    await endsIn(8);
    await morning();
    expect(mailed()).toEqual([]);
    for (const days of [7, 6, 2, 1, 1, 0, -1, -2]) {
      await endsIn(days);
      // The date is part of what makes a notice unique. Here only "today" should move, so pretend it is one trial.
      await t.owner.query(`update notifications set once_key = regexp_replace(once_key, '^trial:[^:]+', 'trial:' || $1) where once_key like 'trial:%'`, [addDays(today(), days)]);
      await morning();
    }
    expect(mailed()).toEqual(['Your trial ends in 7 days', 'Your trial ends in 1 day', 'Your trial has ended']);
    expect(await notices()).toEqual(['Your trial has ended', 'Your trial ends in 1 day', 'Your trial ends in 7 days']);
    const { text } = t.mails.find((m) => m.subject === 'Your trial has ended')!;
    expect(text).toMatch(/Your data is safe[\s\S]*\/settings\/billing/);
    expect(text).not.toContain('/settings/notifications');
  });

  test('a trial that is extended is announced again, and a paid plan never is', async () => {
    await endsIn(1);
    await morning();
    await endsIn(7);
    await morning();
    expect(mailed()).toEqual(['Your trial ends in 1 day', 'Your trial ends in 7 days']);
    await t.billing.assign(JO, 'Club', 'ACTIVE', 'Anna Admin');
    await endsIn(0);
    await morning();
    expect(mailed()).toHaveLength(2);
  });

  test('everything works until the last day', async () => {
    await endsIn(1);
    expect(await jo.get('/api/billing/subscription')).toMatchObject({ status: 'TRIALING', trialDaysLeft: 1, ended: false });
    await jo.post('/api/bookings', { ...slot(12), customerId: ids.customer });
  });
});

describe('after the end', () => {
  /** What stays possible. Everything else that changes something must be refused, also a route that is added later. */
  const ALLOWED = [
    'PATCH /api/me',
    'PUT /api/me/notification-preferences',
    'POST /api/notifications/:id/read',
    'POST /api/notifications/:id/unread',
    'POST /api/notifications/read-all',
    'POST /api/billing/requests',
    'POST /api/bookings/quote',
    'POST /api/bookings/:id/cancel',
    'POST /api/bookings/:id/status',
    'POST /api/bookings/:id/refunds',
    'POST /api/bookings/:id/credits',
    'POST /api/bookings/:id/credit-payments',
    'POST /api/payments',
    'PATCH /api/customers/:id',
    'DELETE /api/customers/:id',
    'DELETE /api/customers/:id/notes/:noteId',
    'POST /api/help/chats',
    'POST /api/help/chats/:id/messages',
    'DELETE /api/help/chats/:id',
  ];

  test('every route that changes something is refused, except the ones listed here', async () => {
    await endsIn(0);
    const before = await everything();
    const changing = t.routes.filter((r) => !r.startsWith('GET ') && !/\/api\/auth\/|\/api\/leads/.test(r));
    expect(ALLOWED.filter((r) => !changing.includes(r))).toEqual([]);
    const refused = changing.filter((r) => !ALLOWED.includes(r));
    expect(refused.length).toBeGreaterThan(15);
    for (const route of refused) {
      const [method, path] = route.split(' ') as [string, string];
      const response = await jo.try(method, path.replace(/:\w+/g, ids.court), {});
      expect([route, response.status, response.json<{ code: string }>().code]).toEqual([route, 403, 'PLAN_ENDED']);
    }
    // An address written another way is not a way around it.
    for (const path of ['/API/Bookings', '/api/bookings/', '/api//bookings', '/api/bookings?x=/cancel', `/api/bookings/${ids.booking}/cancel/../reschedule`]) expect((await jo.try('POST', path, { ...slot(14), customerId: ids.customer })).status, path).toBeGreaterThanOrEqual(400);
    expect(await everything()).toEqual(before);
  });

  test('a new booking says why not, and everything can still be read', async () => {
    const before = await everything();
    await endsIn(0);
    const refusal = await jo.try('POST', '/api/bookings', { ...slot(12), customerId: ids.customer });
    expect([refusal.status, refusal.json()]).toEqual([403, { code: 'PLAN_ENDED', message: 'Your trial has ended, so you cannot add or change this. Your data is safe. Renew under Settings, Subscription and billing.' }]);

    const day = addDays(today(), 1);
    const known: Record<string, string> = { courts: ids.court, customers: ids.customer, bookings: ids.booking, rules: ids.rule, discounts: ids.discount };
    for (const route of t.routes.filter((r) => r.startsWith('GET /api/') && !r.includes('/auth/'))) {
      const path = route.slice(4).replace(/(\w+)\/:id/, (all, kind: string) => (known[kind] ? `${kind}/${known[kind]}` : all));
      if (path.includes(':')) continue;
      expect([route, (await jo.try('GET', `${path}?date=${day}&startDate=${day}&endDate=${day}`)).status]).toEqual([route, 200]);
    }
    expect(await everything()).toEqual(before);
  });

  test('existing bookings can be finished and paid, and people keep control of their details', async () => {
    await endsIn(-5);
    await jo.post('/api/payments', { bookingId: ids.booking, amount: 48, method: 'CASH' });
    await jo.post(`/api/bookings/${ids.booking}/cancel`, { reason: 'Weather', refund: true }, 200);
    expect(await jo.patch(`/api/customers/${ids.customer}`, { ...CUSTOMER, name: 'James A. Carter' })).toMatchObject({ name: 'James A. Carter' });
    await jo.delete(`/api/customers/${ids.customer}/notes/${ids.note}`, 200);
    await jo.patch('/api/me', { firstName: 'Maria', lastName: 'Lopez', email: JO, phone: '' });
  });

  test('a cancelled plan covers what was agreed, then ends the same way', async () => {
    await t.decide(`update subscriptions set status = 'CANCELLED', renews_on = $1`, [addDays(today(), 3)]);
    await jo.post('/api/bookings', { ...slot(12), customerId: ids.customer });
    await endsIn(0);
    expect((await jo.try('POST', '/api/bookings', { ...slot(13), customerId: ids.customer })).json()).toMatchObject({ message: expect.stringContaining('Your plan has ended') as string });
  });

  test('it ends at midnight on the clock of the facility, not of the server', async () => {
    await t.decide(`update subscriptions set renews_on = $1`, [todayIn('Pacific/Kiritimati')]);
    await t.owner.query(`update facilities set timezone = 'Pacific/Kiritimati'`);
    expect(await jo.get('/api/billing/subscription')).toMatchObject({ ended: true });
    await t.owner.query(`update facilities set timezone = 'Etc/GMT+12'`);
    expect(await jo.get('/api/billing/subscription')).toMatchObject({ ended: false });
  });
});

describe('going on', () => {
  test('the owner asks for a plan, the operator hears about it, and everything works again once it is given', async () => {
    await t.decide(`insert into plans (name, price, currency, trial_days, courts_limit, approved) values ('Pro', 250, 'USD', 14, 20, true), ('Secret', 1, 'USD', 1, 1, false)`);
    await endsIn(0);
    const offers = await jo.get<{ id: string; name: string }[]>('/api/billing/plans');
    expect(offers).toMatchObject([{ name: 'Club', price: 120, courtsLimit: 6 }, { name: 'Pro', price: 250, courtsLimit: 20 }]);

    expect(await jo.post('/api/billing/requests')).toMatchObject({ plan: null });
    expect(await jo.post('/api/billing/requests', { planId: offers[1]!.id })).toMatchObject({ plan: 'Pro' });
    // One open request, the latest. It gives nothing by itself.
    expect((await t.owner.query('select count(*)::int as n from plan_requests')).rows).toEqual([{ n: 1 }]);
    expect(await jo.get('/api/billing/subscription')).toMatchObject({ ended: true, plan: 'Club', request: { plan: 'Pro' } });
    await t.mailTo(OPERATOR);
    expect((await t.mailTo(OPERATOR)).text).toMatch(/Facility: Riverside Padel[\s\S]*Plan now: Club \(trialing\)[\s\S]*Plan wanted: Pro/);
    const secret = (await t.owner.query<Entity>(`select id from plans where name = 'Secret'`)).rows[0]!.id;
    expect((await jo.try('POST', '/api/billing/requests', { planId: secret })).json()).toMatchObject({ code: 'VALIDATION' });

    await t.billing.assign(JO, 'Pro', 'ACTIVE', 'Anna Admin');
    const now = await jo.get('/api/billing/subscription');
    expect(now).toMatchObject({ plan: 'Pro', status: 'ACTIVE', ended: false, courtsLimit: 20 });
    expect(now).not.toHaveProperty('request');
    await jo.post('/api/bookings', { ...slot(12), customerId: ids.customer });
  });

  test('the length of a trial is the number in the plan', async () => {
    const before = await jo.get('/api/billing/subscription');
    await t.decide(`update plans set trial_days = 45`);
    const sam = await asOwner(t, 'sam@hilltop.example');
    expect(await sam.get('/api/billing/subscription')).toMatchObject({ trialDaysLeft: 45 });
    expect(await jo.get('/api/billing/subscription')).toEqual(before);
  });
});
