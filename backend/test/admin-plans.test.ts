import { addDays, nowIn, todayIn } from '../src/lib/localTime.ts';
import { ADMIN, ADMIN_ORIGIN, asAdmin, asOwner, COURT, CUSTOMER, newOwner, startApp, type AdminApi, type Harness, type OwnerApi } from './support/harness.ts';

/** What the Super Admin decides about plans, terms and rules, what owners see of it, and what is written down. */

const JO = 'jo@riverside.example';
/** A zone where it is past the morning and not near midnight, so the daily jobs run now. */
const zone = ['UTC', 'Asia/Tokyo', 'America/Los_Angeles', 'Asia/Dubai', 'America/New_York', 'Pacific/Auckland'].find((z) => Number(nowIn(z).slice(11, 13)) >= 9 && Number(nowIn(z).slice(11, 13)) < 17)!;
const today = () => todayIn(zone);

const PRO = { name: 'Pro', price: 300, currency: 'USD', interval: 'MONTH', intervalCount: 3, trialDays: 10, graceDays: 5, courtsLimit: 8 };

type Plan = typeof PRO & { id: string; active: boolean; approved: boolean; forSignUps: boolean; facilities: number };
type Terms = { plan: string; planId: string; phase: string; price: number; renewsOn: string; lastDay: string; ended: boolean; courtsLimit: number; version: string };
type Entry = { id: string; action: string; adminEmail: string; target: string; targetType: string; targetId: string | null; before: Record<string, unknown> | null; after: Record<string, unknown> | null; details: object | null; at: string };
type Page<T> = { items: T[]; total: number; nextCursor: string | null };
type Rule = { kind: string; enabled: boolean; approved: boolean; mostAtOnce: number; raiseAgainAfterDays: number; settings: Record<string, unknown> };

let t: Harness;
let admin: AdminApi;
let jo: OwnerApi;
let id: string;
let club: string;

beforeAll(async () => {
  t = await startApp({ ADMIN_ORIGIN });
});
beforeEach(async () => {
  await t.empty();
  await t.decide(`update plans set name = 'Club', price = 120, trial_days = 14, grace_days = 7, courts_limit = 6, approved = true`);
  jo = await asOwner(t, JO);
  await jo.patch('/api/facility', { timezone: zone });
  admin = await asAdmin(t);
  id = (await t.owner.query<{ id: string }>('select id from users')).rows[0]!.id;
  club = (await plans())[0]!.id;
  t.mails.length = 0;
});
afterAll(() => t.stop());

const plans = () => admin.get<Plan[]>('/plans');
const plan = async (name: string) => (await plans()).find((p) => p.name === name)!;
const create = async (extra: object = {}) => (await admin.post<{ id: string }>('/plans', { ...PRO, ...extra })).id;
const terms = async () => (await admin.get<{ subscription: Terms | null }>(`/owners/${id}`)).subscription;
/** What the panel sends along with an answer: the terms and the request that were on the screen. */
const shown = async () => {
  const { subscription, request } = await admin.get<{ subscription: Terms | null; request: { at: string } | null }>(`/owners/${id}`);
  return { version: subscription?.version ?? null, requestedAt: request?.at ?? null };
};
const version = async () => (await terms())?.version ?? null;
const own = () => jo.get<Record<string, unknown>>('/api/billing/subscription');
const log = async (query = '') => (await admin.get<Page<Entry>>(`/audit${query}`)).items;
const url = (action: string) => `/owners/${id}/subscription/${action}`;
const renewsIn = (days: number) => t.decide('update subscriptions set renews_on = $1', [addDays(today(), days)]);
const stored = async () => (await t.owner.query<{ row: string }>(`select (to_jsonb(s))::text as row from subscriptions s`)).rows[0]!.row;

