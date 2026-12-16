import { addDays, nowIn, todayIn, weekdayOf } from '../src/lib/localTime.ts';
import { asOwner, COURT, CUSTOMER, newOwner, startApp, type Harness, type OwnerApi } from './support/harness.ts';

/** What the business decides is data. Changing a row changes what the application does, without a restart. */

const JO = 'jo@riverside.example';

let t: Harness;

beforeAll(async () => {
  t = await startApp();
});
// Also puts back the plans and rules the migration wrote.
beforeEach(() => t.empty());
afterAll(() => t.stop());

test('what the demo supplied is marked as not approved', async () => {
  const { rows } = await t.owner.query(`select name from plans where approved union all select kind from opportunity_rules where approved`);
  expect(rows).toEqual([]);
});

type Terms = { plan?: string; status: string; price?: number; courtsLimit?: number; renewsOn?: string; trialDaysLeft?: number; ended: boolean };
const billing = (owner: OwnerApi) => owner.get<Terms>('/api/billing/subscription');
const changes = async (table = 'subscriptions') => (await t.owner.query<{ actor: string; before: Terms | null; after: Terms }>('select actor, before, after from billing_changes where table_name = $1 order by at', [table])).rows;

describe('the plan of a new facility', () => {
  test('is an approved one, copied when the owner is let in, and the trial starts then', async () => {
    await t.decide(`update plans set name = 'Club', price = 990.50, currency = 'EUR', interval = 'YEAR', trial_days = 30, courts_limit = 1, approved = true`);
    // Signed up 20 days ago, and waited for approval since.
    await t.post('/api/auth/register', newOwner(JO));
    await t.owner.query(`update facilities set created_at = now() - interval '20 days'`);
    expect((await t.owner.query('select * from subscriptions')).rows).toEqual([]);
    const today = todayIn('America/Chicago');
    expect(await t.auth.activate(JO, 'Anna Admin')).toMatchObject({ plan: { name: 'Club', trialEnds: addDays(today, 30) } });

    await t.empty();
    await t.decide(`update plans set name = 'Club', price = 990.50, currency = 'EUR', interval = 'YEAR', trial_days = 30, courts_limit = 1, approved = true`);
    const jo = await asOwner(t, JO);
    expect(await billing(jo)).toMatchObject({ plan: 'Club', status: 'TRIALING', price: 990.5, currency: 'EUR', interval: 'YEAR', courtsLimit: 1, renewsOn: addDays(today, 30), trialDaysLeft: 30, ended: false });
    await jo.post('/api/courts', COURT);
    expect((await jo.try('POST', '/api/courts', { ...COURT, name: 'Court 2' })).json()).toMatchObject({ code: 'PLAN_LIMIT', message: 'Your plan includes 1 court. Upgrade to add more.' });
  });

  test('is none while no plan is approved: no price, no limit and no end', async () => {
    const jo = await asOwner(t, JO);
    expect(await billing(jo)).toEqual({ status: 'NONE', ended: false, courtsUsed: 0, invoices: [] });
    for (const name of ['1', '2', '3', '4', '5']) await jo.post('/api/courts', { ...COURT, name });
    expect(await jo.get('/api/billing/plans')).toEqual([]);
    // Not even by hand.
    await expect(t.decide(`insert into subscriptions (facility_id, plan_id, plan, status, price, currency, renews_on, courts_limit, terms_fixed_at) select f.id, p.id, 'Starter', 'TRIALING', 79, 'USD', current_date + 14, 4, now() from facilities f, plans p`)).rejects.toMatchObject({ constraint: 'subscriptions_plan_approved' });
  });
});

describe('the terms of a facility', () => {
  test('approving, editing or switching off a plan changes nobody: only giving it to them does', async () => {
    const jo = await asOwner(t, JO);
    await t.decide(`update plans set name = 'Club', price = 120, courts_limit = 6, approved = true`);
    await t.jobs.morning();
    expect(await billing(jo)).toMatchObject({ status: 'NONE' });

    t.mails.length = 0;
    expect(await t.billing.assign(JO, 'club', 'ACTIVE', 'Anna Admin')).toMatchObject({ plan: 'Club', price: 120 });
    const agreed = await billing(jo);
    expect(agreed).toMatchObject({ plan: 'Club', status: 'ACTIVE', price: 120, courtsLimit: 6, ended: false });
    // The owner is told, whatever their email settings.
    expect(await t.mailTo(JO)).toMatchObject({ subject: 'Your plan is now Club', text: expect.stringContaining('$120 per month, up to 6 courts. It renews on') as string });

    await t.decide(`update plans set price = 500, courts_limit = 1, for_sign_ups = false, active = false`);
    await t.jobs.morning();
    expect(await billing(jo)).toEqual(agreed);
    await expect(t.billing.assign(JO, 'Club', 'ACTIVE', 'Anna Admin')).rejects.toThrow(/approved and active/);
    expect(await t.billing.assign('nobody@club.example', 'Club', 'ACTIVE', 'Anna Admin')).toBeNull();
  });

  test('every change is written down with who made it, also one made by hand, and cannot be erased', async () => {
    await t.decide(`update plans set approved = true`, [], 'Ben Boss');
    await asOwner(t, JO);
    await t.billing.assign(JO, 'Starter', 'ACTIVE', 'Anna Admin');
    await t.decide(`update subscriptions set price = 60`, [], 'Ben Boss');
    expect(await changes()).toMatchObject([
      { actor: 'Owner approval', before: null, after: { plan: 'Starter', status: 'TRIALING', price: 79 } },
      { actor: 'Anna Admin', before: { status: 'TRIALING' }, after: { status: 'ACTIVE', price: 79 } },
      { actor: 'Ben Boss', before: { price: 79 }, after: { price: 60 } },
    ]);
    expect(await changes('plans')).toMatchObject([{ actor: 'Ben Boss', before: { approved: false }, after: { approved: true } }]);

    for (const change of ['update subscriptions set price = 1', 'update plans set price = 1', 'delete from subscriptions']) await expect(t.owner.query(change)).rejects.toThrow(/Say who changes/);
    for (const change of ['update billing_changes set actor = null', 'delete from billing_changes']) await expect(t.owner.query(change)).rejects.toThrow(/never changed or deleted/);
    // A save that changes nothing is not a change.
    await t.owner.query('update subscriptions set price = price');
    expect(await changes()).toHaveLength(3);
  });

  test('a plan that facilities sign up to cannot be switched off, and one in use cannot be deleted', async () => {
    await t.decide(`update plans set approved = true`);
    await asOwner(t, JO);
    await expect(t.decide(`update plans set active = false`)).rejects.toMatchObject({ code: '23514' });
    await expect(t.decide(`delete from plans`)).rejects.toMatchObject({ constraint: 'subscriptions_plan_id_plans_id_fk' });
    await expect(t.decide(`insert into plans (name, price, currency, trial_days, courts_limit, for_sign_ups) values ('Other', 1, 'USD', 1, 1, true)`)).rejects.toMatchObject({ code: '23505' });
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
    // In any order: the database returns the rows in none.
    for (const problem of ['quietCourt.belowPercent', 'belowPercnt', 'weather: the server has no such kind']) expect(t.logs.join()).toContain(problem);
  });
});
