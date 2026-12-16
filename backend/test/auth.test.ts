import { hashToken } from '../src/lib/tokens.ts';
import { COOKIE, createVerifiedOwner, newOwner, OPERATOR, ORIGIN, PASSWORD, signIn, startApp, type Harness } from './support/harness.ts';

const JO = 'jo@riverside.example';
const SAM = 'sam@hilltop.example';

let t: Harness;
beforeAll(async () => {
  t = await startApp();
});
beforeEach(() => t.empty());
afterAll(() => t.stop());

const userRow = async (email: string) => (await t.owner.query<Record<string, unknown>>('select * from users where email = $1', [email])).rows[0];
const me = async (cookie?: string) => (await t.get('/api/me', cookie)).status;

describe('signing up', () => {
  test('saves the owner as waiting, without a password, and with a facility ready to use', async () => {
    const response = await t.post('/api/auth/register', { ...newOwner(' Jo@Riverside.example '), note: 'We run a league', role: 'ADMIN', status: 'ACTIVE', password: 'ignored99' });
    expect([response.status, response.json()]).toEqual([202, {}]);
    expect(response.cookies).toEqual([]);
    // Fields the form does not have are ignored, not stored.
    expect(await userRow(JO)).toMatchObject({ role: 'OWNER', status: 'PENDING', password_hash: null, email_verified_at: null, first_name: 'Maria', last_name: 'Lopez' });
    const { rows } = await t.owner.query(
      `select f.name, f.city, f.phone, f.email, f.signup_courts, f.signup_note, s.plan, s.status, s.courts_limit, (select count(*)::int from facility_hours h where h.facility_id = f.id) as days
       from facilities f join subscriptions s on s.facility_id = f.id`,
    );
    expect(rows).toEqual([{ name: 'Riverside Padel', city: 'Austin', phone: '+1 (512) 555-0142', email: JO, signup_courts: '3-5', signup_note: 'We run a league', plan: 'Starter', status: 'TRIALING', courts_limit: 4, days: 7 }]);
    const notice = await t.mailTo(OPERATOR);
    expect(notice.subject).toBe('New owner waiting for approval');
    expect(notice.text).toContain('Facility: Riverside Padel');
  });

  test('from the form to the dashboard: confirm, be approved, choose a password, log in', async () => {
    await t.post('/api/auth/register', newOwner(JO));
    const confirmed = await t.post('/api/auth/verify-email', { token: await t.linkTo(JO) });
    expect([confirmed.status, confirmed.json()]).toEqual([200, { status: 'PENDING' }]);

    // Until someone approves the account, no password can be set and nobody gets in.
    expect((await t.post('/api/auth/sign-in', { email: JO, password: PASSWORD })).json()).toMatchObject({ code: 'BAD_CREDENTIALS' });
    await t.post('/api/auth/forgot-password', { email: JO });
    expect((await t.mailTo(JO)).subject).toBe('Your SportVenue account is being reviewed');

    expect(await t.auth.activate('nobody@club.example')).toBeNull();
    expect(await t.auth.activate(JO)).toEqual({ emailConfirmed: true });
    expect(await t.auth.activate(JO)).toBeNull();
    const welcome = await t.linkTo(JO);
    expect((await t.post('/api/auth/reset-password', { token: welcome, password: PASSWORD })).status).toBe(204);
    expect(await me(await signIn(t, JO))).toBe(200);
  });

  test('the link to set the first password is stored as a hash, lasts 7 days and works once', async () => {
    const signUp = async (email: string) => {
      await t.post('/api/auth/register', newOwner(email));
      await t.post('/api/auth/verify-email', { token: await t.linkTo(email) });
      await t.auth.activate(email);
      return t.linkTo(email);
    };
    const token = await signUp(JO);
    const { rows } = await t.owner.query<{ row: string; token_hash: string; days: number }>(`select x::text as row, token_hash, round(extract(epoch from expires_at - now()) / 86400)::int as days from user_tokens x where purpose = 'PASSWORD_RESET'`);
    expect(rows).toMatchObject([{ token_hash: hashToken(token), days: 7 }]);
    expect(rows[0]!.row).not.toContain(token);
    // 256 random bits.
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);

    // Opened twice at the same moment: one wins, and only its password works.
    const passwords = ['first-choice-1', 'second-choice-2'];
    const answers = await Promise.all(passwords.map((password) => t.post('/api/auth/reset-password', { token, password })));
    expect(answers.map((a) => a.status).sort()).toEqual([204, 410]);
    const [winner, loser] = answers[0]!.status === 204 ? passwords : passwords.toReversed();
    expect(await me(await signIn(t, JO, winner))).toBe(200);
    expect((await t.post('/api/auth/sign-in', { email: JO, password: loser })).status).toBe(401);
    expect((await t.post('/api/auth/reset-password', { token, password: PASSWORD })).json()).toMatchObject({ code: 'RESET_USED' });

    // Expired: refused, and a new one from "Forgot password?" replaces it.
    const late = await signUp(SAM);
    await t.owner.query(`update user_tokens set expires_at = now() - interval '1 second' where used_at is null`);
    expect((await t.post('/api/auth/reset-password', { token: late, password: PASSWORD })).json()).toMatchObject({ code: 'RESET_EXPIRED' });
    await t.post('/api/auth/forgot-password', { email: SAM });
    expect((await t.post('/api/auth/reset-password', { token: await t.linkTo(SAM), password: PASSWORD })).status).toBe(204);
  });

  test('a password link stops working if the account goes back to waiting', async () => {
    await t.post('/api/auth/register', newOwner(JO));
    await t.post('/api/auth/verify-email', { token: await t.linkTo(JO) });
    await t.auth.activate(JO);
    const token = await t.linkTo(JO);
    expect((await t.get(`/api/auth/reset-password/${token}`)).status).toBe(200);
    await t.owner.query("update users set status = 'PENDING' where email = $1", [JO]);
    expect((await t.get(`/api/auth/reset-password/${token}`)).json()).toMatchObject({ code: 'RESET_INVALID' });
    expect((await t.post('/api/auth/reset-password', { token, password: PASSWORD })).status).toBe(410);
    expect(await userRow(JO)).toMatchObject({ password_hash: null });
  });

  test('an email that is taken gets the same answer, changes nothing, and tells only its owner', async () => {
    await createVerifiedOwner(t, JO);
    const before = await userRow(JO);
    const again = await t.post('/api/auth/register', { ...newOwner('JO@riverside.example'), name: 'Intruder' });
    expect([again.status, again.json()]).toEqual([202, {}]);
    expect(await userRow(JO)).toEqual(before);
    const mail = await t.mailTo(JO);
    expect(mail.subject).toBe('You already have a SportVenue account');
    expect(mail.text).not.toContain('Intruder');

    // Someone still waiting gets a new link, or is told to wait.
    await t.post('/api/auth/register', newOwner(SAM));
    const first = await t.linkTo(SAM);
    await t.post('/api/auth/register', newOwner(SAM));
    const second = await t.linkTo(SAM);
    expect((await t.post('/api/auth/verify-email', { token: first })).json()).toMatchObject({ code: 'VERIFY_INVALID' });
    await t.post('/api/auth/verify-email', { token: second });
    await t.post('/api/auth/register', newOwner(SAM));
    expect((await t.mailTo(SAM)).subject).toBe('Your SportVenue account is being reviewed');
  });

  test('explains each wrong field', async () => {
    const response = await t.post('/api/auth/register', { email: 'nope', name: 'x', phone: '12', facilityName: 'X', city: 'a\u0000b', courts: '99', timezone: 'Mars/Base', currency: 'usd' });
    expect(response.status).toBe(422);
    expect(response.json()).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: {
        email: 'Enter a valid email address.',
        name: 'Enter your name.',
        phone: 'Enter a valid phone number.',
        facilityName: 'Enter your facility name.',
        city: 'Enter your city.',
        courts: 'Choose how many courts.',
        timezone: 'Choose a valid timezone.',
        currency: 'Choose a currency.',
      },
    });
  });

  test('demo and quote requests are saved and passed on, without an account', async () => {
    const { timezone: _timezone, currency: _currency, ...form } = newOwner(JO);
    const response = await t.post('/api/leads', { ...form, intent: 'quote', note: 'Six courts' });
    expect(response.status).toBe(201);
    expect((await t.owner.query('select intent, facility_name, note from leads')).rows).toEqual([{ intent: 'quote', facility_name: 'Riverside Padel', note: 'Six courts' }]);
    expect((await t.mailTo(OPERATOR)).subject).toBe('New quote request');
    expect(await userRow(JO)).toBeUndefined();
    expect((await t.post('/api/leads', { ...form, intent: 'start' })).status).toBe(422);
    for (let i = 0; i < 4; i++) await t.post('/api/leads', { ...form, intent: 'demo' });
    expect((await t.post('/api/leads', { ...form, intent: 'demo' })).status).toBe(429);
  });
});

