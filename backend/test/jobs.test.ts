import { addDays, nowIn, todayIn, weekdayOf } from '../src/lib/localTime.ts';
import { asOwner, COURT, CUSTOMER, startApp, type Harness, type OwnerApi } from './support/harness.ts';

/**
 * The jobs that run by themselves. They go by the facility's clock, so these
 * tests move the facility to a zone where it is a suitable time right now.
 */

const JO = 'jo@riverside.example';

let t: Harness;
let jo: OwnerApi;
let court: string;
let customer: string;
let zone: string;

/** A zone where it is now between 9 AM and 5 PM: past the morning, and not near midnight. */
const daytimeZone = () => ['UTC', 'Asia/Tokyo', 'America/Los_Angeles', 'Asia/Dubai', 'America/New_York', 'Pacific/Auckland'].find((z) => Number(nowIn(z).slice(11, 13)) >= 9 && Number(nowIn(z).slice(11, 13)) < 17)!;

beforeAll(async () => {
  t = await startApp();
});
beforeEach(async () => {
  await t.empty();
  jo = await asOwner(t, JO);
  zone = daytimeZone();
  await jo.patch('/api/facility', { timezone: zone });
  court = (await jo.post<{ id: string }>('/api/courts', COURT)).id;
  customer = (await jo.post<{ id: string }>('/api/customers', CUSTOMER)).id;
  t.mails.length = 0;
});
afterAll(() => t.stop());

let n = 0;
type Game = { start: string; hours?: number; total?: number; paid?: number; status?: string; who?: string; cancelledHoursBefore?: number };
async function game({ start, hours = 1, total = 48, paid = 48, status = 'COMPLETED', who = customer, cancelledHoursBefore }: Game) {
  const { rows } = await t.owner.query<{ id: string }>(
    `insert into bookings (facility_id, reference, court_id, customer_id, start_at, end_at, status, price, amount_paid, cancelled_at)
     select facility_id, $1, id, $2, $3::timestamp, $3::timestamp + $4::int * interval '1 hour', $5, $6, $7, ($3::timestamp - $8::int * interval '1 hour') at time zone $9 from courts where id = $10 returning id`,
    [`G-${++n}`, who, start, hours, status, total, paid, cancelledHoursBefore ?? null, zone, court],
  );
  return rows[0]!.id;
}

const list = async (type?: string) => (await jo.get<{ items: { title: string; body: string; type: string; link?: object }[] }>(`/api/notifications${type ? `?type=${type}` : ''}`)).items;
const opportunities = () => jo.get<{ id: string; type: string; title: string; description: string; potentialRevenue: number; recommendedAction: object }[]>('/api/opportunities');
const inMinutes = (minutes: number) => {
  const local = nowIn(zone);
  return new Date(Date.parse(`${local}Z`) + minutes * 60_000).toISOString().slice(0, 16);
};
const today = () => todayIn(zone);

describe('booking reminders', () => {
  test('come once, at the time the owner chose, in the app and by email', async () => {
    const id = await game({ start: inMinutes(45), status: 'CONFIRMED' });
    await game({ start: inMinutes(150), status: 'CONFIRMED' });
    await Promise.all([t.jobs.bookingReminders(), t.jobs.bookingReminders()]);
    await t.jobs.bookingReminders();
    expect(await list()).toMatchObject([{ type: 'BOOKING_REMINDER', title: 'Upcoming: Court 1', link: { kind: 'booking', id } }]);
    expect((await list())[0]!.body).toMatch(/^James Carter is booked for \d+:\d\d [AP]M\. The court should be ready 10 minutes before\.$/);
    expect(t.mails.map((m) => m.subject)).toEqual(['Upcoming: Court 1']);
  });

  test('a booking that is moved is reminded about again; a cancelled one never', async () => {
    const id = await game({ start: inMinutes(45), status: 'CONFIRMED' });
    await game({ start: inMinutes(200), status: 'CANCELLED' });
    await t.jobs.bookingReminders();
    await t.owner.query(`update bookings set start_at = start_at + interval '10 minutes', end_at = end_at + interval '10 minutes' where id = $1`, [id]);
    await t.jobs.bookingReminders();
    expect(await list()).toHaveLength(2);
  });

  test('follow the settings', async () => {
    await game({ start: inMinutes(100), status: 'CONFIRMED' });
    await jo.put('/api/me/notification-preferences', { bookingReminders: false, reminderLeadMinutes: 120 });
    await t.jobs.bookingReminders();
    await jo.put('/api/me/notification-preferences', { bookingReminders: true, push: false, email: false });
    await t.jobs.bookingReminders();
    expect(await list()).toEqual([]);
    // In the app only.
    await jo.put('/api/me/notification-preferences', { push: true });
    await t.jobs.bookingReminders();
    expect(await list()).toHaveLength(1);
    expect(t.mails).toEqual([]);
  });
});

