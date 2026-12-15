import pg from 'pg';

import { createVerifiedOwner, ORIGIN, PASSWORD, signIn, startApp, type Harness } from './support/harness.ts';

const JO = 'jo@riverside.example';
const EVIL = 'https://evil.example';

let t: Harness;
beforeAll(async () => {
  t = await startApp();
});
beforeEach(async () => {
  await t.empty();
  await createVerifiedOwner(t, JO);
});
afterAll(() => t.stop());

const wrong = { email: JO, password: 'wrong-password1' };

describe('brute force', () => {
  test('five failures block that email from that address, even with the right password', async () => {
    for (let i = 0; i < 5; i++) expect((await t.post('/api/auth/sign-in', wrong)).status).toBe(401);
    const blocked = await t.post('/api/auth/sign-in', { email: JO, password: PASSWORD });
    expect(blocked.status).toBe(429);
    expect(blocked.json()).toMatchObject({ code: 'RATE_LIMITED' });
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    // The owner, somewhere else, is not locked out.
    expect((await t.post('/api/auth/sign-in', { email: JO, password: PASSWORD }, { ip: '203.0.113.9' })).status).toBe(204);
  });

  test('sending the guesses all at once does not help', async () => {
    const answers = await Promise.all(Array.from({ length: 20 }, () => t.post('/api/auth/sign-in', wrong)));
    expect(answers.filter((a) => a.status === 401)).toHaveLength(5);
    expect(answers.filter((a) => a.status === 429)).toHaveLength(15);
  });

  test('spreading the guesses over many addresses is stopped per account', async () => {
    const answers = [];
    for (let i = 0; i < 31; i++) answers.push((await t.post('/api/auth/sign-in', wrong, { ip: `198.51.100.${i}` })).status);
    expect(answers.slice(0, 30).every((s) => s === 401)).toBe(true);
    expect(answers[30]).toBe(429);
  });

  test('resetting the password lets the owner back in after a lock-out', async () => {
    for (let i = 0; i < 5; i++) await t.post('/api/auth/sign-in', wrong);
    for (let i = 0; i < 26; i++) await t.post('/api/auth/sign-in', wrong, { ip: `198.51.100.${i}` });
    expect((await t.post('/api/auth/sign-in', { email: JO, password: PASSWORD }, { ip: '203.0.113.9' })).status).toBe(429);
    await t.post('/api/auth/forgot-password', { email: JO });
    await t.post('/api/auth/reset-password', { token: await t.linkTo(JO), password: 'brandnew42' });
    await signIn(t, JO, 'brandnew42');
  });

  test('a claimed forwarding address is ignored unless the proxy is trusted', async () => {
    const direct = await startApp({ TRUST_PROXY: '' });
    const answers = [];
    for (let i = 0; i < 6; i++) answers.push((await direct.post('/api/auth/sign-in', wrong, { ip: `192.0.2.${i}` })).status);
    await direct.stop();
    expect(answers).toEqual([401, 401, 401, 401, 401, 429]);
  });

  test('signing in normally never adds up to a block', async () => {
    for (let i = 0; i < 8; i++) await signIn(t, JO);
  });

  test('one inbox gets at most five emails an hour, known or not', async () => {
    for (const email of [JO, 'nobody@club.example']) {
      await t.owner.query('truncate rate_limits');
      const answers = [];
      for (let i = 0; i < 6; i++) answers.push((await t.post('/api/auth/forgot-password', { email })).status);
      expect(answers).toEqual([200, 200, 200, 200, 200, 429]);
    }
  });

  test('the counters hold no email or IP address', async () => {
    await t.post('/api/auth/sign-in', wrong);
    const { rows } = await t.owner.query('select key from rate_limits');
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toMatch(/jo@|127\.0\.0\.1/);
  });
});

