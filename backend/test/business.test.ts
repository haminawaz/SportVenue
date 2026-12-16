import { addDays, nowIn, todayIn, weekdayOf } from '../src/lib/localTime.ts';
import { asOwner, COURT, CUSTOMER, newOwner, startApp, type Harness, type OwnerApi } from './support/harness.ts';

/** What the business decides is data. Changing a row changes what the application does, without a restart. */

const JO = 'jo@riverside.example';

let t: Harness;

const placeholders: { plans: string; rules: string } = { plans: '', rules: '' };
/** Puts back what the migration wrote, for the next test. */
const restore = async () => {
  await t.empty();
  await t.owner.query('delete from plans');
  await t.owner.query('insert into plans select * from jsonb_populate_recordset(null::plans, $1)', [placeholders.plans]);
  await t.owner.query('delete from opportunity_rules');
  await t.owner.query('insert into opportunity_rules select * from jsonb_populate_recordset(null::opportunity_rules, $1)', [placeholders.rules]);
};

beforeAll(async () => {
  t = await startApp();
  const read = async (table: string) => (await t.owner.query<{ all: object }>(`select jsonb_agg(x) as all from ${table} x`)).rows[0]!.all;
  placeholders.plans = JSON.stringify(await read('plans'));
  placeholders.rules = JSON.stringify(await read('opportunity_rules'));
});
beforeEach(() => t.empty());
afterEach(restore);
afterAll(() => t.stop());

test('what the demo supplied is marked as not approved', async () => {
  const { rows } = await t.owner.query(`select name from plans where approved union all select kind from opportunity_rules where approved`);
  expect(rows).toEqual([]);
});

describe('the plan for new facilities', () => {
  const billing = (owner: OwnerApi) => owner.get('/api/billing/subscription');

  test('comes from the database, and a later change leaves existing facilities as they were', async () => {
    await t.owner.query(`update plans set approved = true`);
    const before = await asOwner(t, JO);
    expect(await billing(before)).toMatchObject({ plan: 'Starter', price: 79, currency: 'USD', courtsLimit: 4 });

    await t.owner.query(`update plans set for_sign_ups = false`);
    await t.owner.query(`insert into plans (name, price, currency, interval, trial_days, courts_limit, for_sign_ups, approved) values ('Club', 990.50, 'EUR', 'YEAR', 30, 1, true, true)`);
    const after = await asOwner(t, 'sam@hilltop.example');
    expect(await billing(after)).toMatchObject({ plan: 'Club', status: 'TRIALING', price: 990.5, currency: 'EUR', interval: 'YEAR', courtsLimit: 1 });
    const { rows } = await t.owner.query(`select renews_on - current_date as days from subscriptions order by plan`);
    expect(rows).toEqual([{ days: 30 }, { days: 14 }]);
    expect(await billing(before)).toMatchObject({ plan: 'Starter', price: 79, courtsLimit: 4 });

    await after.post('/api/courts', COURT);
    expect((await after.try('POST', '/api/courts', { ...COURT, name: 'Court 2' })).json()).toMatchObject({ code: 'PLAN_LIMIT', message: 'Your plan includes 1 court. Upgrade to add more.' });
  });

  test('an unapproved price is never shown; once approved, facilities get the terms as they are then, and keep them', async () => {
    const jo = await asOwner(t, JO);
    const waiting = await billing(jo);
    expect(waiting).toMatchObject({ plan: 'Starter', status: 'TRIALING', courtsLimit: 4 });
    expect(waiting).not.toHaveProperty('price');
    expect(waiting).not.toHaveProperty('renewsOn');
    expect(await t.jobs.planTerms()).toBe(0);

    // What an admin would do: edit the plan, approve it.
    await t.owner.query(`update plans set name = 'Club', price = 120, trial_days = 30, courts_limit = 6, approved = true`);
    expect(await t.jobs.planTerms()).toBe(1);
    const agreed = await billing(jo);
    expect(agreed).toMatchObject({ plan: 'Club', status: 'TRIALING', price: 120, courtsLimit: 6 });
    expect((await t.owner.query('select renews_on - current_date as days from subscriptions')).rows).toEqual([{ days: 30 }]);

    // A new price, or taking the plan off offer, is for new facilities only.
    await t.owner.query(`update plans set price = 500, courts_limit = 1, for_sign_ups = false, active = false`);
    expect(await t.jobs.planTerms()).toBe(0);
    expect(await billing(jo)).toEqual(agreed);

    // Only a change to the facility's own terms reaches it, at once.
    await t.owner.query(`update subscriptions set price = 90, courts_limit = 8, status = 'ACTIVE'`);
    expect(await billing(jo)).toMatchObject({ price: 90, courtsLimit: 8, status: 'ACTIVE' });
  });

  test('a plan that facilities sign up to cannot be switched off, and one in use cannot be deleted', async () => {
    await asOwner(t, JO);
    await expect(t.owner.query(`update plans set active = false`)).rejects.toMatchObject({ code: '23514' });
    await expect(t.owner.query(`delete from plans`)).rejects.toMatchObject({ constraint: 'subscriptions_plan_id_plans_id_fk' });
  });

  test('there is at most one, and without one nobody is half signed up', async () => {
    await expect(t.owner.query(`insert into plans (name, price, currency, trial_days, courts_limit, for_sign_ups) values ('Other', 1, 'USD', 1, 1, true)`)).rejects.toMatchObject({ code: '23505' });
    await t.owner.query(`update plans set for_sign_ups = false`);
    expect((await t.post('/api/auth/register', newOwner(JO))).status).toBe(500);
    expect((await t.owner.query('select (select count(*)::int from users) as users, (select count(*)::int from facilities) as facilities')).rows).toEqual([{ users: 0, facilities: 0 }]);
    expect(t.logs.join()).toContain('No plan is marked for sign-ups');
  });
});