describe('email verification', () => {
  test('a link works once, and expires', async () => {
    await t.post('/api/auth/register', newOwner(JO));
    const token = await t.linkTo(JO);
    await t.owner.query(`update user_tokens set expires_at = now() - interval '1 second'`);
    const expired = await t.post('/api/auth/verify-email', { token });
    expect([expired.status, expired.json()]).toMatchObject([410, { code: 'VERIFY_EXPIRED' }]);

    await t.post('/api/auth/resend-verification', { email: JO });
    const fresh = await t.linkTo(JO);
    expect((await t.post('/api/auth/verify-email', { token: fresh })).status).toBe(200);
    expect((await t.post('/api/auth/verify-email', { token: fresh })).json()).toMatchObject({ code: 'VERIFY_USED' });
    expect((await t.post('/api/auth/verify-email', {})).json()).toMatchObject({ code: 'VERIFY_INVALID' });
  });

  test('resending answers the same for confirmed and unknown emails, and sends them nothing', async () => {
    await createVerifiedOwner(t, JO);
    for (const email of [JO, 'nobody@club.example']) {
      const response = await t.post('/api/auth/resend-verification', { email });
      expect([response.status, response.json()]).toEqual([200, {}]);
    }
    await t.settle();
    expect(t.mails).toEqual([]);
  });

  test('an active account whose email was never confirmed cannot log in, and gets a new link', async () => {
    await createVerifiedOwner(t, JO);
    await t.owner.query('update users set email_verified_at = null');
    const refused = await t.post('/api/auth/sign-in', { email: JO, password: PASSWORD });
    expect([refused.status, refused.json()]).toMatchObject([401, { code: 'EMAIL_NOT_VERIFIED' }]);
    expect(refused.cookies).toEqual([]);
    expect((await t.post('/api/auth/verify-email', { token: await t.linkTo(JO) })).json()).toEqual({ status: 'ACTIVE' });
    expect(await me(await signIn(t, JO))).toBe(200);
  });
});