describe('giving a plan', () => {
  test('copies its terms, shows them to the owner at once, and answers the open request', async () => {
    const pro = await create();
    await jo.post('/api/billing/requests', { planId: pro });
    expect(await admin.post(url('assign'), { planId: pro, as: 'ACTIVE', ...(await shown()) })).toEqual({ emailSent: true });
    expect(await terms()).toMatchObject({ plan: 'Pro', planId: pro, phase: 'ACTIVE', price: 300, courtsLimit: 8 });
    const seen = await own();
    expect(seen).toMatchObject({ plan: 'Pro', status: 'ACTIVE', price: 300, intervalCount: 3, courtsLimit: 8, ended: false });
    expect(seen.request).toBeUndefined();
    expect((await t.mailTo(JO)).text).toContain('$300 per 3 months');
    expect((await log())[0]).toMatchObject({ action: 'SUBSCRIPTION_ASSIGNED', adminEmail: ADMIN.email, target: JO, targetId: id, before: { plan: 'Club', status: 'TRIALING' }, after: { plan: 'Pro', status: 'ACTIVE', price: 300 } });
  });

  test('as a trial gives the days of that plan', async () => {
    await admin.post(url('assign'), { planId: await create(), as: 'TRIALING', ...(await shown()) });
    expect(await terms()).toMatchObject({ phase: 'TRIAL', renewsOn: addDays(today(), 10), lastDay: addDays(today(), 9) });
  });

  test('is refused for a plan that is switched off, not approved or unknown, and for an owner who was not let in', async () => {
    const before = await stored();
    const off = await create({ active: false });
    const input = { as: 'ACTIVE', ...(await shown()) };
    expect(await admin.refused('POST', url('assign'), { ...input, planId: off })).toMatchObject({ status: 409, code: 'PLAN_NOT_OFFERED' });
    await t.decide('update plans set approved = false where id = $1', [club]);
    expect(await admin.refused('POST', url('assign'), { ...input, planId: club })).toMatchObject({ status: 409, code: 'PLAN_NOT_OFFERED' });
    expect((await admin.refused('POST', url('assign'), { ...input, planId: id })).status).toBe(404);
    expect((await admin.refused('POST', url('assign'), { planId: club, as: 'FREE', version: null, requestedAt: null })).status).toBe(422);
    await t.post('/api/auth/register', newOwner('sam@lakeside.example'));
    const sam = (await t.owner.query<{ id: string }>(`select id from users where email like 'sam@%'`)).rows[0]!.id;
    const on = await create({ name: 'Max' });
    expect(await admin.refused('POST', `/owners/${sam}/subscription/assign`, { planId: on, as: 'ACTIVE', version: null, requestedAt: null })).toMatchObject({ status: 409, code: 'OWNER_STATUS' });
    expect(await stored()).toBe(before);
    expect((await log()).filter((e) => e.action.startsWith('SUBSCRIPTION'))).toEqual([]);
  });
});

describe('renewing', () => {
  beforeEach(async () => {
    await admin.post(url('assign'), { planId: club, as: 'ACTIVE', ...(await shown()) });
  });

  test('adds one period from the old date, and a second click adds nothing', async () => {
    await renewsIn(3);
    const seen = await shown();
    const both = await Promise.all([admin.refused('POST', url('renew'), seen), admin.refused('POST', url('renew'), seen)]);
    expect(both.map((r) => [r.status, r.code]).sort()).toEqual([[200, undefined], [409, 'CHANGED']]);
    const { rows } = await t.owner.query<{ day: string }>(`select ($1::date + interval '1 month')::date::text as day`, [addDays(today(), 3)]);
    expect(await terms()).toMatchObject({ phase: 'ACTIVE', renewsOn: rows[0]!.day, price: 120 });
    expect((await log()).filter((e) => e.action === 'SUBSCRIPTION_RENEWED')).toHaveLength(1);
  });

  test('keeps the agreed terms after the plan was edited and switched off', async () => {
    await admin.put(`/plans/${club}`, { ...PRO, name: 'Club 2', price: 999, courtsLimit: 1 });
    await admin.put('/plans/for-new-owners', { planId: null });
    await admin.post(`/plans/${club}/deactivate`);
    await admin.post(url('renew'), { ...(await shown()) });
    expect(await terms()).toMatchObject({ plan: 'Club', price: 120, courtsLimit: 6 });
    expect(await own()).toMatchObject({ plan: 'Club', price: 120, courtsLimit: 6, interval: 'MONTH', intervalCount: 1 });
  });

  test('brings back a plan that had ended, from today', async () => {
    await renewsIn(-8);
    expect(await terms()).toMatchObject({ phase: 'EXPIRED', ended: true });
    expect((await jo.try('POST', '/api/courts', COURT)).status).toBe(403);
    await admin.post(url('renew'), { ...(await shown()) });
    expect(await terms()).toMatchObject({ phase: 'ACTIVE', ended: false });
    await jo.post('/api/courts', COURT);
  });
});

