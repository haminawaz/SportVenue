import { addDays, formatDay, nowIn, todayIn } from '../src/lib/localTime.ts';
import { asOwner, COURT, CUSTOMER, startApp, type Harness, type OwnerApi } from './support/harness.ts';

/** A paid plan: notices before its renewal date, days of grace after it, the end, and going on. */

const JO = 'jo@riverside.example';
/** A zone where it is past the morning and not near midnight, so the daily jobs run now. */
const zone = ['UTC', 'Asia/Tokyo', 'America/Los_Angeles', 'Asia/Dubai', 'America/New_York', 'Pacific/Auckland'].find((z) => Number(nowIn(z).slice(11, 13)) >= 9 && Number(nowIn(z).slice(11, 13)) < 17)!;
const today = () => todayIn(zone);

type Entity = { id: string };
type Terms = { plan: string; status: string; price: number; interval: string; intervalCount: number; renewsOn: string; worksUntil: string; renewalDaysLeft: number; courtsLimit: number; ended: boolean; request?: object };

let t: Harness;
let jo: OwnerApi;
let court: string;
let customer: string;

beforeAll(async () => {
  t = await startApp();
});
beforeEach(async () => {
  await t.empty();
  await t.decide(`update plans set name = 'Club', price = 120, courts_limit = 6, approved = true`);
  jo = await asOwner(t, JO);
  await jo.patch('/api/facility', { timezone: zone });
  court = (await jo.post<Entity>('/api/courts', COURT)).id;
  customer = (await jo.post<Entity>('/api/customers', CUSTOMER)).id;
  await t.billing.assign(JO, 'Club', 'ACTIVE', 'Anna Admin');
  t.mails.length = 0;
});
afterAll(() => t.stop());

const terms = () => jo.get<Terms>('/api/billing/subscription');
/** Moves the renewal date: 0 is today, -1 was yesterday. */
const renewsIn = (days: number) => t.decide(`update subscriptions set renews_on = $1`, [addDays(today(), days)]);
let hour = 7;
const tryToBook = async () => {
  hour = hour >= 20 ? 8 : hour + 1;
  const at = (h: number) => `${addDays(today(), 1)}T${String(h).padStart(2, '0')}:00:00`;
  const response = await jo.try('POST', '/api/bookings', { courtId: court, customerId: customer, startAt: at(hour), endAt: at(hour + 1) });
  return response.status === 403 ? response.json<{ code: string }>().code : response.status;
};

describe('notices', () => {
  const morning = async () => {
    await t.owner.query(`update facilities set daily_jobs_ran_on = null`);
    await t.jobs.morning();
  };
  const mailed = () => t.mails.filter((m) => m.to === JO && m.subject.startsWith('Your plan')).map((m) => m.subject);

  test('7 days before, 3 days before, on the day, and when the grace period is over: once each, whatever the email switches say', async () => {
    await jo.put('/api/me/notification-preferences', { email: false, push: false });
    for (const days of [30, 8, 7, 6, 4, 3, 2, 1, 0, 0, -1, -7, -8, -9]) {
      await renewsIn(days);
      // The date is part of what makes a notice unique. Here only "today" should move, so pretend it is one renewal.
      await t.owner.query(`update notifications set once_key = regexp_replace(once_key, '^renewal:[^:]+', 'renewal:' || $1) where once_key like 'renewal:%'`, [addDays(today(), days)]);
      await morning();
    }
    expect(mailed()).toEqual(['Your plan is due for renewal in 7 days', 'Your plan is due for renewal in 3 days', 'Your plan is due for renewal today', 'Your plan has ended']);
    const { text } = t.mails.find((m) => m.subject.endsWith('today'))!;
    expect(text).toContain(`Club, $120 per month, is due for renewal on ${formatDay(today())}. Nothing is charged automatically`);
    expect(text).toContain(`Everything keeps working until ${formatDay(addDays(today(), 7))}.`);
    expect(await jo.get('/api/notifications?type=SYSTEM')).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ title: 'Your plan is due for renewal in 7 days' })]) as object[] });
  });

  test('a server that was down on the day still says it during the grace period', async () => {
    await renewsIn(-2);
    await morning();
    await morning();
    expect(mailed()).toEqual(['Your plan is due for renewal']);
  });
});