describe('the profile', () => {
  const profile = { firstName: 'Jo', lastName: 'Rivers', email: JO, phone: '' };
  const save = (cookie: string, body: object) => t.send({ method: 'PATCH', url: '/api/me', payload: body, cookie, headers: { origin: ORIGIN } });
  let cookie: string;
  beforeEach(async () => {
    await createVerifiedOwner(t, JO);
    cookie = await signIn(t, JO);
  });

  test('name and phone change at once; an empty phone is cleared', async () => {
    const response = await save(cookie, profile);
    expect(response.json()).toMatchObject({ user: { firstName: 'Jo', lastName: 'Rivers', email: JO } });
    expect((await t.get('/api/me', cookie)).json<{ user: object }>().user).not.toHaveProperty('phone');
    expect((await save(cookie, { ...profile, firstName: ' ' })).json()).toMatchObject({ fieldErrors: { firstName: 'Enter your first name.' } });
  });

  test('a new email takes over only when its link is opened, and the old address is told', async () => {
    const next = 'jo.new@riverside.example';
    const response = await save(cookie, { ...profile, email: next });
    expect(response.json()).toMatchObject({ user: { email: JO }, pendingEmail: next });
    // Until then the old one still works, for logging in and for password links.
    expect(await me(await signIn(t, JO))).toBe(200);
    expect((await t.post('/api/auth/sign-in', { email: next, password: PASSWORD })).status).toBe(401);

    expect((await t.post('/api/auth/verify-email', { token: await t.linkTo(next) })).json()).toEqual({ status: 'ACTIVE' });
    expect((await t.mailTo(JO)).subject).toBe('Your SportVenue login email was changed');
    expect((await t.get('/api/me', cookie)).json()).toMatchObject({ user: { email: next } });
    expect((await t.post('/api/auth/sign-in', { email: JO, password: PASSWORD })).status).toBe(401);
    expect(await me(await signIn(t, next))).toBe(200);
  });

  test('nobody can keep asking which addresses have an account', async () => {
    await createVerifiedOwner(t, SAM);
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await save(cookie, { ...profile, email: SAM })).status);
    expect(statuses[0]).toBe(422);
    expect(statuses.at(-1)).toBe(429);
  });

  test("another account's email is refused, also when it was taken after asking", async () => {
    await createVerifiedOwner(t, SAM);
    expect((await save(cookie, { ...profile, email: SAM })).json()).toMatchObject({ fieldErrors: { email: 'Another account uses this email.' } });

    await save(cookie, { ...profile, email: 'free@riverside.example' });
    const token = await t.linkTo('free@riverside.example');
    await t.post('/api/auth/register', newOwner('free@riverside.example'));
    expect((await t.post('/api/auth/verify-email', { token })).json()).toMatchObject({ code: 'VERIFY_INVALID' });
    expect(await userRow(JO)).toBeDefined();
  });
});