describe('cancelling', () => {
  test('keeps everything working through the day that was agreed, then ends without days of grace and loses nothing', async () => {
    await admin.post(url('assign'), { planId: club, as: 'ACTIVE', ...(await shown()) });
    await renewsIn(5);
    const before = JSON.parse(await stored()) as Record<string, unknown>;
    t.mails.length = 0;
    await admin.post(url('cancel'), { version: await version(), reason: 'Closing the venue' });
    expect(await terms()).toMatchObject({ phase: 'CANCELLED', ended: false, renewsOn: addDays(today(), 5), lastDay: addDays(today(), 4) });
    const after = JSON.parse(await stored()) as Record<string, unknown>;
    expect({ ...after, updated_at: null }).toEqual({ ...before, status: 'CANCELLED', updated_at: null });
    expect((await own()).status).toBe('CANCELLED');
    await jo.post('/api/courts', COURT);
    const mail = await t.mailTo(JO);
    expect(mail.subject).toContain('cancelled');
    expect(mail.text).not.toContain('Closing the venue');
    expect((await log())[0]).toMatchObject({ action: 'SUBSCRIPTION_CANCELLED', before: { status: 'ACTIVE' }, after: { status: 'CANCELLED' }, details: { reason: 'Closing the venue' } });

    await renewsIn(0);
    expect((await jo.try('POST', '/api/courts', { ...COURT, name: 'Court 2' })).status).toBe(403);
    expect(await jo.get<object[]>('/api/courts')).toHaveLength(1);
    // And it can go on again.
    await admin.post(url('renew'), { ...(await shown()) });
    expect(await terms()).toMatchObject({ phase: 'ACTIVE', ended: false });
  });

  test('works for a trial, not twice, and not without a plan', async () => {
    await admin.post(url('cancel'), { version: await version() });
    expect(await admin.refused('POST', url('cancel'), { version: await version() })).toMatchObject({ status: 409, code: 'NOTHING_TO_CANCEL' });
    await t.decide('delete from subscriptions');
    for (const action of ['cancel', 'renew']) expect([action, (await admin.refused('POST', url(action), { version: null, requestedAt: null })).status]).toEqual([action, 409]);
  });

  test('tells the truth in the daily notices: none about a renewal', async () => {
    await admin.post(url('assign'), { planId: club, as: 'ACTIVE', ...(await shown()) });
    await renewsIn(3);
    await admin.post(url('cancel'), { version: await version() });
    await t.settle();
    t.mails.length = 0;
    await t.owner.query('update facilities set daily_jobs_ran_on = null');
    await t.jobs.morning();
    expect(t.mails.filter((m) => /renewal|trial/i.test(m.subject))).toEqual([]);
  });
});

