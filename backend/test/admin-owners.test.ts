import { ADMIN, ADMIN_ORIGIN, asAdmin, asOwner, COURT, createVerifiedOwner, CUSTOMER, fromPanel, newOwner, PASSWORD, signIn, startApp, type AdminApi, type Harness } from './support/harness.ts';

/** What the Super Admin sees of owners, and letting them in or keeping them out. */

const JO = 'jo@riverside.example';
const SAM = 'sam@lakeside.example';

type Row = { id: string; email: string; name: string; status: string; approval: string; phase: string; ended: boolean; plan: string | null; renewsOn: string | null; lastDay: string | null; emailConfirmed: boolean; facilityName: string; requestedAt: string | null };
type Page = { items: Row[]; total: number; nextCursor?: string | null };
type Details = Row & { facility: object; courtsUsed: number; subscription: (Record<string, unknown> & { version: string }) | null; request: object | null };
type Dashboard = { owners: Record<string, number>; subscriptions: Record<string, number>; waiting: Record<string, number> };

let t: Harness;
let admin: AdminApi;
beforeAll(async () => {
  t = await startApp({ ADMIN_ORIGIN });
});
beforeEach(async () => {
  await t.empty();
  await t.decide(`update plans set name = 'Club', price = 120, trial_days = 14, courts_limit = 6, approved = true`);
  admin = await asAdmin(t);
});
afterAll(() => t.stop());

/** Signs up and confirms the email. Nobody has approved it. */
async function signUp(email: string, extra: object = {}) {
  expect((await t.post('/api/auth/register', { ...newOwner(email), ...extra })).status).toBe(202);
  expect((await t.post('/api/auth/verify-email', { token: await t.linkTo(email) })).status).toBe(200);
  await t.settle();
  await t.owner.query('truncate rate_limits');
  t.mails.length = 0;
  return idOf(email);
}
const idOf = async (email: string) => (await t.owner.query<{ id: string }>('select id from users where email = $1', [email])).rows[0]!.id;
const list = (query = '') => admin.get<Page>(`/owners${query}`);
const emails = async (query: string) => (await list(query)).items.map((o) => o.email);
const details = (id: string) => admin.get<Details>(`/owners/${id}`);
const audit = async () => (await t.owner.query<{ action: string; admin_email: string; target: string; target_id: string; before: object; after: object; details: object | null }>('select * from admin_audit_log order by at')).rows;
const termsRow = async () => (await t.owner.query<{ row: string }>('select s::text as row from subscriptions s')).rows;