describe('signing in', () => {
  beforeEach(() => createVerifiedOwner(t, JO));

  test('sets a protected cookie and opens /api/me', async () => {
    const response = await t.post('/api/auth/sign-in', { email: ' JO@Riverside.example ', password: PASSWORD });
    expect(response.status).toBe(204);
    expect(response.body).toBe('');
    const [cookie] = response.cookies;
    expect(cookie).toMatchObject({ name: COOKIE, httponly: '', samesite: 'Strict', path: '/', 'max-age': String(7 * 24 * 60 * 60) });

    const profile = await t.get('/api/me', cookie!.value);
    expect(profile.status).toBe(200);
    // Exactly these fields: no password hash, status or dates.
    expect(profile.json()).toEqual({
      user: { id: expect.any(String) as string, firstName: 'Maria', lastName: 'Lopez', email: JO, phone: '+1 (512) 555-0142', role: 'OWNER' },
      facility: { id: expect.any(String) as string, name: 'Riverside Padel', timezone: 'America/Chicago', currency: 'USD' },
    });
  });

  test('the database holds only a hash of the session token', async () => {
    const cookie = await signIn(t, JO);
    const { rows } = await t.owner.query<{ token_hash: string }>('select * from sessions');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.token_hash).toBe(hashToken(cookie));
    expect(JSON.stringify(rows)).not.toContain(cookie);
    // The stored value does not work as a cookie.
    expect(await me(rows[0]!.token_hash)).toBe(401);
  });

  test('a wrong password and an unknown email get the same answer', async () => {
    const wrong = await t.post('/api/auth/sign-in', { email: JO, password: 'wrong-password1' });
    const unknown = await t.post('/api/auth/sign-in', { email: 'nobody@club.example', password: 'wrong-password1' });
    expect(wrong.status).toBe(401);
    expect(wrong.json()).toEqual({ code: 'BAD_CREDENTIALS', message: 'Email or password is incorrect.' });
    expect([unknown.status, unknown.json()]).toEqual([wrong.status, wrong.json()]);
    expect(wrong.cookies).toEqual([]);
  });

  test('asks for both fields', async () => {
    const response = await t.post('/api/auth/sign-in', { email: '', password: '' });
    expect(response.status).toBe(422);
    expect(response.json()).toMatchObject({ fieldErrors: { email: 'Enter a valid email address.', password: 'Enter your password.' } });
  });

  test('again gives a new token and ends the session the browser had', async () => {
    const first = await signIn(t, JO);
    const second = await t.post('/api/auth/sign-in', { email: JO, password: PASSWORD }, { cookie: first });
    const token = second.cookies[0]!.value;
    expect(token).not.toBe(first);
    expect(await me(first)).toBe(401);
    expect(await me(token)).toBe(200);
  });

  test('never adopts a session token the browser brought along', async () => {
    const planted = 'planted-by-an-attacker';
    const response = await t.post('/api/auth/sign-in', { email: JO, password: PASSWORD }, { cookie: planted });
    expect(response.cookies[0]!.value).not.toBe(planted);
    expect(await me(planted)).toBe(401);
  });

  test('a disabled account is told so only after the right password, and loses its sessions at once', async () => {
    const cookie = await signIn(t, JO);
    await t.owner.query(`update users set status = 'DISABLED'`);
    expect(await me(cookie)).toBe(401);
    expect((await t.post('/api/auth/sign-in', { email: JO, password: 'wrong-password1' })).json()).toMatchObject({ code: 'BAD_CREDENTIALS' });
    expect((await t.post('/api/auth/sign-in', { email: JO, password: PASSWORD })).json()).toMatchObject({ code: 'ACCOUNT_DISABLED' });
    // Nor can it be brought back with a reset link.
    await t.post('/api/auth/forgot-password', { email: JO });
    await t.settle();
    expect(t.mails).toEqual([]);
  });
});