describe('renewal requests', () => {
  type Asked = { id: string; owner: { id: string; email: string; name: string }; facilityName: string; plan: string | null; phase: string; renewsOn: string | null; requestedPlan: string | null; requestedBy: string; requestedAt: string; answeredAt: string | null };
  const requests = (query = '') => admin.get<Page<Asked>>(`/renewal-requests${query}`);
  const ask = (planId: string | null = null) => jo.post('/api/billing/requests', { planId });

  test('show who asks, for what, since when, and what they have now', async () => {
    const pro = await create();
    expect(await requests()).toMatchObject({ items: [], total: 0 });
    await ask(pro);
    const { items } = await requests();
    expect(items).toEqual([
      expect.objectContaining({ owner: { id, name: 'Maria Lopez', email: JO, status: 'ACTIVE' }, facilityName: 'Riverside Padel', plan: 'Club', phase: 'TRIAL', renewsOn: (await terms())!.renewsOn, requestedPlan: 'Pro', requestedBy: 'Maria Lopez', answeredAt: null }),
    ]);
    // Asking again replaces the request. There is never a second open one.
    await ask();
    expect((await requests()).items).toMatchObject([{ id: items[0]!.id, requestedPlan: null }]);
    expect(await requests('?q=riverside')).toMatchObject({ total: 1 });
    expect(await requests('?q=nobody')).toMatchObject({ total: 0 });
    expect((await admin.refused('GET', '/renewal-requests?status=NOPE')).status).toBe(422);
  });

  test('for the plan they have are requests to renew, also when the web app sends its id', async () => {
    await ask(club);
    expect((await requests()).items).toMatchObject([{ plan: 'Club', requestedPlan: null }]);
    expect(await admin.get(`/owners/${id}`)).toMatchObject({ request: { plan: null, planId: null, by: 'Maria Lopez' } });
    expect((await admin.get<Page<object>>('/owners?requested=true')).items).toMatchObject([{ requestedPlan: null }]);
  });

  test('are answered once, by renewing, and the audit log says which request it was', async () => {
    await ask(club);
    const seen = await shown();
    const both = await Promise.all([admin.refused('POST', url('renew'), seen), admin.refused('POST', url('renew'), seen)]);
    expect(both.map((r) => [r.status, r.code]).sort()).toEqual([[200, undefined], [409, 'CHANGED']]);
    expect(await requests()).toMatchObject({ total: 0 });
    expect((await requests('?status=ANSWERED')).items).toMatchObject([{ requestedAt: seen.requestedAt, answeredAt: expect.any(String) as string }]);
    expect((await own()).request).toBeUndefined();
    const entries = await log('?action=SUBSCRIPTION_RENEWED');
    expect(entries).toMatchObject([{ targetId: id, details: { request: { plan: null, by: 'Maria Lopez', at: seen.requestedAt } } }]);
    // A change without a request says nothing about one.
    await admin.post(url('renew'), await shown());
    expect((await log('?action=SUBSCRIPTION_RENEWED'))[0]!.details).toBeNull();
  });

  test('are answered by giving the plan, and keep its name', async () => {
    const pro = await create();
    await ask(pro);
    await admin.post(url('assign'), { planId: pro, as: 'ACTIVE', ...(await shown()) });
    expect((await requests('?status=ANSWERED')).items).toMatchObject([{ plan: 'Pro', requestedPlan: 'Pro' }]);
    expect((await log())[0]).toMatchObject({ action: 'SUBSCRIPTION_ASSIGNED', details: { planId: pro, as: 'ACTIVE', request: { plan: 'Pro' } } });
  });

  test('are not answered unseen: one that is new or different since stops the answer, and stays open', async () => {
    const pro = await create();
    const none = await shown();
    await ask();
    const before = await stored();
    for (const action of ['renew', 'assign']) expect([action, await admin.refused('POST', url(action), { planId: club, as: 'ACTIVE', ...none })]).toMatchObject([action, { status: 409, code: 'CHANGED' }]);
    const first = await shown();
    await ask(pro);
    expect(await admin.refused('POST', url('renew'), first)).toMatchObject({ status: 409, code: 'CHANGED', message: expect.stringContaining('request') as string });
    expect(await stored()).toBe(before);
    expect((await requests()).items).toMatchObject([{ requestedPlan: 'Pro' }]);
    expect((await admin.refused('POST', url('renew'), { version: first.version })).status).toBe(422);
  });

  test('are never swallowed when the owner asks again at the very moment of the answer', async () => {
    const pro = await create();
    for (let i = 0; i < 8; i++) {
      await t.owner.query('truncate rate_limits');
      await ask();
      const seen = await shown();
      const [answer] = await Promise.all([admin.refused('POST', url('renew'), seen), ask(pro)]);
      expect([200, 409]).toContain(answer.status);
      expect((await requests()).items).toMatchObject([{ requestedPlan: 'Pro' }]);
      await admin.post(url('renew'), await shown());
    }
  });

  test('stay open when the subscription is cancelled, and are closed by the commands too', async () => {
    await ask();
    await admin.post(url('cancel'), { version: await version() });
    expect(await requests()).toMatchObject({ total: 1 });
    await t.billing.renew(JO, 'Anna Admin');
    expect(await requests()).toMatchObject({ total: 0 });
    expect(await requests('?status=ANSWERED')).toMatchObject({ total: 1 });
  });
});