describe('approving', () => {
  test('lets the owner in, starts the trial that day and not before, and emails the link for a password', async () => {
    const id = await signUp(JO);
    // Waiting for weeks costs nothing: there is no trial yet.
    await t.owner.query(`update users set created_at = now() - interval '40 days'`);
    expect(await termsRow()).toEqual([]);
    expect(await details(id)).toMatchObject({ status: 'PENDING', approval: 'PENDING', emailConfirmed: true, subscription: null });

    expect(await admin.post(`/owners/${id}/approve`)).toEqual({ emailSent: true });
    const { rows } = await t.owner.query<{ left: number }>(`select (s.renews_on - (now() at time zone f.timezone)::date)::int as left from subscriptions s join facilities f on f.id = s.facility_id`);
    expect(rows).toEqual([{ left: 14 }]);
    expect(await details(id)).toMatchObject({ status: 'ACTIVE', approval: 'APPROVED', subscription: { phase: 'TRIAL', plan: 'Club', price: 120, courtsLimit: 6, ended: false } });

    expect((await t.post('/api/auth/reset-password', { token: await t.linkTo(JO), password: PASSWORD })).status).toBe(204);
    const me = await t.get('/api/billing/subscription', await signIn(t, JO));
    expect(me.json()).toMatchObject({ status: 'TRIALING', plan: 'Club', trialDaysLeft: 14 });

    expect(await audit()).toMatchObject([{ action: 'OWNER_APPROVED', admin_email: ADMIN.email, target: JO, target_id: id, before: { status: 'PENDING' }, after: { status: 'ACTIVE', plan: 'Club' } }]);
    // The terms name who gave them, as they do for the commands.
    expect((await t.owner.query(`select actor from billing_changes where table_name = 'subscriptions'`)).rows).toEqual([{ actor: `Super Admin (${ADMIN.email})` }]);
  });

  test('twice at the same moment happens once', async () => {
    const id = await signUp(JO);
    const both = await Promise.all([admin.refused('POST', `/owners/${id}/approve`), admin.refused('POST', `/owners/${id}/approve`)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await audit()).toHaveLength(1);
    expect((await t.owner.query(`select 1 from billing_changes where table_name = 'subscriptions'`)).rows).toHaveLength(1);
    expect(t.mails.filter((m) => m.to === JO)).toHaveLength(1);
  });

  test('without an approved plan for new owners it works, with no trial', async () => {
    await t.decide('update plans set approved = false');
    const id = await signUp(JO);
    await admin.post(`/owners/${id}/approve`);
    expect(await details(id)).toMatchObject({ status: 'ACTIVE', subscription: null });
  });
});

describe('rejecting', () => {
  test('keeps the owner out, tells them so without the reason, and keeps the reason for the record', async () => {
    const id = await signUp(JO);
    expect(await admin.post(`/owners/${id}/reject`, { reason: 'Not a sports venue' })).toEqual({ emailSent: true });
    expect(await details(id)).toMatchObject({ status: 'REJECTED', approval: 'REJECTED', subscription: null });
    const mail = await t.mailTo(JO);
    expect(mail.text).not.toContain('Not a sports venue');
    expect(mail.text).not.toContain('token=');
    expect(await audit()).toMatchObject([{ action: 'OWNER_REJECTED', target: JO, before: { status: 'PENDING' }, after: { status: 'REJECTED' }, details: { reason: 'Not a sports venue' } }]);
    expect(await termsRow()).toEqual([]);

    // Asking for a new password, or signing up again, opens nothing.
    await t.post('/api/auth/forgot-password', { email: JO });
    await t.post('/api/auth/register', newOwner(JO));
    await t.settle();
    expect(t.mails.filter((m) => m.to === JO).map((m) => m.text).join()).not.toContain('token=');
    expect((await t.post('/api/auth/sign-in', { email: JO, password: PASSWORD })).status).toBe(401);
  });

  test('can be put right by approving later, and the trial starts then', async () => {
    const id = await signUp(JO);
    await admin.post(`/owners/${id}/reject`);
    await admin.post(`/owners/${id}/approve`);
    expect(await details(id)).toMatchObject({ status: 'ACTIVE', subscription: { phase: 'TRIAL' } });
    expect((await audit()).map((e) => e.action)).toEqual(['OWNER_REJECTED', 'OWNER_APPROVED']);
  });
});

describe('suspending', () => {
  test('ends every session and keeps the owner out, and changes nothing else', async () => {
    const jo = await asOwner(t, JO);
    const second = await signIn(t, JO);
    const court = await jo.post<{ id: string }>('/api/courts', COURT);
    await jo.post('/api/customers', CUSTOMER);
    const id = await idOf(JO);
    const before = await termsRow();

    await admin.post(`/owners/${id}/suspend`, { reason: 'Asked us to' });
    for (const cookie of [jo.cookie, second]) expect((await t.get('/api/me', cookie)).status).toBe(401);
    expect((await t.owner.query('select 1 from sessions')).rows).toEqual([]);
    const refused = await t.post('/api/auth/sign-in', { email: JO, password: PASSWORD });
    expect(refused.status).not.toBe(204);
    expect(refused.cookies.filter((c) => c.value)).toEqual([]);
    expect(await details(id)).toMatchObject({ status: 'DISABLED', approval: 'APPROVED', subscription: { phase: 'TRIAL' } });
    expect(await termsRow()).toEqual(before);

    await admin.post(`/owners/${id}/reactivate`);
    const cookie = await signIn(t, JO);
    expect((await t.get('/api/courts', cookie)).json()).toMatchObject([{ id: court.id, name: 'Court 1' }]);
    expect((await t.get('/api/customers', cookie)).body).toContain(CUSTOMER.name);
    expect(await termsRow()).toEqual(before);
    expect(await audit()).toMatchObject([
      { action: 'OWNER_SUSPENDED', before: { status: 'ACTIVE' }, after: { status: 'DISABLED' }, details: { reason: 'Asked us to' } },
      { action: 'OWNER_REACTIVATED', before: { status: 'DISABLED' }, after: { status: 'ACTIVE' }, details: null },
    ]);
  });

  test('every decision is refused for an owner in the wrong state, and leaves no entry', async () => {
    const waiting = await signUp(SAM);
    await createVerifiedOwner(t, JO);
    const active = await idOf(JO);
    for (const [id, action] of [[waiting, 'suspend'], [waiting, 'reactivate'], [active, 'approve'], [active, 'reject'], [active, 'reactivate']] as const) {
      expect([action, await admin.refused('POST', `/owners/${id}/${action}`)]).toMatchObject([action, { status: 409, code: 'OWNER_STATUS' }]);
    }
    for (const action of ['approve', 'reject', 'suspend', 'reactivate']) {
      expect((await admin.refused('POST', `/owners/00000000-0000-4000-8000-000000000000/${action}`)).status).toBe(404);
      expect((await admin.refused('POST', `/owners/not-an-id/${action}`)).status).toBe(404);
    }
    expect(await audit()).toEqual([]);
  });
});

describe('finding owners', () => {
  beforeEach(async () => {
    await createVerifiedOwner(t, JO);
    await signUp(SAM, { name: 'Sam Reed', facilityName: '100% Lakeside_Courts', city: 'Dallas' });
    await signUp('kim@hill.example', { name: 'Kim Hill', facilityName: 'Hill Tennis' });
    await admin.post(`/owners/${await idOf('kim@hill.example')}/reject`);
    await t.owner.query(`update users set created_at = '2026-03-10T12:00:00Z' where email = $1`, [SAM]);
  });

  test('by name, facility or email, and what looks like a wildcard is just text', async () => {
    expect(await emails('?q=sam%20re')).toEqual([SAM]);
    expect(await emails('?q=LAKESIDE')).toEqual([SAM]);
    expect(await emails('?q=riverside.example')).toEqual([JO]);
    expect(await emails('?q=100%25%20l')).toEqual([SAM]);
    expect(await emails('?q=%25_%25')).toEqual([]);
    expect(await emails(`?q=${encodeURIComponent("'; drop table users; --")}`)).toEqual([]);
    expect(await list()).toMatchObject({ total: 3 });
  });

  test('by account status, approval, registration date and plan, also together', async () => {
    expect(await emails('?status=ACTIVE')).toEqual([JO]);
    expect(await emails('?approval=PENDING')).toEqual([SAM]);
    expect(await emails('?approval=REJECTED')).toEqual(['kim@hill.example']);
    expect(await emails('?approval=APPROVED')).toEqual([JO]);
    await admin.post(`/owners/${await idOf(JO)}/suspend`);
    expect(await emails('?approval=APPROVED&status=DISABLED')).toEqual([JO]);
    expect(await emails('?from=2026-03-10T00:00:00Z&to=2026-03-11T00:00:00Z')).toEqual([SAM]);
    expect(await emails('?to=2026-03-10T12:00:00Z')).toEqual([]);
    expect(await emails('?phase=TRIAL')).toEqual([JO]);
    expect((await emails('?phase=NONE')).sort()).toEqual(['kim@hill.example', SAM]);
    expect(await emails('?phase=TRIAL&approval=PENDING')).toEqual([]);
  });

  test('refuses a filter that does not exist, instead of showing everything', async () => {
    for (const query of ['status=NOPE', 'approval=nope', 'phase=x', 'from=yesterday', 'planId=1']) expect([query, (await admin.refused('GET', `/owners?${query}`)).status]).toEqual([query, 422]);
  });

  test('in pages, in the order asked for, each owner once', async () => {
    const seen: string[] = [];
    let cursor: string | null | undefined;
    do {
      const page = await list(`?limit=1&sort=name${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      expect(page.total).toBe(3);
      seen.push(...page.items.map((o) => o.name));
      cursor = page.nextCursor;
    } while (cursor && seen.length < 10);
    expect(seen).toEqual(['Kim Hill', 'Maria Lopez', 'Sam Reed']);
    expect((await emails('?sort=oldest'))[0]).toBe(SAM);
  });

  test('those who asked for a plan and wait for an answer', async () => {
    expect(await emails('?requested=true')).toEqual([]);
    await t.send({ method: 'POST', url: '/api/billing/requests', payload: { planId: null }, cookie: await signIn(t, JO), headers: { origin: 'http://localhost:3000' } });
    expect(await emails('?requested=true')).toEqual([JO]);
    expect((await details(await idOf(JO))).request).toMatchObject({ by: 'Maria Lopez' });
  });
});

test('the dashboard counts what is really there', async () => {
  const zero = { total: 0, pending: 0, approved: 0, active: 0, suspended: 0, rejected: 0 };
  expect(await admin.get<Dashboard>('/dashboard')).toMatchObject({ owners: zero, waiting: { planRequests: 0, unapprovedPlans: 0 } });
  const addresses = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((name) => `${name}@venue.example`);
  for (const email of addresses) await createVerifiedOwner(t, email);
  await signUp(JO);
  await signUp(SAM);
  await admin.post(`/owners/${await idOf(SAM)}/reject`);
  await admin.post(`/owners/${await idOf(addresses[6]!)}/suspend`);
  const set = async (email: string, status: string, days: number) =>
    t.decide(`update subscriptions s set status = $2, grace_days = 7, renews_on = (now() at time zone f.timezone)::date + $3::int from facilities f, users u where f.id = s.facility_id and u.facility_id = f.id and u.email = $1`, [email, status, days]);
  await set(addresses[1]!, 'ACTIVE', 10);
  await set(addresses[2]!, 'ACTIVE', -3);
  await set(addresses[3]!, 'ACTIVE', -8);
  await set(addresses[4]!, 'CANCELLED', 5);
  await set(addresses[5]!, 'TRIALING', 0);
  expect(await admin.get<Dashboard>('/dashboard')).toEqual({
    owners: { total: 9, pending: 1, approved: 7, active: 6, suspended: 1, rejected: 1 },
    subscriptions: { trial: 2, active: 1, grace: 1, expired: 1, trialEnded: 1, cancelled: 1, none: 0 },
    waiting: { planRequests: 0, unapprovedPlans: 0 },
  });
  // The lists behind the numbers agree with them, and with what the owner's own pages say.
  for (const [phase, email] of [['ACTIVE', addresses[1]], ['GRACE', addresses[2]], ['EXPIRED', addresses[3]], ['CANCELLED', addresses[4]], ['TRIAL_ENDED', addresses[5]]] as const) {
    const { items } = await list(`?phase=${phase}`);
    expect([phase, items.map((o) => o.email)]).toEqual([phase, [email]]);
    const own = (await t.get('/api/billing/subscription', await signIn(t, email!))).json<{ ended: boolean }>();
    expect([phase, items[0]!.ended]).toEqual([phase, own.ended]);
  }
});

test('nothing the panel can read has customers, bookings, payments, cards, passwords or sessions in it', async () => {
  const jo = await asOwner(t, JO);
  const court = await jo.post<{ id: string }>('/api/courts', COURT);
  const customer = await jo.post<{ id: string }>('/api/customers', { ...CUSTOMER, note: 'Left-handed' });
  const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  const booking = await jo.post<{ id: string; reference: string }>('/api/bookings', { courtId: court.id, customerId: customer.id, startAt: `${day}T10:00:00`, endAt: `${day}T11:00:00` });
  await jo.post('/api/payments', { bookingId: booking.id, amount: 17.35, method: 'CARD' });
  await t.decide(`update subscriptions set card_brand = 'Visa', card_last4 = '4242', card_expires = '08/29'`);
  const id = await idOf(JO);
  await admin.post(`/owners/${id}/suspend`);
  await admin.post(`/owners/${id}/reactivate`);
  const cookie = await signIn(t, JO);

  const reads = t.adminRoutes.filter((r) => r.startsWith('GET')).map((r) => r.slice(4).replace(':id', id));
  expect(reads.length).toBeGreaterThan(7);
  const answers = await Promise.all(reads.map(async (path) => (await fromPanel(t, admin.cookie)('GET', path)).body));
  expect(answers.join()).toContain(JO);
  const hidden = [CUSTOMER.name, CUSTOMER.email, CUSTOMER.phone, 'Left-handed', booking.id, booking.reference, customer.id, '17.35', 'Visa', '4242', '08/29', '$argon2id', 'password_hash', 'passwordHash', 'token', cookie];
  for (const [i, body] of answers.entries()) for (const secret of hidden) expect([reads[i], secret, body.includes(secret)]).toEqual([reads[i], secret, false]);
});