describe('sessions', () => {
  beforeEach(() => createVerifiedOwner(t, JO));

  test('without a valid one, /api/me refuses, and leaves the cookie alone', async () => {
    const without = await t.get('/api/me');
    expect(without.status).toBe(401);
    expect(without.json()).toEqual({ code: 'UNAUTHENTICATED', message: 'Sign in to continue.' });
    const made_up = await t.get('/api/me', 'made-up');
    expect(made_up.status).toBe(401);
    // Clearing it could remove the cookie of a sign-in that finished meanwhile.
    expect(made_up.cookies).toEqual([]);
  });

  test('signing out ends this session and no other', async () => {
    const laptop = await signIn(t, JO);
    const phone = await signIn(t, JO);
    const response = await t.post('/api/auth/sign-out', undefined, { cookie: laptop });
    expect(response.status).toBe(204);
    expect(response.cookies[0]).toMatchObject({ name: COOKIE, value: '' });
    expect(await me(laptop)).toBe(401);
    expect(await me(phone)).toBe(200);
    // Doing it twice, or without a session, is not an error.
    expect((await t.post('/api/auth/sign-out', undefined, { cookie: laptop })).status).toBe(204);
    expect((await t.post('/api/auth/sign-out')).status).toBe(204);
  });

  test('expire, and the next sign-in clears them away', async () => {
    const cookie = await signIn(t, JO);
    await t.owner.query(`update sessions set expires_at = now() - interval '1 second'`);
    expect(await me(cookie)).toBe(401);
    await signIn(t, JO);
    expect((await t.owner.query('select 1 from sessions')).rowCount).toBe(1);
  });

  test('each owner sees only their own account, whatever ids they send', async () => {
    await createVerifiedOwner(t, SAM);
    const [jo, sam] = [await signIn(t, JO), await signIn(t, SAM)];
    const samId = (await userRow(SAM))!.id as string;
    const tricks = await t.send({ url: `/api/me?userId=${samId}&id=${samId}`, headers: { 'x-user-id': samId, authorization: `Bearer ${samId}` }, cookie: jo });
    expect(tricks.json()).toMatchObject({ user: { email: JO } });
    expect((await t.get('/api/me', sam)).json()).toMatchObject({ user: { email: SAM } });

    // One owner signing out or resetting a password leaves the other signed in.
    await t.post('/api/auth/sign-out', { userId: samId }, { cookie: jo });
    await t.post('/api/auth/forgot-password', { email: JO });
    await t.post('/api/auth/reset-password', { token: await t.linkTo(JO), password: 'brandnew42' });
    expect(await me(sam)).toBe(200);
  });
});