test('the history shows every change, by whom, and never the card', async () => {
  await t.decide(`update subscriptions set card_brand = 'Visa', card_last4 = '4242', card_expires = '08/29'`);
  await admin.post(url('assign'), { planId: await create(), as: 'ACTIVE', ...(await shown()) });
  await admin.post(url('cancel'), { version: await version() });
  const history = await admin.get<Page<{ actor: string; before: object | null; after: object | null }>>(url('history'));
  const me = `Super Admin (${ADMIN.email})`;
  expect(history.items.slice(0, 3)).toMatchObject([
    { actor: me, before: { plan: 'Pro', status: 'ACTIVE' }, after: { plan: 'Pro', status: 'CANCELLED' } },
    { actor: me, before: { plan: 'Club', status: 'TRIALING' }, after: { plan: 'Pro', status: 'ACTIVE', price: 300, intervalCount: 3, graceDays: 5, courtsLimit: 8 } },
    { actor: 'Anna Admin' },
  ]);
  expect(history.items.at(-1)!.before).toBeNull();
  expect(JSON.stringify(history)).not.toMatch(/4242|Visa|card|08\/29/i);
});

describe('plans', () => {
  test('are made approved, offered to owners when active, and edited without touching anybody’s terms', async () => {
    const pro = await create();
    expect(await plan('Pro')).toEqual({ ...PRO, id: pro, active: true, approved: true, forSignUps: false, facilities: 0 });
    expect((await plan('Club')).facilities).toBe(1);
    expect((await jo.get<Plan[]>('/api/billing/plans')).map((p) => p.name)).toEqual(['Club', 'Pro']);
    const before = await stored();
    await admin.put(`/plans/${club}`, { ...PRO, name: 'Club', price: 150.5, courtsLimit: 2 });
    expect((await jo.get<Plan[]>('/api/billing/plans'))[0]).toMatchObject({ name: 'Club', price: 150.5, courtsLimit: 2 });
    expect(await stored()).toBe(before);
    expect((await log()).map((e) => [e.action, e.target])).toEqual([['PLAN_EDITED', 'Club'], ['PLAN_CREATED', 'Pro']]);
    expect((await log())[0]).toMatchObject({ before: { price: 120, courtsLimit: 6 }, after: { price: 150.5, courtsLimit: 2 } });
  });

  test('refuse values that make no sense, and a name that is taken', async () => {
    for (const [field, value] of [['name', ' '], ['price', -1], ['price', '300'], ['currency', 'ABCD'], ['interval', 'WEEK'], ['intervalCount', 0], ['trialDays', 366], ['graceDays', 1.5], ['courtsLimit', 0]] as const) {
      const refused = await admin.refused('POST', '/plans', { ...PRO, [field]: value });
      expect([field, value, refused.status, Object.keys(refused.fieldErrors ?? {})]).toEqual([field, value, 422, [field]]);
    }
    expect(await admin.refused('POST', '/plans', { ...PRO, name: 'cLUB' })).toMatchObject({ status: 422, fieldErrors: { name: 'Another plan already has this name.' } });
    const two = await Promise.all([admin.refused('POST', '/plans', PRO), admin.refused('POST', '/plans', PRO)]);
    expect(two.map((r) => r.status).sort()).toEqual([201, 422]);
    expect((await admin.refused('PUT', `/plans/${club}`, PRO)).status).toBe(422);
  });

  test('switched off are offered to nobody new, and the one for new owners cannot be', async () => {
    const pro = await create();
    expect(await admin.refused('POST', `/plans/${club}/deactivate`)).toMatchObject({ status: 409, code: 'PLAN_FOR_NEW_OWNERS' });
    await admin.put('/plans/for-new-owners', { planId: pro });
    await admin.post(`/plans/${club}/deactivate`);
    expect((await jo.get<Plan[]>('/api/billing/plans')).map((p) => p.name)).toEqual(['Pro']);
    expect(await own()).toMatchObject({ plan: 'Club', price: 120 });
    expect(await admin.refused('PUT', '/plans/for-new-owners', { planId: club })).toMatchObject({ status: 409, code: 'PLAN_NOT_OFFERED' });
    await admin.post(`/plans/${club}/activate`);
    expect((await admin.refused('POST', `/plans/${club}/activate`)).status).toBe(409);
    expect((await log()).map((e) => e.action)).toEqual(['PLAN_ACTIVATED', 'PLAN_DEACTIVATED', 'PLAN_FOR_NEW_OWNERS', 'PLAN_CREATED']);

    // The next owner who is let in starts on the new choice.
    await t.post('/api/auth/register', newOwner('sam@lakeside.example'));
    await t.post('/api/auth/verify-email', { token: await t.linkTo('sam@lakeside.example') });
    const sam = (await t.owner.query<{ id: string }>(`select id from users where email like 'sam@%'`)).rows[0]!.id;
    await admin.post(`/owners/${sam}/approve`);
    expect(await admin.get(`/owners/${sam}`)).toMatchObject({ subscription: { plan: 'Pro', phase: 'TRIAL' } });
  });

  test('that came with the demo are offered only after they are approved, and editing does not approve them', async () => {
    await t.decide('update plans set approved = false');
    await admin.put(`/plans/${club}`, { ...PRO, name: 'Club' });
    expect((await plan('Club')).approved).toBe(false);
    expect(await jo.get('/api/billing/plans')).toEqual([]);
    await admin.post(`/plans/${club}/approve`);
    expect(await jo.get<object[]>('/api/billing/plans')).toHaveLength(1);
    expect((await admin.refused('POST', `/plans/${club}/approve`)).status).toBe(409);
  });
});