describe('cross-site requests', () => {
  test('changes are refused from another origin, and from a cookie without an origin', async () => {
    const cookie = await signIn(t, JO);
    for (const headers of [{ origin: EVIL }, { origin: 'null' }, { origin: `${ORIGIN}.evil.example` }]) {
      const response = await t.post('/api/auth/sign-out', undefined, { cookie, headers });
      expect([response.status, response.json()]).toMatchObject([403, { code: 'ORIGIN_NOT_ALLOWED' }]);
    }
    const bare = await t.send({ method: 'POST', url: '/api/auth/sign-out', cookie });
    expect(bare.status).toBe(403);
    expect((await t.get('/api/me', cookie)).status).toBe(200);
  });

  test('another site cannot sign a visitor in to its own account', async () => {
    const response = await t.post('/api/auth/sign-in', { email: JO, password: PASSWORD }, { headers: { origin: EVIL } });
    expect(response.status).toBe(403);
    expect(response.cookies).toEqual([]);
  });

  test('only JSON is accepted, so a form cannot send a body', async () => {
    const body = JSON.stringify({ email: JO, password: PASSWORD });
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
      const response = await t.send({ method: 'POST', url: '/api/auth/sign-in', headers: { origin: ORIGIN, 'content-type': type }, payload: body });
      expect([response.status, response.json()]).toMatchObject([415, { code: 'UNSUPPORTED_MEDIA_TYPE' }]);
    }
  });

  test('CORS lets in the web app and nobody else', async () => {
    const preflight = (origin: string) => t.send({ method: 'OPTIONS', url: '/api/auth/sign-in', headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' } });
    const ours = await preflight(ORIGIN);
    expect(ours.status).toBe(204);
    expect(ours.headers).toMatchObject({ 'access-control-allow-origin': ORIGIN, 'access-control-allow-credentials': 'true' });
    expect((await preflight(EVIL)).headers['access-control-allow-origin']).toBeUndefined();

    const read = await t.send({ url: '/health', headers: { origin: EVIL } });
    expect(read.headers['access-control-allow-origin']).toBeUndefined();
    // The web app must be able to read refusals too, or it would report "offline".
    expect((await t.get('/api/me')).headers['access-control-allow-origin']).toBe(ORIGIN);
  });
});

describe('hostile input', () => {
  test('SQL in any field is only text', async () => {
    const attacks = [`' OR '1'='1`, `'; DROP TABLE users; --`, `jo@riverside.example' --`, `\\'; SELECT pg_sleep(5); --`];
    for (const attack of attacks) {
      expect((await t.post('/api/auth/sign-in', { email: attack, password: attack })).status).toBe(422);
      expect((await t.post('/api/auth/sign-in', { email: 'x@club.example', password: attack })).status).toBe(401);
      expect((await t.get('/api/me', attack)).status).toBe(401);
      expect((await t.get(`/api/auth/reset-password/${encodeURIComponent(attack)}`)).json()).toMatchObject({ code: 'RESET_INVALID' });
      expect((await t.post('/api/auth/verify-email', { token: attack })).json()).toMatchObject({ code: 'VERIFY_INVALID' });
    }
    expect((await t.owner.query('select 1 from users')).rowCount).toBe(1);
  });

  test('the wrong kinds of value are refused, never a crash', async () => {
    for (const payload of [{ email: { $ne: null }, password: { $ne: null } }, { email: [JO], password: [PASSWORD] }, { email: 1, password: true }, [], {}]) {
      const response = await t.post('/api/auth/sign-in', payload);
      expect([response.status, response.json()]).toMatchObject([422, { code: 'VALIDATION' }]);
    }
    expect((await t.post('/api/auth/sign-in')).status).toBe(422);
    expect((await t.post('/api/auth/reset-password', { token: ['x'], password: 'brandnew42' })).status).toBe(410);
  });

  test('unreadable, oversized and malformed requests get a short answer without internals', async () => {
    const raw = (payload: string) => t.send({ method: 'POST', url: '/api/auth/sign-in', headers: { origin: ORIGIN, 'content-type': 'application/json' }, payload });
    expect([(await raw('{"email":')).status, (await raw('{"email":')).json()]).toEqual([400, { code: 'BAD_REQUEST', message: 'The request could not be read.' }]);
    expect((await raw('{"__proto__":{"admin":true},"email":"a@b.example","password":"x"}')).status).toBe(401);
    expect(({} as { admin?: boolean }).admin).toBeUndefined();
    expect([(await raw(JSON.stringify({ email: JO, password: 'x'.repeat(20_000) }))).status]).toEqual([413]);
    const badUrl = await t.get('/api/auth/reset-password/%E0%A4%A');
    expect([badUrl.status, badUrl.json()]).toEqual([400, { code: 'BAD_REQUEST', message: 'The request could not be read.' }]);
  });
});

describe('what leaves the server', () => {
  test('every answer carries the security headers and is never cached', async () => {
    for (const response of [await t.get('/health'), await t.get('/api/me'), await t.get('/nowhere')]) {
      expect(response.headers).toMatchObject({
        'content-security-policy': "default-src 'none';frame-ancestors 'none'",
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'SAMEORIGIN',
        'referrer-policy': 'no-referrer',
        'cache-control': 'no-store',
      });
      expect(response.headers['strict-transport-security']).toContain('max-age=');
      expect(response.headers['x-powered-by']).toBeUndefined();
    }
  });

  test('the log has the events, and no secret or email', async () => {
    const cookie = await signIn(t, JO);
    await t.post('/api/auth/sign-in', wrong);
    await t.post('/api/auth/forgot-password', { email: JO });
    const token = await t.linkTo(JO);
    await t.get(`/api/auth/reset-password/${token}`);
    await t.post('/api/auth/reset-password', { token, password: 'brandnew42' });
    await t.get(`/api/nothing/${token}`, cookie);
    await t.settle();
    const log = t.logs.join('');
    for (const event of ['signed_in', 'sign_in_failed', 'password_reset_requested', 'password_reset']) expect(log).toContain(`"event":"${event}"`);
    expect(log).toContain('/api/auth/reset-password/:token');
    for (const secret of [cookie, token, PASSWORD, wrong.password, 'brandnew42', JO, '$argon2id']) expect(log).not.toContain(secret);
  });

  test('an unexpected error is logged without query values, and the client learns nothing', async () => {
    // The server's role loses a privilege, so a query fails in a way no code expects.
    await t.owner.query('revoke select on users from sportvenue_app');
    try {
      const response = await t.post('/api/auth/sign-in', { email: JO, password: PASSWORD });
      expect([response.status, response.json()]).toEqual([500, { code: 'INTERNAL', message: 'Something went wrong. Try again in a moment.' }]);
      const log = t.logs.join('');
      expect(log).toContain('permission denied for table users');
      expect(log).not.toContain(JO);
      expect(log).not.toContain(PASSWORD);
    } finally {
      await t.owner.query('grant select on users to sportvenue_app');
    }
  });
});

test('everything needs a session except the public routes, even addresses that do not exist', async () => {
  const cookie = await signIn(t, JO);
  for (const url of ['/', '/api/bookings', '/api/me/anything', '/API/ME', '/api/me/']) expect([url, (await t.get(url)).status]).toEqual([url, 401]);
  const missing = await t.get('/api/nothing-here', cookie);
  expect([missing.status, missing.json()]).toEqual([404, { code: 'NOT_FOUND', message: 'Not found.' }]);
});

test('a cookie that is not plain text is no session, and no crash', async () => {
  const response = await t.get('/api/me', encodeURIComponent('j:{"a":1}'));
  expect(response.status).toBe(401);
});

test('in production the cookie is Secure and tied to the host', async () => {
  const origin = 'https://app.sportvenue.example';
  const live = await startApp({ NODE_ENV: 'production', DATABASE_SSL: 'disable', WEB_ORIGIN: origin, SMTP_URL: 'smtp://unused.example', MAIL_FROM: 'SportVenue <a@b.example>' });
  const response = await live.post('/api/auth/sign-in', { email: JO, password: PASSWORD }, { headers: { origin } });
  await live.stop();
  expect(response.cookies).toEqual([
    { name: '__Host-sportvenue_session', value: expect.stringMatching(/^[\w-]{43}$/) as string, 'max-age': '604800', path: '/', expires: expect.any(String) as string, httponly: '', secure: '', samesite: 'Strict' },
  ]);
});

describe('a database connection lost in the middle of a transaction', () => {
  const inUse = () => t.db.$client.totalCount - t.db.$client.idleCount;

  test('fails that request only: the server keeps running and gets the connection back', async () => {
    // Hold the user's row, so the sign-in waits inside its transaction while its connection is cut.
    const lock = await t.owner.connect();
    await lock.query('begin');
    await lock.query('update users set phone = null');
    const pending = t.post('/api/auth/sign-in', { email: JO, password: PASSWORD });
    await t.settle();
    const cut = await t.db.$client.query(`select pg_terminate_backend(pid) from pg_stat_activity where usename = current_user and wait_event_type = 'Lock'`);
    await lock.query('rollback');
    lock.release();
    expect(cut.rowCount).toBe(1);
    const response = await pending;
    expect([response.status, response.json()]).toMatchObject([503, { code: 'UNAVAILABLE' }]);
    expect(inUse()).toBe(0);
    await signIn(t, JO);
  });

  test('also when it is lost as the transaction begins', async () => {
    const original = Reflect.get(pg.Client.prototype, 'query') as (...args: unknown[]) => unknown;
    const spy = vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (this: pg.Client, ...args: unknown[]) {
      const text = typeof args[0] === 'string' ? args[0] : (args[0] as { text?: string }).text;
      return (text === 'begin' ? Promise.reject(new Error('Connection terminated unexpectedly')) : original.apply(this, args)) as never;
    });
    const response = await t.post('/api/auth/sign-in', { email: JO, password: PASSWORD });
    spy.mockRestore();
    expect(response.status).toBe(503);
    expect(inUse()).toBe(0);
    await signIn(t, JO);
  });
});

test('when the database is down, requests get a 503 that names no internals, and the server keeps running', async () => {
  const down = await startApp({ DATABASE_URL: 'postgres://sportvenue_app:secret-pw@127.0.0.1:1/nowhere_test' });
  const expected = [503, { code: 'UNAVAILABLE', message: 'SportVenue is not available right now. Try again in a moment.' }];
  for (const response of [await down.get('/health'), await down.get('/api/me', 'some-cookie'), await down.post('/api/auth/sign-in', wrong)]) {
    expect([response.status, response.json()]).toEqual(expected);
  }
  expect((await down.get('/api/me')).status).toBe(401);
  expect(down.logs.join('')).not.toContain('secret-pw');
  await down.stop();
});