describe('password reset', () => {
  beforeEach(() => createVerifiedOwner(t, JO));

  async function requestLink() {
    const response = await t.post('/api/auth/forgot-password', { email: JO });
    expect([response.status, response.json()]).toEqual([200, {}]);
    return t.linkTo(JO);
  }

  test('names the account, sets the password once, and signs out everywhere', async () => {
    const sessions = [await signIn(t, JO), await signIn(t, JO)];
    const token = await requestLink();

    const check = await t.get(`/api/auth/reset-password/${token}`);
    expect([check.status, check.json()]).toEqual([200, { email: 'j**@riverside.example' }]);

    // A refused password does not use up the link.
    const weak = await t.post('/api/auth/reset-password', { token, password: 'lettersonly' });
    expect(weak.status).toBe(422);
    expect(weak.json()).toMatchObject({ fieldErrors: { password: 'Use at least one letter and one number.' } });

    expect((await t.post('/api/auth/reset-password', { token, password: 'brandnew42' })).status).toBe(204);
    expect((await t.mailTo(JO)).subject).toBe('Your SportVenue password was changed');
    for (const cookie of sessions) expect(await me(cookie)).toBe(401);
    expect((await t.post('/api/auth/sign-in', { email: JO, password: PASSWORD })).status).toBe(401);
    expect(await me(await signIn(t, JO, 'brandnew42'))).toBe(200);

    expect((await t.get(`/api/auth/reset-password/${token}`)).json()).toMatchObject({ code: 'RESET_USED' });
    const again = await t.post('/api/auth/reset-password', { token, password: 'thirdtime33' });
    expect([again.status, again.json<{ code: string }>().code]).toEqual([410, 'RESET_USED']);
  });

  test('links expire, are replaced by newer ones, and are stored only as a hash', async () => {
    const first = await requestLink();
    const second = await requestLink();
    expect((await t.get(`/api/auth/reset-password/${first}`)).json()).toMatchObject({ code: 'RESET_INVALID' });

    const { rows } = await t.owner.query(`select *, extract(epoch from expires_at - now()) as seconds from user_tokens where purpose = 'PASSWORD_RESET'`);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ token_hash: hashToken(second) });
    expect(JSON.stringify(rows)).not.toContain(second);
    const { seconds } = rows[0] as { seconds: string };
    expect(Number(seconds)).toBeGreaterThan(29 * 60);
    expect(Number(seconds)).toBeLessThanOrEqual(30 * 60);

    await t.owner.query(`update user_tokens set expires_at = now() - interval '1 second'`);
    expect((await t.get(`/api/auth/reset-password/${second}`)).json()).toMatchObject({ code: 'RESET_EXPIRED' });
    const late = await t.post('/api/auth/reset-password', { token: second, password: 'brandnew42' });
    expect([late.status, late.json<{ code: string }>().code]).toEqual([410, 'RESET_EXPIRED']);
    expect(await me(await signIn(t, JO))).toBe(200);
  });

  test('two uses of one link at the same time: only one wins', async () => {
    const token = await requestLink();
    const answers = await Promise.all(['firstone11', 'secondone22', 'thirdone33'].map((password) => t.post('/api/auth/reset-password', { token, password })));
    expect(answers.map((a) => a.status).sort()).toEqual([204, 410, 410]);
  });

  test('an unknown email gets the same answer and no mail', async () => {
    const response = await t.post('/api/auth/forgot-password', { email: 'nobody@club.example' });
    expect([response.status, response.json()]).toEqual([200, {}]);
    await t.settle();
    expect(t.mails).toEqual([]);
  });

  test('a link works only for what it was sent for', async () => {
    await t.post('/api/auth/register', newOwner(SAM));
    const verification = await t.linkTo(SAM);
    // Even once the account is active, its confirmation link cannot set a password.
    await t.owner.query(`update users set status = 'ACTIVE' where email = $1`, [SAM]);
    expect((await t.post('/api/auth/reset-password', { token: verification, password: 'brandnew42' })).json()).toMatchObject({ code: 'RESET_INVALID' });
    expect((await t.post('/api/auth/verify-email', { token: await requestLink() })).json()).toMatchObject({ code: 'VERIFY_INVALID' });
  });
});

test('a password reset during a sign-in does not leave the old password signed in', async () => {
  await createVerifiedOwner(t, JO);
  // The password changes after the sign-in has checked it: hold the row so the session insert has to wait.
  const reset = await t.owner.connect();
  await reset.query('begin');
  await reset.query(`update users set password_hash = 'changed'`);
  const pending = t.post('/api/auth/sign-in', { email: JO, password: PASSWORD });
  await t.settle();
  await reset.query('commit');
  reset.release();
  expect((await pending).status).toBe(401);
  expect((await t.owner.query('select 1 from sessions')).rowCount).toBe(0);
});