describe('opportunity rules', () => {
  const rule = async (kind: string) => (await admin.get<Rule[]>('/opportunity-rules')).find((r) => r.kind === kind)!;
  const body = ({ enabled, mostAtOnce, raiseAgainAfterDays, settings }: Rule) => ({ enabled, mostAtOnce, raiseAgainAfterDays, settings });

  test('are saved, approved by saving, and used by the next daily check', async () => {
    const court = (await jo.post<{ id: string }>('/api/courts', COURT)).id;
    const customer = (await jo.post<{ id: string }>('/api/customers', CUSTOMER)).id;
    const { id: booking } = await jo.post<{ id: string }>('/api/bookings', { courtId: court, customerId: customer, startAt: `${addDays(today(), 1)}T10:00:00`, endAt: `${addDays(today(), 1)}T11:00:00` });
    await t.owner.query(`update bookings set start_at = start_at - interval '4 days', end_at = end_at - interval '4 days', status = 'COMPLETED' where id = $1`, [booking]);
    const found = async () => {
      await t.owner.query('update facilities set daily_jobs_ran_on = null');
      await t.jobs.morning();
      return (await jo.get<{ type: string }[]>('/api/opportunities')).map((o) => o.type);
    };
    const unpaid = await rule('unpaidBalance');
    expect(unpaid.approved).toBe(false);
    await admin.put('/opportunity-rules/unpaidBalance', { ...body(unpaid), enabled: false });
    expect(await rule('unpaidBalance')).toMatchObject({ enabled: false, approved: true });
    expect(await found()).not.toContain('OUTSTANDING_PAYMENT');
    await admin.put('/opportunity-rules/unpaidBalance', body(unpaid));
    expect(await found()).toContain('OUTSTANDING_PAYMENT');
    expect((await log())[1]).toMatchObject({ action: 'OPPORTUNITY_RULE_CHANGED', target: 'unpaidBalance', before: { enabled: true, approved: false }, after: { enabled: false, approved: true } });
  });

  test('refuse what the check could not use, and leave the rule as it was', async () => {
    const quiet = await rule('quietCourt');
    const regular = await rule('lapsedRegular');
    for (const [kind, change, field] of [
      ['quietCourt', { settings: { ...quiet.settings, belowPercent: 101 } }, 'belowPercent'],
      ['quietCourt', { settings: { ...quiet.settings, periods: { morning: { from: '12:00', to: '08:00' } } } }, 'periods.morning.to'],
      ['quietCourt', { settings: { ...quiet.settings, extra: 1 } }, 'settings'],
      ['quietCourt', { mostAtOnce: 0 }, 'mostAtOnce'],
      ['lapsedRegular', { settings: { ...regular.settings, absentDays: 90 } }, 'goneAfterDays'],
    ] as const) {
      const refused = await admin.refused('PUT', `/opportunity-rules/${kind}`, { ...body(kind === 'quietCourt' ? quiet : regular), ...change });
      expect([kind, field, refused.status, Object.keys(refused.fieldErrors ?? {})]).toEqual([kind, field, 422, [field]]);
    }
    for (const kind of ['nope', 'constructor', '__proto__']) expect([kind, (await admin.refused('PUT', `/opportunity-rules/${kind}`, body(quiet))).status]).toEqual([kind, 404]);
    expect(await rule('quietCourt')).toEqual(quiet);
    expect(await log()).toEqual([]);
  });
});