describe('the grace period and the end', () => {
  test('everything works through the last day of grace, and not after it', async () => {
    for (const [days, expected] of [
      [5, 201],
      [0, 201],
      [-1, 201],
      [-7, 201],
      [-8, 'PLAN_ENDED'],
      [-200, 'PLAN_ENDED'],
    ] as const) {
      await renewsIn(days);
      expect([days, await tryToBook()]).toEqual([days, expected]);
      expect(await terms()).toMatchObject({ ended: expected !== 201, renewalDaysLeft: days, worksUntil: addDays(today(), days + 7) });
    }
  });

  test('its length is a number in the database: of the plan for new terms, of the facility for its own', async () => {
    await t.decide(`update plans set grace_days = 2`);
    await renewsIn(-5);
    expect(await tryToBook()).toBe(201);
    await t.billing.assign(JO, 'Club', 'ACTIVE', 'Anna Admin');
    await renewsIn(-2);
    expect(await tryToBook()).toBe(201);
    await renewsIn(-3);
    expect(await tryToBook()).toBe('PLAN_ENDED');
    await t.decide(`update subscriptions set grace_days = 0, renews_on = $1`, [today()]);
    expect(await tryToBook()).toBe(201);
    await renewsIn(-1);
    expect(await tryToBook()).toBe('PLAN_ENDED');
  });

  test('then the same is refused and allowed as after a trial, and nothing is lost', async () => {
    const day = addDays(today(), 1);
    const booking = await jo.post<Entity>('/api/bookings', { courtId: court, customerId: customer, startAt: `${day}T21:00:00`, endAt: `${day}T22:00:00` });
    const count = async () => (await t.owner.query<Record<string, string>>('select (select count(*) from bookings) as bookings, (select count(*) from customers) as customers, (select count(*) from courts) as courts, (select count(*) from booking_events) as events')).rows;
    const before = await count();
    await renewsIn(-30);
    for (const [method, url, body] of [
      ['POST', '/api/customers', { name: 'New Person', phone: '5125550177' }],
      ['POST', '/api/courts', { ...COURT, name: 'Court 2' }],
      ['PATCH', `/api/courts/${court}`, { hourlyRate: 1 }],
      ['PATCH', '/api/facility', { name: 'Other' }],
      ['PUT', '/api/facility/hours', { businessHours: [] }],
      ['POST', '/api/pricing/rules', {}],
      ['POST', '/api/pricing/discounts', {}],
      ['POST', `/api/bookings/${booking.id}/reschedule`, {}],
    ] as const) {
      const response = await jo.try(method, url, body);
      expect([url, response.status, response.json<{ message: string }>().message]).toEqual([url, 403, expect.stringMatching(/^Your plan has ended/)]);
    }
    expect(await count()).toEqual(before);
    expect(await jo.get('/api/customers')).toMatchObject({ total: 1 });
    await jo.post('/api/payments', { bookingId: booking.id, amount: 48, method: 'CASH' });
    await jo.post(`/api/bookings/${booking.id}/cancel`, { reason: 'Weather', payment: 'DUE' }, 200);
    await jo.post(`/api/bookings/${booking.id}/credits`, { amount: 20, agreed: true });
    await jo.post(`/api/bookings/${booking.id}/refunds`, { amount: 28, method: 'CASH' });
    expect((await jo.try('GET', '/api/export')).status).toBe(200);
  });
});

describe('going on', () => {
  const monthAfter = async (date: string) => (await t.owner.query<{ d: string }>(`select ($1::date + interval '1 month')::date::text as d`, [date])).rows[0]!.d;

  test('renewed in time or during the grace period, the next period follows the last one', async () => {
    for (const days of [4, 0, -6]) {
      await renewsIn(days);
      expect(await t.billing.renew(JO, 'Anna Admin')).toMatchObject({ renewsOn: await monthAfter(addDays(today(), days)), ended: false });
    }
  });

  test('renewed after the end, access is back at once and the period starts today', async () => {
    await renewsIn(-40);
    await jo.post('/api/billing/requests');
    expect(await tryToBook()).toBe('PLAN_ENDED');
    expect(await t.billing.renew(JO, 'Anna Admin')).toMatchObject({ status: 'ACTIVE', renewsOn: await monthAfter(today()) });
    expect(await tryToBook()).toBe(201);
    expect(await terms()).not.toHaveProperty('request');
    expect(await t.mailTo(JO)).toMatchObject({ subject: 'Your plan Club is renewed', text: expect.stringContaining('$120 per month. The next renewal is on') as string });
  });

  test('renewing keeps the terms that were agreed, also when the plan has changed or is off; assigning gives the new ones', async () => {
    await t.decide(`update plans set price = 500, courts_limit = 1, for_sign_ups = false, active = false`);
    await t.decide(`insert into plans (name, price, currency, interval, interval_count, trial_days, courts_limit, approved) values ('Pro', 300, 'USD', 'MONTH', 3, 14, 20, true)`);
    await renewsIn(-40);
    expect(await t.billing.renew(JO, 'Anna Admin')).toMatchObject({ plan: 'Club', price: 120, courtsLimit: 6 });
    expect(await tryToBook()).toBe(201);

    await renewsIn(-40);
    expect(await t.billing.assign(JO, 'Pro', 'ACTIVE', 'Anna Admin')).toMatchObject({ plan: 'Pro', price: 300 });
    const now = await terms();
    expect(now).toMatchObject({ plan: 'Pro', intervalCount: 3, courtsLimit: 20, ended: false });
    // A quarter.
    expect(now.renewalDaysLeft).toBeGreaterThan(88);
    expect(now.renewalDaysLeft).toBeLessThan(93);
    expect(await tryToBook()).toBe(201);
  });

  test('a trial goes on as the paid plan, after the days that are left', async () => {
    await t.billing.assign(JO, 'Club', 'TRIALING', 'Anna Admin');
    await renewsIn(5);
    expect(await t.billing.renew(JO, 'Anna Admin')).toMatchObject({ status: 'ACTIVE', renewsOn: await monthAfter(addDays(today(), 5)) });
  });

  test('every step is on record, and a facility without a plan has nothing to renew', async () => {
    await t.billing.renew(JO, 'Ben Boss');
    const { rows } = await t.owner.query<{ actor: string }>(`select actor from billing_changes where table_name = 'subscriptions' order by at desc limit 1`);
    expect(rows).toEqual([{ actor: 'Ben Boss' }]);
    expect(await t.billing.renew('nobody@club.example', 'Ben Boss')).toBeNull();
    await t.decide(`update plans set approved = false`);
    await asOwner(t, 'sam@hilltop.example');
    await expect(t.billing.renew('sam@hilltop.example', 'Ben Boss')).rejects.toThrow(/has no plan to renew/);
  });
});