describe('the rules for opportunities', () => {
  /** A zone where it is past the morning and not near midnight, so the daily jobs run now. */
  const zone = ['UTC', 'Asia/Tokyo', 'America/Los_Angeles', 'Asia/Dubai', 'America/New_York', 'Pacific/Auckland'].find((z) => Number(nowIn(z).slice(11, 13)) >= 9 && Number(nowIn(z).slice(11, 13)) < 17)!;
  let jo: OwnerApi;

  const found = async () => {
    await t.owner.query(`delete from opportunities`);
    await t.owner.query(`update facilities set daily_jobs_ran_on = null`);
    await t.jobs.morning();
    return jo.get<{ type: string; description: string; potentialRevenue: number; recommendedAction: { value?: number; window?: object } }[]>('/api/opportunities');
  };
  const set = (kind: string, settings: object) => t.owner.query(`update opportunity_rules set settings = settings || $2 where kind = $1`, [kind, settings]);

  beforeEach(async () => {
    jo = await asOwner(t, JO);
    await jo.patch('/api/facility', { timezone: zone });
    const court = (await jo.post<{ id: string }>('/api/courts', COURT)).id;
    const customer = (await jo.post<{ id: string }>('/api/customers', CUSTOMER)).id;
    await t.owner.query(`update courts set created_at = now() - interval '1 year'`);
    // Two hours every workday morning for four weeks. The oldest three are unpaid.
    const days = Array.from({ length: 28 }, (_, i) => addDays(todayIn(zone), -i - 1)).filter((d) => ![0, 6].includes(weekdayOf(d)));
    for (const [i, day] of days.entries()) {
      await t.owner.query(
        `insert into bookings (facility_id, reference, court_id, customer_id, start_at, end_at, status, price, amount_paid)
         select facility_id, $1, id, $2, $3::date + time '08:00', $3::date + time '10:00', 'COMPLETED', 96, $4 from courts where id = $5`,
        [`B-${i}`, customer, day, i >= days.length - 3 ? 0 : 96, court],
      );
    }
  });

  test('thresholds, hours and amounts follow the settings', async () => {
    expect((await found()).find((o) => o.type === 'LOW_UTILIZATION')).toMatchObject({ description: expect.stringContaining('between 1 PM and 5 PM on weekdays over the last 4 weeks') as string, recommendedAction: { value: 15 }, potentialRevenue: 653 });

    await set('quietCourt', { weeks: 2, discountPercent: 25, expectedGainPercent: 50, periods: { evening: { from: '18:00', to: '20:00' } } });
    expect((await found()).find((o) => o.type === 'LOW_UTILIZATION')).toMatchObject({
      title: 'Court 1 is quiet on weekday evenings',
      description: expect.stringContaining('between 6 PM and 8 PM on weekdays over the last 2 weeks') as string,
      recommendedAction: { value: 25, window: { startTime: '18:00', endTime: '20:00' } },
      // Always for four weeks, however long it looks back: 40 open hours, half of them filled at $48 less 25%.
      potentialRevenue: 720,
    });

    await set('quietCourt', { belowPercent: 0 });
    expect((await found()).filter((o) => o.type === 'LOW_UTILIZATION')).toEqual([]);
  });

  test('each kind has its own limit and switch', async () => {
    const unpaid = async () => (await found()).filter((o) => o.type === 'OUTSTANDING_PAYMENT').length;
    expect(await unpaid()).toBe(3);
    await t.owner.query(`update opportunity_rules set most_at_once = 1 where kind = 'unpaidBalance'`);
    expect(await unpaid()).toBe(1);
    await t.owner.query(`update opportunity_rules set enabled = false where kind = 'unpaidBalance'`);
    expect(await unpaid()).toBe(0);
  });

  test('a mistake in one kind is logged and leaves the others working', async () => {
    await set('quietCourt', { belowPercent: 'ten', belowPercnt: 10 });
    await t.owner.query(`insert into opportunity_rules (kind, most_at_once, raise_again_after_days) values ('weather', 3, 28)`);
    const types = (await found()).map((o) => o.type);
    expect(types).toContain('OUTSTANDING_PAYMENT');
    expect(types).not.toContain('LOW_UTILIZATION');
    expect(t.logs.join()).toMatch(/quietCourt\.belowPercent[\s\S]*belowPercnt[\s\S]*weather: the server has no such kind/);
  });
});