describe('the audit log', () => {
  test('is found by action, text, owner and date, in pages, newest first', async () => {
    await admin.post(`/owners/${id}/suspend`);
    await admin.post(`/owners/${id}/reactivate`);
    await create();
    await admin.post(url('cancel'), { version: await version() });
    expect((await log()).map((e) => e.action)).toEqual(['SUBSCRIPTION_CANCELLED', 'PLAN_CREATED', 'OWNER_REACTIVATED', 'OWNER_SUSPENDED']);
    expect((await log('?action=OWNER_SUSPENDED')).map((e) => e.target)).toEqual([JO]);
    expect((await log('?q=pro')).map((e) => e.action)).toEqual(['PLAN_CREATED']);
    expect((await log(`?targetId=${id}`)).map((e) => e.action)).toEqual(['SUBSCRIPTION_CANCELLED', 'OWNER_REACTIVATED', 'OWNER_SUSPENDED']);
    expect(await log('?to=2026-01-01T00:00:00Z')).toEqual([]);
    const first = await admin.get<Page<Entry>>('/audit?limit=3');
    expect([first.items.length, first.total]).toEqual([3, 4]);
    expect((await log(`?limit=3&cursor=${first.nextCursor}`)).map((e) => e.action)).toEqual(['OWNER_SUSPENDED']);
    expect((await admin.refused('GET', '/audit?action=NOPE')).status).toBe(422);
  });

  test('cannot be changed by the server, by the owner of the tables, or over the API, and owners cannot see it', async () => {
    await admin.post(`/owners/${id}/suspend`);
    await admin.post(`/owners/${id}/reactivate`);
    const before = await log();
    for (const change of [`update admin_audit_log set action = 'X'`, 'delete from admin_audit_log']) {
      await expect(t.db.$client.query(change), change).rejects.toThrow();
      await expect(t.owner.query(change), change).rejects.toThrow();
    }
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) expect([method, (await admin.refused(method, '/audit')).status, (await admin.refused(method, `/audit/${before[0]!.id}`)).status]).toEqual([method, 404, 404]);
    expect(await log()).toEqual(before);
    expect(t.routes.filter((r) => /audit|admin/i.test(r))).toEqual([]);
  });

  test('has one entry for every action of the panel that changes something', async () => {
    const sam = 'sam@lakeside.example';
    await t.post('/api/auth/register', newOwner(sam));
    const other = (await t.owner.query<{ id: string }>('select id from users where email = $1', [sam])).rows[0]!.id;
    const pro = await create();
    await t.decide('update plans set approved = false where id = $1', [club]);
    const quiet = (await admin.get<Rule[]>('/opportunity-rules')).find((r) => r.kind === 'quietCourt')!;
    const password = { currentPassword: ADMIN.password, newPassword: 'another-long-5678', confirmPassword: 'another-long-5678' };
    const steps: [route: string, path: string, action: string, body?: () => Promise<object>][] = [
      ['POST /owners/:id/reject', `/owners/${other}/reject`, 'OWNER_REJECTED'],
      ['POST /owners/:id/approve', `/owners/${other}/approve`, 'OWNER_APPROVED'],
      ['POST /owners/:id/suspend', `/owners/${other}/suspend`, 'OWNER_SUSPENDED'],
      ['POST /owners/:id/reactivate', `/owners/${other}/reactivate`, 'OWNER_REACTIVATED'],
      ['POST /owners/:id/subscription/assign', url('assign'), 'SUBSCRIPTION_ASSIGNED', async () => ({ planId: pro, as: 'ACTIVE', ...(await shown()) })],
      ['POST /owners/:id/subscription/renew', url('renew'), 'SUBSCRIPTION_RENEWED', shown],
      ['POST /owners/:id/subscription/cancel', url('cancel'), 'SUBSCRIPTION_CANCELLED', shown],
      ['POST /plans', '/plans', 'PLAN_CREATED', () => Promise.resolve({ ...PRO, name: 'Max' })],
      ['PUT /plans/:id', `/plans/${pro}`, 'PLAN_EDITED', () => Promise.resolve({ ...PRO, price: 1 })],
      ['POST /plans/:id/approve', `/plans/${club}/approve`, 'PLAN_APPROVED'],
      ['POST /plans/:id/deactivate', `/plans/${pro}/deactivate`, 'PLAN_DEACTIVATED'],
      ['POST /plans/:id/activate', `/plans/${pro}/activate`, 'PLAN_ACTIVATED'],
      ['PUT /plans/for-new-owners', '/plans/for-new-owners', 'PLAN_FOR_NEW_OWNERS', () => Promise.resolve({ planId: null })],
      ['PUT /opportunity-rules/:kind', '/opportunity-rules/quietCourt', 'OPPORTUNITY_RULE_CHANGED', () => Promise.resolve(quiet)],
      ['POST /me/password', '/me/password', 'PASSWORD_CHANGED', () => Promise.resolve(password)],
    ];
    // Read from the app, so a new action is missing here until it is added, and then it has to have an entry.
    expect(steps.map(([route]) => route).sort()).toEqual(t.adminRoutes.filter((r) => !r.startsWith('GET ') && !r.includes('/auth/')).sort());
    const entries = async () => (await t.owner.query<{ action: string; admin_email: string }>('select action, admin_email from admin_audit_log order by at')).rows;
    for (const [route, path, action, body] of steps) {
      const before = (await entries()).length;
      const { status } = await admin.refused(route.split(' ')[0]!, path, await body?.());
      expect([route, status < 300]).toEqual([route, true]);
      expect([route, (await entries()).slice(before)]).toEqual([route, [{ action, admin_email: ADMIN.email }]]);
    }
  });

  test('a change that fails leaves no entry, and an entry that fails leaves no change', async () => {
    const before = await stored();
    await t.owner.query(`alter table admin_audit_log add constraint never check (action = 'x') not valid`);
    try {
      expect((await admin.refused('POST', url('cancel'), { version: await version() })).status).toBe(500);
      expect((await admin.refused('POST', `/owners/${id}/suspend`)).status).toBe(500);
      expect((await admin.refused('POST', '/plans', PRO)).status).toBe(500);
    } finally {
      await t.owner.query('alter table admin_audit_log drop constraint never');
    }
    expect(await stored()).toBe(before);
    expect(await plan('Pro')).toBeUndefined();
    expect(await own()).toMatchObject({ status: 'TRIALING' });
    expect(await log()).toEqual([]);
  });
});