describe('the morning run', () => {
  test('runs once a day for each facility, however many servers try', async () => {
    const runs = await Promise.all([t.jobs.morning(), t.jobs.morning(), t.jobs.morning()]);
    expect(runs.sort()).toEqual([0, 0, 1]);
    expect(await t.jobs.morning()).toBe(0);
    await t.owner.query(`update facilities set daily_jobs_ran_on = daily_jobs_ran_on - 1`);
    expect(await t.jobs.morning()).toBe(1);
  });

  test('waits for the morning, and skips accounts that are not active', async () => {
    const night = ['UTC', 'Asia/Tokyo', 'America/Los_Angeles', 'Asia/Dubai', 'America/New_York', 'Asia/Karachi', 'Pacific/Auckland', 'America/Sao_Paulo', 'Pacific/Honolulu'].find((z) => Number(nowIn(z).slice(11, 13)) < 6);
    if (night) {
      await t.owner.query('update facilities set timezone = $1', [night]);
      expect(await t.jobs.morning()).toBe(0);
    }
    await t.owner.query(`update facilities set timezone = $1`, [zone]);
    await t.owner.query(`update users set status = 'DISABLED'`);
    expect(await t.jobs.morning()).toBe(0);
  });

  test('sums up yesterday and today by email', async () => {
    const yesterday = addDays(today(), -1);
    await game({ start: `${yesterday} 10:00`, total: 48 });
    await game({ start: `${yesterday} 11:00`, total: 50.5, paid: 50.5 });
    await game({ start: `${today()} 08:00`, status: 'CONFIRMED' });
    await t.jobs.morning();
    const mail = t.mails.find((m) => m.subject === 'Your daily summary')!;
    expect(mail.text).toContain('Yesterday: $98.50 from 2 bookings. Today: 1 booking, the first at 8:00 AM.');
  });

  test('points out balances that are still unpaid, once each', async () => {
    await game({ start: `${addDays(today(), -2)} 10:00`, paid: 0 });
    await game({ start: `${addDays(today(), -40)} 10:00`, paid: 0 });
    await t.jobs.morning();
    await t.owner.query(`update facilities set daily_jobs_ran_on = daily_jobs_ran_on - 1`);
    await t.jobs.morning();
    expect((await list('PAYMENT')).map((i) => i.title)).toEqual(['Balance still unpaid']);
    expect((await list('PAYMENT'))[0]!.body).toMatch(/^James Carter has not paid for G-\d+\. Send a reminder or record a payment\.$/);
  });
});

