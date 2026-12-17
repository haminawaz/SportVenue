import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import pg from 'pg';

import { buildApp } from '../../src/app.ts';
import { readConfig } from '../../src/config/env.ts';
import { createDatabase, inTransaction } from '../../src/db/client.ts';
import { seedSuperAdmin } from '../../src/modules/admin/seed.ts';
import { activateOwner } from '../../src/modules/auth/repository.ts';
import { findOffers } from '../../src/modules/billing/repository.ts';
import type { Message } from '../../src/mail/mailer.ts';
import { testEnv } from './env.ts';

export const ORIGIN = 'http://localhost:3000';
export const COOKIE = 'sportvenue_session';
export const PASSWORD = 'courts4ever';
export const OPERATOR = 'team@sportvenue.example';

type Mail = Message & { to: string };

type RequestOptions = {
  method?: string;
  url: string;
  /** An object is sent as JSON, a string as it is. */
  payload?: object | string;
  headers?: Record<string, string>;
  /** The session cookie's value. */
  cookie?: string;
  /** The visitor's address, as the trusted proxy in front of the test server reports it. */
  ip?: string;
};

type Layer = { route?: { path: string; stack: { method: string }[] }; slash?: boolean; handle: { stack?: Layer[] } };

/** Every route the app has, for example "PATCH /api/courts/:id". */
const listRoutes = (layers: Layer[]): string[] =>
  layers.flatMap((l) => (l.route ? l.route.stack.map((s) => `${s.method.toUpperCase()} ${l.route!.path}`) : listRoutes(l.handle.stack ?? [])));

/** "name=value; Max-Age=60; HttpOnly" as an object: { name, value, 'max-age': '60', httponly: '' }. */
function parseCookie(header: string): Record<string, string> {
  const [[name = '', value = ''] = [], ...attributes] = header.split('; ').map((part) => part.split('='));
  return { name, value, ...Object.fromEntries(attributes.map(([key = '', v = '']) => [key.toLowerCase(), v])) };
}

/**
 * The real app on the real test database, as the restricted role the server
 * uses, answering real HTTP requests. Only the mail server is replaced:
 * messages land in `mails`.
 */
