import { hashToken } from '../src/lib/tokens.ts';
import { ADMIN, ADMIN_COOKIE, ADMIN_ORIGIN, asAdmin, asOwner, COOKIE, createVerifiedOwner, fromPanel, ORIGIN, PASSWORD, seedAdmin, signIn, startApp, type Harness } from './support/harness.ts';

/** The one Super Admin: how the account comes to exist, signs in and changes its password, and that nobody else gets in. */

const NEW_PASSWORD = 'another-long-5678';

let t: Harness;
beforeAll(async () => {
  t = await startApp({ ADMIN_ORIGIN });
});
beforeEach(() => t.empty());
afterAll(() => t.stop());

const admins = async () => (await t.owner.query<{ id: string; email: string; password_hash: string; password_changed_at: Date }>('select * from super_admin')).rows;
const attempt = (body: object, headers = {}) => fromPanel(t)('POST', '/auth/sign-in', body, headers);
const sessionOf = async (password = ADMIN.password) => (await attempt({ ...ADMIN, password })).cookies.find((c) => c.name === ADMIN_COOKIE)!.value!;
const me = async (cookie?: string) => (await fromPanel(t, cookie)('GET', '/me')).status;

describe('the seed', () => {
  test('makes exactly one account, with a hashed password, however often and by however many it is run', async () => {
    expect((await Promise.all(Array.from({ length: 5 }, () => seedAdmin()))).sort()).toEqual(['created', 'exists', 'exists', 'exists', 'exists']);
    const [admin, ...others] = await admins();
    expect(others).toEqual([]);
    expect(admin!.email).toBe(ADMIN.email);
    expect(admin!.password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(JSON.stringify(admin)).not.toContain(ADMIN.password);

    // Another email or password changes nothing: the password may have been changed since.
    expect(await seedAdmin({ email: 'second@sportvenue.example', password: NEW_PASSWORD })).toBe('exists');
    expect(await admins()).toEqual([admin]);
  });

  test('refuses a weak password', async () => {
    for (const [password, problem] of [
      ['short-1', /at least 12 characters/],
      ['only-letters-here', /one letter and one number/],
      ['my-root-root@1234'.replace('@', ''), /Do not use your email/],
    ] as const) await expect(seedAdmin({ password }), password).rejects.toThrow(problem);
    expect(await admins()).toEqual([]);
  });

  test('can replace a lost password when told to, which ends every session and is written down', async () => {
    const admin = await asAdmin(t);
    expect(await seedAdmin({ password: NEW_PASSWORD, resetPassword: true })).toBe('reset');
    expect(await me(admin.cookie)).toBe(401);
    expect((await attempt(ADMIN)).status).toBe(401);
    expect(await me(await sessionOf(NEW_PASSWORD))).toBe(200);
    expect((await t.owner.query('select action from admin_audit_log')).rows).toEqual([{ action: 'PASSWORD_RESET_BY_SEED' }]);
  });

  test('the database allows no second account, and lets the server neither add, remove nor rename the one there is', async () => {
    await seedAdmin();
    const add = `insert into super_admin (email, password_hash) values ('second@sportvenue.example', 'x')`;
    await expect(t.owner.query(add)).rejects.toMatchObject({ constraint: 'super_admin_only_one' });
    await expect(t.owner.query(add.replace('(email', '(only_one, email').replace(`('second`, `(false, 'second`))).rejects.toMatchObject({ constraint: 'super_admin_one_row' });
    // As the role the running server uses.
    for (const change of [add, 'delete from super_admin', `update super_admin set email = 'second@sportvenue.example'`]) await expect(t.db.$client.query(change), change).rejects.toThrow(/created only by the seed/);
    await t.owner.query('truncate super_admin cascade');
    await expect(t.db.$client.query(add)).rejects.toThrow(/created only by the seed/);
    expect(await admins()).toEqual([]);
  });
});

describe('signing in', () => {
  beforeEach(() => seedAdmin());

  test('sets a cookie of its own that scripts cannot read, and stores only a hash of it', async () => {
    const response = await attempt({ ...ADMIN, email: ' ROOT@sportvenue.example ' });
    expect([response.status, response.body]).toEqual([204, '']);
    const [cookie] = response.cookies;
    expect(cookie).toMatchObject({ name: ADMIN_COOKIE, path: '/', httponly: '', samesite: 'Strict', 'max-age': String(8 * 60 * 60) });
    expect((await t.owner.query<{ token_hash: string }>('select token_hash from super_admin_sessions')).rows).toEqual([{ token_hash: hashToken(cookie!.value!) }]);
    expect((await fromPanel(t, cookie!.value)('GET', '/me')).json()).toEqual({ email: ADMIN.email, passwordChangedAt: expect.any(String) as string });
  });

  test('a wrong password and a wrong email get the same answer', async () => {
    const answers = [await attempt({ ...ADMIN, password: 'wrong-password-1' }), await attempt({ ...ADMIN, email: 'nobody@sportvenue.example' })];
    expect(answers.map((a) => [a.status, a.json()])).toEqual(Array(2).fill([401, { code: 'BAD_CREDENTIALS', message: 'Email or password is incorrect.' }]));
    expect(answers.flatMap((a) => a.cookies)).toEqual([]);
  });

  test('five failures from one address lock it out for a while, and a success clears them', async () => {
    const wrong = { ...ADMIN, password: 'wrong-password-1' };
    for (let i = 0; i < 4; i++) expect((await attempt(wrong)).status).toBe(401);
    expect((await attempt(ADMIN)).status).toBe(204);
    for (let i = 0; i < 5; i++) expect((await attempt(wrong)).status).toBe(401);
    const locked = await attempt(ADMIN);
    expect([locked.status, locked.json<{ code: string }>().code]).toEqual([429, 'RATE_LIMITED']);
    expect((await attempt(ADMIN, { 'x-forwarded-for': '203.0.113.9' })).status).toBe(204);
  });

  test('signing out ends the session on the server, and an old one ends by itself', async () => {
    const [first, second] = [await sessionOf(), await sessionOf()];
    expect((await fromPanel(t, first)('POST', '/auth/sign-out')).status).toBe(204);
    expect([await me(first), await me(second)]).toEqual([401, 200]);
    await t.owner.query(`update super_admin_sessions set expires_at = now() - interval '1 second'`);
    expect(await me(second)).toBe(401);
  });
});

describe('who gets in', () => {
  /** Every route of the admin API. Read from the app, so a new one is checked too. */
  const closed = () => t.adminRoutes.filter((r) => !r.includes('/auth/'));

  test('without a session, with a made-up one or with the session of an owner, every route answers 401', async () => {
    await seedAdmin();
    await createVerifiedOwner(t, 'jo@riverside.example');
    const owner = await signIn(t, 'jo@riverside.example');
    expect(closed().length).toBeGreaterThan(20);
    for (const route of [...closed(), 'GET /nothing-here']) {
      const [method, path] = route.split(' ') as [string, string];
      const url = path.replace(/:\w+/g, '00000000-0000-4000-8000-000000000000');
      const body = method === 'GET' ? undefined : {};
      const cookies = [undefined, `${ADMIN_COOKIE}=made-up`, `${ADMIN_COOKIE}=${owner}`, `${COOKIE}=${owner}`];
      for (const cookie of cookies) expect([route, cookie, (await fromPanel(t)(method, url, body, cookie ? { cookie } : {})).status]).toEqual([route, cookie, 401]);
    }
  });

  test('an owner cannot sign in here, and the Super Admin is no owner', async () => {
    await createVerifiedOwner(t, 'jo@riverside.example');
    const admin = await asAdmin(t);
    expect((await attempt({ email: 'jo@riverside.example', password: PASSWORD })).status).toBe(401);
    expect((await t.post('/api/auth/sign-in', ADMIN)).status).toBe(401);
    for (const cookie of [`${COOKIE}=${admin.cookie}`, `${ADMIN_COOKIE}=${admin.cookie}`]) expect((await t.send({ url: '/api/me', headers: { origin: ORIGIN, cookie } })).status).toBe(401);
  });

  test('the session of the Super Admin opens nothing of an owner: no facility, no customer, no booking', async () => {
    await createVerifiedOwner(t, 'jo@riverside.example');
    const admin = await asAdmin(t);
    const routes = t.routes.filter((r) => !/\/api\/auth\/|\/health|\/api\/leads/.test(r));
    expect(routes.length).toBeGreaterThan(50);
    for (const route of routes) {
      const [method, path] = route.split(' ') as [string, string];
      const url = path.replace(/:\w+/g, '00000000-0000-4000-8000-000000000000');
      const payload = method === 'GET' ? undefined : {};
      for (const name of [COOKIE, ADMIN_COOKIE]) expect([route, name, (await t.send({ method, url, payload, headers: { origin: ORIGIN, cookie: `${name}=${admin.cookie}` } })).status]).toEqual([route, name, 401]);
      // From the panel's own site, a change is refused before anything else is looked at.
      if (method !== 'GET') expect([route, (await t.send({ method, url, payload, headers: { origin: ADMIN_ORIGIN, cookie: `${COOKIE}=${admin.cookie}` } })).status]).toEqual([route, 403]);
    }
  });

  test('each part of the API trusts only its own site', async () => {
    const admin = await asAdmin(t);
    const cookie = `${ADMIN_COOKIE}=${admin.cookie}`;
    for (const origin of [ORIGIN, 'https://evil.example', undefined]) {
      const response = await t.send({ method: 'POST', url: '/api/admin/auth/sign-out', headers: { cookie, ...(origin && { origin }) } });
      expect([origin, response.status, response.headers['access-control-allow-origin']]).toEqual([origin, 403, undefined]);
    }
    expect(await me(admin.cookie)).toBe(200);
    const owner = await t.send({ method: 'POST', url: '/api/auth/sign-in', payload: { email: 'a@b.example', password: 'x' }, headers: { origin: ADMIN_ORIGIN } });
    expect([owner.status, owner.headers['access-control-allow-origin']]).toEqual([403, undefined]);
    // An address written another way is still the admin API, with its own rules.
    for (const url of ['/API/Admin/me', '/api/admin/me/', '/api/admin//me', '/api/admin/../admin/nothing']) expect([url, (await t.send({ url, headers: { origin: ORIGIN } })).status]).toEqual([url, 401]);
  });

  test('there is no way to register, invite or create an administrator', async () => {
    const admin = await asAdmin(t);
    expect(t.adminRoutes.filter((r) => /regist|sign-?up|invite|admins?\b|seed/.test(r))).toEqual([]);
    for (const path of ['/auth/register', '/admins', '/super-admins', '/auth/sign-up']) expect((await admin.refused('POST', path, { email: 'x@y.example', password: NEW_PASSWORD })).status).toBe(404);
    expect(await admins()).toHaveLength(1);
  });

  test('without ADMIN_ORIGIN there is no admin API at all', async () => {
    await seedAdmin();
    const without = await startApp();
    expect((await without.send({ method: 'POST', url: '/api/admin/auth/sign-in', payload: ADMIN, headers: { origin: ORIGIN } })).status).toBe(401);
    expect(without.adminRoutes).toEqual([]);
    await without.stop();
  });
});

describe('changing the password', () => {
  const change = (cookie: string, body: object) => fromPanel(t, cookie)('POST', '/me/password', body);
  const good = { currentPassword: ADMIN.password, newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD };

  test('works with the current one, signs out every other browser and gives this one a new session', async () => {
    const admin = await asAdmin(t);
    const elsewhere = await sessionOf();
    const [before] = await admins();
    const response = await change(admin.cookie, good);
    expect([response.status, response.body]).toEqual([204, '']);
    const fresh = response.cookies.find((c) => c.name === ADMIN_COOKIE)!.value!;
    expect([await me(admin.cookie), await me(elsewhere), await me(fresh)]).toEqual([401, 401, 200]);
    expect((await attempt(ADMIN)).status).toBe(401);
    expect((await attempt({ ...ADMIN, password: NEW_PASSWORD })).status).toBe(204);

    const [after] = await admins();
    expect(after!.password_hash).toMatch(/^\$argon2id\$/);
    expect(after!.password_hash).not.toBe(before!.password_hash);
    expect(after!.password_changed_at.getTime()).toBeGreaterThan(before!.password_changed_at.getTime());
    // Seeding again must not bring the old one back.
    expect(await seedAdmin()).toBe('exists');
    expect((await admins())[0]!.password_hash).toBe(after!.password_hash);
    expect((await t.mailTo(ADMIN.email)).subject).toBe('The SportVenue Super Admin password was changed');
  });

  test('refuses a wrong current password, a weak or repeated new one, and two that differ', async () => {
    const admin = await asAdmin(t);
    for (const [body, field, message] of [
      [{ currentPassword: 'wrong-password-1' }, 'currentPassword', 'This is not your current password.'],
      [{ confirmPassword: 'something-else-1' }, 'confirmPassword', 'The two new passwords are not the same.'],
      [{ newPassword: 'short-1', confirmPassword: 'short-1' }, 'newPassword', 'Use at least 12 characters.'],
      [{ newPassword: ADMIN.password, confirmPassword: ADMIN.password }, 'newPassword', 'Choose a password you are not using now.'],
    ] as const) {
      const response = await change(admin.cookie, { ...good, ...body });
      expect([response.status, response.json<{ fieldErrors: object }>().fieldErrors]).toEqual([422, { [field]: message }]);
    }
    expect(await me(admin.cookie)).toBe(200);
    expect((await t.owner.query('select * from admin_audit_log')).rows).toEqual([]);
  });

  test('five wrong guesses stop it for a while', async () => {
    const admin = await asAdmin(t);
    for (let i = 0; i < 5; i++) expect((await change(admin.cookie, { ...good, currentPassword: 'wrong-password-1' })).status).toBe(422);
    expect((await change(admin.cookie, good)).status).toBe(429);
  });

  test('is written down, and no password is, anywhere', async () => {
    const admin = await asAdmin(t);
    await change(admin.cookie, good);
    const { rows } = await t.owner.query<{ row: string }>('select x::text as row from admin_audit_log x');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.row).toContain('PASSWORD_CHANGED');
    const everything = [rows[0]!.row, t.logs.join('\n'), t.mails.map((m) => m.text).join('\n')].join('\n');
    for (const secret of [ADMIN.password, NEW_PASSWORD, '$argon2id', admin.cookie]) expect(everything).not.toContain(secret);
  });
});

test('the API for owners works as before next to it', async () => {
  const owner = await asOwner(t, 'jo@riverside.example');
  expect(await owner.get('/api/billing/subscription')).toMatchObject({ status: 'NONE' });
});