describe('opportunities', () => {
  const run = async () => {
    await t.owner.query(`update facilities set daily_jobs_ran_on = null`);
    await t.jobs.morning();
    return opportunities();
  };
  const old = () => t.owner.query(`update courts set created_at = now() - interval '1 year'`);

  test('an unpaid balance is raised, and paying it closes it', async () => {
    const id = await game({ start: `${addDays(today(), -3)} 10:00`, paid: 8 });
    const [found] = await run();
    expect(found).toMatchObject({ type: 'OUTSTANDING_PAYMENT', title: 'James Carter has an unpaid balance', bookingId: id, customerName: 'James Carter', potentialRevenue: 40, recommendedAction: { type: 'REMIND' } });
    expect((await list('SYSTEM')).map((i) => i.body)).toEqual(['James Carter has an unpaid balance. See the suggested action.']);
    await jo.post('/api/payments', { bookingId: id, amount: 40, method: 'CASH' });
    expect(await opportunities()).toMatchObject([{ status: 'RESOLVED', resolution: { outcome: 'ACTIONED', note: 'Balance paid in full.', by: 'Maria Lopez' } }]);
  });

  test('a quiet weekday afternoon suggests a discount the form can use', async () => {
    await old();
    // Busy mornings, one lonely afternoon.
    for (let i = 1; i <= 28; i++) if (![0, 6].includes(weekdayOf(addDays(today(), -i)))) await game({ start: `${addDays(today(), -i)} 08:00`, hours: 2 });
    const [found] = await run();
    expect(found).toMatchObject({
      type: 'LOW_UTILIZATION',
      title: 'Court 1 is quiet on weekday afternoons',
      description: 'Court 1 averaged 0% utilization between 1 PM and 5 PM on weekdays over the last 4 weeks.',
      recommendedAction: { type: 'DISCOUNT', value: 15, unit: 'PERCENT', window: { weekdays: [1, 2, 3, 4, 5], startTime: '13:00', endTime: '17:00' } },
      // 80 open hours, a fifth of them filled at $48 less 15%.
      potentialRevenue: 653,
    });
  });

  test('evenings that are always full suggest a higher price', async () => {
    await old();
    const weekday = weekdayOf(addDays(today(), -1));
    for (let week = 0; week < 6; week++) await game({ start: `${addDays(today(), -1 - 7 * week)} 18:00`, hours: 4, total: 200, paid: 200 });
    const found = (await run()).find((o) => o.type === 'PRICE_OPPORTUNITY' || o.type === 'FULLY_BOOKED_PERIOD')!;
    expect(found).toMatchObject({ recommendedAction: { type: 'PRICE_INCREASE', value: 10, unit: 'PERCENT', window: { weekdays: [weekday], startTime: '18:00', endTime: '22:00' } }, potentialRevenue: 80 });
    expect(found.type).toBe(weekday === 0 || weekday === 6 ? 'FULLY_BOOKED_PERIOD' : 'PRICE_OPPORTUNITY');
  });

  test('a regular who stopped coming, and one who cancels late', async () => {
    for (let week = 0; week < 4; week++) await game({ start: `${addDays(today(), -25 - 7 * week)} 19:00`, total: 60, paid: 60 });
    const late = (await jo.post<{ id: string }>('/api/customers', { name: 'David Wilson', phone: '5125550140' })).id;
    for (const [i, hours] of [2, 5, 40].entries()) await game({ start: `${addDays(today(), -3 - i)} 10:00`, status: 'CANCELLED', paid: 0, who: late, cancelledHoursBefore: hours });
    const next = await game({ start: `${addDays(today(), 2)} 10:00`, status: 'CONFIRMED', who: late, paid: 0 });
    const found = await run();
    expect(found.find((o) => o.type === 'REPEAT_CUSTOMER')).toMatchObject({
      title: 'James Carter has not booked in 3 weeks',
      description: `They played 4 times in the 8 weeks before their last game on ${addDays(today(), -25)}.`,
      potentialRevenue: 240,
      recommendedAction: { type: 'CONTACT' },
    });
    expect(found.find((o) => o.type === 'CANCELLATION_RISK')).toMatchObject({ title: 'David Wilson may cancel', description: 'They cancelled 2 of their last 3 bookings less than 12 hours before the start.', bookingId: next });
  });

  test('the owner works on them, and one they dismissed is never raised again', async () => {
    await game({ start: `${addDays(today(), -3)} 10:00`, paid: 0 });
    const [found] = await run();
    const url = `/api/opportunities/${found!.id}`;
    expect(await jo.post(`${url}/start`, {}, 200)).toMatchObject({ status: 'IN_PROGRESS' });
    expect(await run()).toHaveLength(1);
    expect((await jo.try('POST', `${url}/dismiss`, {})).json()).toMatchObject({ fieldErrors: { note: "Add a short reason so it isn't raised again." } });
    expect(await jo.post(`${url}/dismiss`, { note: 'A friend' }, 200)).toMatchObject({ status: 'DISMISSED', resolution: { outcome: 'DISMISSED', note: 'A friend' } });
    expect((await jo.try('POST', `${url}/resolve`, {})).status).toBe(409);
    expect(await run()).toHaveLength(1);
    const reopened = await jo.post(`${url}/reopen`, {}, 200);
    expect(reopened).toMatchObject({ status: 'OPEN' });
    expect(reopened).not.toHaveProperty('resolution');
    expect(await jo.get('/api/opportunities?status=DISMISSED,RESOLVED')).toEqual([]);
  });

  test('a new facility is left alone', async () => {
    expect(await run()).toEqual([]);
  });
});