export async function startApp(env: Record<string, string> = {}) {
  const urls = testEnv();
  const config = readConfig({ NODE_ENV: 'test', DATABASE_URL: urls.app, WEB_ORIGIN: ORIGIN, TRUST_PROXY: 'loopback', OPERATOR_EMAIL: OPERATOR, ...env });
  const db = createDatabase(config.database);
  const mails: Mail[] = [];
  const logs: string[] = [];
  const { app, auth, billing, jobs, settle } = await buildApp({
    config,
    db,
    mailer: { send: (to, message) => Promise.resolve(void mails.push({ to, ...message })) },
    logStream: { write: (line) => void logs.push(line) },
  });
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  /** The table owner, for setting up situations the server's own role cannot create. */
  const owner = new pg.Pool({ connectionString: urls.owner, max: 2 });

  /** Each test is another visitor, so a file full of fast tests does not run into the limit for one address. */
  let visitor = 1;

  async function send({ method = 'GET', url, payload, headers, cookie, ip }: RequestOptions) {
    const response = await fetch(base + url, {
      method,
      redirect: 'manual',
      headers: {
        ...(typeof payload === 'object' && { 'content-type': 'application/json' }),
        ...(cookie && { cookie: `${COOKIE}=${cookie}` }),
        'x-forwarded-for': ip ?? `10.0.0.${visitor}`,
        ...headers,
      },
      body: typeof payload === 'object' ? JSON.stringify(payload) : payload,
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    const body = bytes.toString();
    return {
      bytes,
      status: response.status,
      headers: Object.fromEntries(response.headers) as Record<string, string | undefined>,
      cookies: response.headers.getSetCookie().map(parseCookie),
      body,
      json: <T = unknown>() => JSON.parse(body) as T,
    };
  }

  /** Emails are sent after the response, so wait for one to arrive. */
  async function mailTo(to: string) {
    for (let i = 0; i < 100; i++) {
      const index = mails.findIndex((m) => m.to === to);
      if (index >= 0) return mails.splice(index, 1)[0]!;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`No email to ${to}`);
  }

  /** A change to plans or terms, made the way somebody who runs SportVenue would: with their name. */
  async function decide(statement: string, values: unknown[] = [], actor = 'Anna Admin') {
    const client = await owner.connect();
    try {
      await client.query('begin');
      await client.query(`select set_config('sportvenue.actor', $1, true)`, [actor]);
      await client.query(statement, values);
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  }

  /** The facility of the owner with this email, or null. */
  async function facilityOf(email: string) {
    const { rows } = await owner.query<{ id: string; facility_id: string }>('select id, facility_id from users where email = $1', [email]);
    return rows[0] ?? null;
  }

  /**
   * What the Super Admin panel does, but found by email: approves an owner who
   * is waiting and emails the link to choose a password. Null when nobody with
   * this email is waiting.
   */
  async function approve(email: string, actor = 'Owner approval') {
    const found = await facilityOf(email);
    const user = found && (await inTransaction(db, (tx) => activateOwner(tx, found.id, actor)));
    if (!user) return null;
    await auth.welcome(user);
    return { emailConfirmed: user.emailVerifiedAt !== null, plan: user.terms && { name: user.terms.plan, trialEnds: user.terms.renewsOn } };
  }

  /** Gives a facility a plan by its name, with the code the panel uses. A failed email fails the call, so a test sees it. */
  async function assign(email: string, planName: string, as: 'TRIALING' | 'ACTIVE', actor: string) {
    const found = await facilityOf(email);
    if (!found) return null;
    const plan = (await findOffers(db)).find((p) => p.name.toLowerCase() === planName.toLowerCase());
    if (!plan) throw new Error(`There is no plan "${planName}" that is approved and active.`);
    const { terms, mailError } = await billing.assignTo(found.facility_id, plan, as, actor);
    if (mailError) throw mailError as Error;
    return terms;
  }

  /** Renews a facility on the terms it has, with the code the panel uses. */
  async function renew(email: string, actor: string) {
    const found = await facilityOf(email);
    if (!found) return null;
    const { terms, mailError } = await billing.renewFor(found.facility_id, actor);
    if (mailError) throw mailError as Error;
    return terms;
  }

  // The migration creates no plan: the Super Admin makes the first one. The tests start from the one the demo had.
  if ((await owner.query('select 1 from plans')).rows.length === 0) {
    await decide(`insert into plans (name, price, currency, interval, trial_days, courts_limit, for_sign_ups, approved) values ('Starter', 79, 'USD', 'MONTH', 14, 4, true, false)`);
  }

  /** Plans and rules as the tests start from them, to put back after a test that changed them. */
  const settings: [string, string][] = [];
  for (const table of ['plans', 'opportunity_rules']) settings.push([table, JSON.stringify((await owner.query<{ all: object }>(`select jsonb_agg(x) as all from ${table} x`)).rows[0]!.all)]);
  async function empty() {
    await owner.query('truncate facilities, users, leads, rate_limits, super_admin cascade');
    for (const [table, rows] of settings) {
      await decide(`delete from ${table}`);
      await decide(`insert into ${table} select * from jsonb_populate_recordset(null::${table}, $1)`, [rows]);
    }
    await owner.query('truncate billing_changes');
    mails.length = 0;
    logs.length = 0;
    visitor = (visitor % 250) + 1;
  }

  const layers = (app.router as unknown as { stack: Layer[] }).stack;

  return {
    db,
    auth,
    billing,
    jobs,
    /** The routes for owners and visitors, and those of the Super Admin panel, which are mounted under /api/admin and so have their own short paths. */
    routes: layers.filter((l) => l.slash !== false).flatMap((l) => listRoutes([l])),
    adminRoutes: layers.filter((l) => l.slash === false).flatMap((l) => listRoutes([l])),
    owner,
    mails,
    logs,
    mailTo,
    send,

    /** The token in the link of the next email to this address. */
    async linkTo(to: string) {
      const token = /[?&]token=([\w-]+)/.exec((await mailTo(to)).text)?.[1];
      if (!token) throw new Error('That email has no link');
      return token;
    },

    /** As the web app sends them: with its origin. */
    post: (url: string, payload?: object, options: Omit<RequestOptions, 'url' | 'payload'> = {}) =>
      send({ method: 'POST', url, payload, ...options, headers: { origin: ORIGIN, ...options.headers } }),
    get: (url: string, cookie?: string) => send({ url, cookie, headers: { origin: ORIGIN } }),

    decide,
    approve,
    assign,
    renew,

    /** Gives background work time to finish, for checking that something was not sent. */
    settle: () => new Promise((resolve) => setTimeout(resolve, 150)),

    empty,

    async stop() {
      await new Promise((resolve) => server.close(resolve));
      await settle();
      await empty();
      await Promise.all([db.$client.end(), owner.end()]);
    },
  };
}

export type Harness = Awaited<ReturnType<typeof startApp>>;

/**
 * A booking's money that its records do not explain, in any booking, and credit
 * that does not add up. Always empty, whatever happened.
 */
export async function unexplainedMoney(t: Harness) {
  const { rows } = await t.owner.query<{ problem: string }>(`
    select 'booking ' || b.reference as problem from bookings b
    left join lateral (select coalesce(sum(amount), 0) as total from payments where booking_id = b.id) p on true
    left join lateral (
      select coalesce(sum(amount) filter (where kind = 'REFUND_DUE'), 0) as due, coalesce(sum(amount) filter (where kind = 'USED'), 0) as used,
        coalesce(sum(amount) filter (where kind = 'REFUNDED'), 0) as given, coalesce(sum(amount) filter (where kind = 'CREDITED'), 0) as credited
      from booking_adjustments where booking_id = b.id) a on true
    where b.amount_paid <> p.total or b.amount_refunded <> a.given or b.amount_credited <> a.credited
      or b.refund_due <> a.due - a.used - a.given - a.credited
      or b.refund_due <> greatest(0, p.total - a.given - a.credited - coalesce(b.cancel_charge, b.total))
    union all
    select 'credit ' || c.id from customer_credits c join booking_adjustments a on a.id = c.adjustment_id join bookings b on b.id = c.booking_id
    where a.kind <> 'CREDITED' or a.amount <> c.amount or b.customer_id <> c.customer_id or b.facility_id <> c.facility_id
      or c.used <> (select coalesce(sum(amount), 0) from credit_uses where credit_id = c.id) or c.remaining <> c.amount - c.used or c.remaining < 0
    union all
    select 'conversion without credit ' || a.id from booking_adjustments a where a.kind = 'CREDITED' and not exists (select from customer_credits c where c.adjustment_id = a.id)
    union all
    select 'payment ' || p.id from payments p where (p.method = 'CREDIT') <> exists (select from credit_uses u where u.payment_id = p.id)
      or (p.method = 'CREDIT' and p.amount <> (select sum(amount) from credit_uses u where u.payment_id = p.id))`);
  return rows.map((row) => row.problem);
}

/** What the "Get started" form sends. */
export const newOwner = (email: string) => ({
  name: 'Maria Lopez',
  facilityName: 'Riverside Padel',
  city: 'Austin',
  phone: '+1 (512) 555-0142',
  email,
  courts: '3-5',
  timezone: 'America/Chicago',
  currency: 'USD',
});

/** Everything from signing up to a password, the way it happens for real: sign up, confirm, be approved, set a password. */
export async function createVerifiedOwner(t: Harness, email: string) {
  const expectStatus = (response: { status: number; body: string }, status: number) => {
    if (response.status !== status) throw new Error(`Expected ${status}, got ${response.status}: ${response.body}`);
  };
  expectStatus(await t.post('/api/auth/register', newOwner(email)), 202);
  expectStatus(await t.post('/api/auth/verify-email', { token: await t.linkTo(email) }), 200);
  await t.approve(email);
  expectStatus(await t.post('/api/auth/reset-password', { token: await t.linkTo(email), password: PASSWORD }), 204);
  await t.mailTo(email);
  await t.mailTo(OPERATOR);
  // Setting up must not use up what the test itself is about.
  await t.owner.query('truncate rate_limits');
}

/** Signs in and returns the session cookie's value. */
export async function signIn(t: Harness, email: string, password = PASSWORD) {
  const response = await t.post('/api/auth/sign-in', { email, password });
  const cookie = response.cookies.find((c) => c.name === COOKIE);
  if (!cookie?.value) throw new Error(`Sign-in answered ${response.status}: ${response.body}`);
  return cookie.value;
}

type Json = Record<string, unknown>;

/** A signed-in owner's requests. Each checks the status and returns the answer. */
export async function asOwner(t: Harness, email: string) {
  await createVerifiedOwner(t, email);
  const cookie = await signIn(t, email);
  async function call<T>(method: string, url: string, payload: object | undefined, status: number) {
    const response = await t.send({ method, url, payload, cookie, headers: { origin: ORIGIN } });
    if (response.status !== status) throw new Error(`${method} ${url}: expected ${status}, got ${response.status} ${response.body}`);
    return (response.body ? response.json() : undefined) as T;
  }
  return {
    cookie,
    get: <T = Json>(url: string, status = 200) => call<T>('GET', url, undefined, status),
    post: <T = Json>(url: string, payload?: object, status = 201) => call<T>('POST', url, payload, status),
    patch: <T = Json>(url: string, payload: object, status = 200) => call<T>('PATCH', url, payload, status),
    put: <T = Json>(url: string, payload: object, status = 200) => call<T>('PUT', url, payload, status),
    delete: <T = Json>(url: string, status = 204) => call<T>('DELETE', url, undefined, status),
    /** Any status, for looking at refusals. */
    try: (method: string, url: string, payload?: object) => t.send({ method, url, payload, cookie, headers: { origin: ORIGIN } }),
  };
}

export type OwnerApi = Awaited<ReturnType<typeof asOwner>>;

export const COURT = { name: 'Court 1', sport: 'Padel', indoor: true, hourlyRate: 48, slotMinutes: 60 };
export const CUSTOMER = { name: 'James Carter', phone: '+1 (512) 555-0110', email: 'james@player.example' };

export const ADMIN_ORIGIN = 'http://localhost:3001';
export const ADMIN_COOKIE = 'sportvenue_admin_session';
export const ADMIN = { email: 'root@sportvenue.example', password: 'long-enough-1234' };

/** A request from the Super Admin panel: its origin, and its cookie if there is one. */
export const fromPanel = (t: Harness, cookie?: string) => (method: string, path: string, payload?: object, headers: Record<string, string> = {}) =>
  t.send({ method, url: `/api/admin${path}`, payload, headers: { origin: ADMIN_ORIGIN, ...(cookie && { cookie: `${ADMIN_COOKIE}=${cookie}` }), ...headers } });

export const seedAdmin = (input: Partial<typeof ADMIN & { resetPassword: boolean }> = {}) => seedSuperAdmin({ url: testEnv().owner, ssl: false, ...ADMIN, ...input });

/** The Super Admin, seeded and signed in. The app has to be started with ADMIN_ORIGIN. Each call checks the status and returns the answer. */
export async function asAdmin(t: Harness) {
  await seedAdmin();
  const response = await fromPanel(t)('POST', '/auth/sign-in', ADMIN);
  const cookie = response.cookies.find((c) => c.name === ADMIN_COOKIE)?.value;
  if (!cookie) throw new Error(`Admin sign-in answered ${response.status}: ${response.body}`);
  const send = fromPanel(t, cookie);
  async function call<T>(method: string, path: string, payload: object | undefined, statuses: number[]) {
    const answer = await send(method, path, payload);
    if (!statuses.includes(answer.status)) throw new Error(`${method} ${path}: got ${answer.status} ${answer.body}`);
    return (answer.body ? answer.json() : undefined) as T;
  }
  return {
    cookie,
    get: <T = Json>(path: string) => call<T>('GET', path, undefined, [200]),
    post: <T = Json>(path: string, payload?: object) => call<T>('POST', path, payload, [200, 201, 204]),
    put: <T = Json>(path: string, payload: object) => call<T>('PUT', path, payload, [200, 204]),
    /** Any status, for looking at refusals. */
    async refused(method: string, path: string, payload?: object) {
      const answer = await send(method, path, payload);
      return { status: answer.status, ...(answer.body ? answer.json<{ code: string; message: string; fieldErrors?: Record<string, string> }>() : {}) };
    },
  };
}

export type AdminApi = Awaited<ReturnType<typeof asAdmin>>;
