import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import pg from 'pg';

import { buildApp } from '../../src/app.ts';
import { readConfig } from '../../src/config/env.ts';
import { createDatabase } from '../../src/db/client.ts';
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

type Layer = { route?: { path: string; stack: { method: string }[] }; handle: { stack?: Layer[] } };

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
  const { app, auth, jobs, settle } = await buildApp({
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

  async function send({ method = 'GET', url, payload, headers, cookie, ip }: RequestOptions) {
    const response = await fetch(base + url, {
      method,
      redirect: 'manual',
      headers: {
        ...(typeof payload === 'object' && { 'content-type': 'application/json' }),
        ...(cookie && { cookie: `${COOKIE}=${cookie}` }),
        ...(ip && { 'x-forwarded-for': ip }),
        ...headers,
      },
      body: typeof payload === 'object' ? JSON.stringify(payload) : payload,
    });
    const body = await response.text();
    return {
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

  return {
    db,
    auth,
    jobs,
    routes: listRoutes((app.router as unknown as { stack: Layer[] }).stack),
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

    /** Gives background work time to finish, for checking that something was not sent. */
    settle: () => new Promise((resolve) => setTimeout(resolve, 150)),

    async empty() {
      await owner.query('truncate facilities, users, leads, rate_limits cascade');
      mails.length = 0;
      logs.length = 0;
    },

    async stop() {
      await new Promise((resolve) => server.close(resolve));
      await settle();
      await Promise.all([db.$client.end(), owner.end()]);
    },
  };
}

export type Harness = Awaited<ReturnType<typeof startApp>>;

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
  await t.auth.activate(email);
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
