# Backend architecture

Phase 1 covers the database foundation and authentication. Nothing else is built yet.

Setup, commands and environment variables are in the [README](../README.md).

## What the web app already expects

The web app was finished first, so it sets the contract. The backend follows it.

| Fact in the web app | Where | Effect on the backend |
| --- | --- | --- |
| Auth paths are `/api/auth/sign-in`, `/api/auth/sign-out`, `/api/auth/forgot-password`, `/api/auth/reset-password` (GET with a token, and POST) and `/api/me` | `src/session/SessionProvider.tsx`, `src/features/marketing/api.ts` | Those paths are used instead of `/auth/login`, `/auth/logout` and `/auth/me` |
| Errors are read as `{ message, code, fieldErrors }`, with field errors only on 422 | `src/api/client.ts`, `src/api/errors.ts` | Every error has this shape |
| Reset links fail with 410 and `RESET_INVALID`, `RESET_EXPIRED` or `RESET_USED`, and last 30 minutes | `ResetPasswordScreen.tsx` | Used links are kept, so "used" and "invalid" can be told apart |
| The session needs a facility: id, name, time zone, currency | `src/session/types.ts` | A minimal `facilities` table is part of authentication |
| There is one role, `OWNER`, and one owner per facility | `src/domain/types.ts`, `src/session/types.ts` | One-value role enum; `users.facility_id` is unique |
| There is no sign-up form. "Get started" collects a sales lead and has no password field | `RequestDemoScreen.tsx` | Registration exists in the API but is off by default (see below) |
| There is no social login | all auth screens | OAuth is not built |

## Shape

One Node.js process, one PostgreSQL database. Modules are folders, not services.

```text
browser ── fetch, cookie ──> Express
                              │  middleware: headers, CORS, request limit, origin check, session guard
                              ▼
                            routes      HTTP only: validate input, set cookies, pick a status
                              ▼
                            service     the rules: limits, account checks, tokens, emails
                              ▼
                            repository  Drizzle queries and transactions
                              ▼
                            PostgreSQL
```

```text
backend/
  drizzle/                 generated SQL migrations (committed)
  scripts/                 setup-database.sql: roles, database, privileges
  src/
    server.ts              starts the process, shuts down cleanly
    app.ts                 builds the Express app: middleware and routes, in order
    config/env.ts          reads and validates the environment once
    db/                    pool, Drizzle client, migration runner
    db/schema/             one file per table
    http/                  errors, validation, CORS, headers, origin check, session guard
    lib/                   tokens, rate limits, background tasks
    mail/                  mail transport and the message texts
    modules/auth/          routes, schemas, service, repository, password, cookie, limits
    modules/health/        health check
  test/                    integration tests against a real PostgreSQL
```

A new module adds a folder under `src/modules` and one `app.use` line in `app.ts`, below the session guard.

### Libraries

| Need | Choice | Why |
| --- | --- | --- |
| HTTP server | Express 5 | Requested. Version 5 passes errors from async handlers to the error handler by itself |
| Cookies, CORS, headers | `cookie-parser`, `cors`, `helmet` | The standard Express middleware for each |
| Logging | Pino | Structured JSON lines, with control over how errors are written |
| Database | `pg` and Drizzle ORM | Requested. The pool is plain `pg` |
| Validation | Zod | Validates both requests and the environment |
| Password hashing | `@node-rs/argon2` | Argon2id, with prebuilt binaries and no install script |
| Rate limits | `rate-limiter-flexible` | Atomic counters in PostgreSQL, so limits survive restarts and are shared between instances |
| Email | Nodemailer | SMTP works with any provider |

**Why not a full auth framework?** Better Auth 1.7.30 was the main candidate. It writes the session token to the database unhashed, and it also stores each user's IP address and browser string. The requirement here is that a copy of the database must not contain usable tokens. Its endpoints also differ from the ones the web app calls. So established libraries do the security-sensitive work, and the code here only connects them: Argon2id for passwords, and random values and SHA-256 from Node's `crypto` for tokens.

## Database

```text
facilities 1 ── 1 users 1 ── n sessions
                       1 ── n user_tokens
rate_limits (standalone)
```

| Table | Holds | Notes |
| --- | --- | --- |
| `facilities` | `id`, `name`, `timezone`, `currency` | Only what a session needs. The facility module adds the rest later |
| `users` | `id`, `facility_id`, `email`, `password_hash`, names, `phone`, `role`, `status`, `email_verified_at` | `email` is unique and always lower case, enforced by a check constraint |
| `sessions` | `token_hash`, `user_id`, `expires_at` | Deleting a row revokes the session |
| `user_tokens` | `token_hash`, `user_id`, `purpose`, `expires_at`, `used_at` | Email verification and password reset links |
| `rate_limits` | `key`, `points`, `expire` | Keys are hashed, so no emails or IP addresses are stored |

Decisions:

- **`users.facility_id` is `NOT NULL` and unique.** The database guarantees that every account has the facility its session needs. Adding staff accounts later means dropping the unique constraint.
- **UUID keys** for users and facilities, so ids cannot be guessed or counted.
- **All timestamps are `timestamptz`.**
- **Deleting a user deletes its sessions and tokens.** Deleting a facility that still has a user is refused.
- **Tokens are stored only as SHA-256 hashes.** They are 256 random bits, so a fast hash is enough. Passwords are guessable, so they get Argon2id.
- **Sessions do not store an IP address or browser string.** Nothing uses them, so they are not collected.
- **Security events go to the log, not to a table.** No screen or rule reads them yet.
- **Transactions go through `inTransaction()` in `db/client.ts`.** Drizzle's own `db.transaction()` never returns a connection that is lost as the transaction begins, so enough of those would leave the server without any.

## Authentication

### Sessions and cookies

Signing in creates a random token. The browser gets it in a cookie, and the database gets its hash.

| Property | Development | Production |
| --- | --- | --- |
| Name | `sportvenue_session` | `__Host-sportvenue_session` |
| `HttpOnly` | yes | yes |
| `SameSite` | `Strict` | `Strict` |
| `Secure` | no (plain HTTP on localhost) | yes |
| Lifetime | `SESSION_TTL_DAYS`, 7 by default | the same |

- Every request looks the session up in the database. Signing out, resetting a password or disabling an account therefore takes effect on the next request.
- Signing in always issues a new token and deletes the session the browser had before.
- The expiry is fixed. Using the app does not extend it.
- A request with a dead session gets a 401, but the cookie stays. Clearing it could remove the new cookie of a sign-in that finished in the meantime.

The web app cannot see the cookie, so it keeps a marker in local storage that says whether there is a session. It is only a hint and grants nothing. Tabs use it to follow each other when one logs in or out. A log-out that has not reached the server leaves the marker at `signingOut`, and the next page load finishes it.

**Trade-off.** The web app used to keep an access token in `sessionStorage`, where any injected script could read it. A cookie marked `HttpOnly` cannot be read by scripts. In return, the browser now sends it automatically, so requests that change data need CSRF protection, and the API must be on the same site as the web app.

**Same site.** `SameSite=Strict` cookies travel only between addresses that share a registrable domain, for example `app.example.com` and `api.example.com`. A web app on `*.vercel.app` cannot sign in to an API on another domain.

**Mobile app.** It expects an access token rather than a cookie. The sessions table does not care how a token arrives, so a token response can be added when the mobile app is connected.

### CSRF

Three layers, all server-side:

1. `SameSite=Strict` on the cookie.
2. Every `POST`, `PUT`, `PATCH` and `DELETE` must come from `WEB_ORIGIN` if it has an `Origin` header. A request that has the session cookie and no `Origin` header is refused.
3. Bodies must be JSON, so an HTML form cannot send one.

### Who can do what

The order of `app.ts` decides. The few public routes come first, then the guard from `http/authenticate.ts`, then everything else. A route added below the guard needs a valid session, and so does an address that does not exist.

Handlers get the user, role and facility from `authOf(req)`. They never take a user id or facility id from the client to decide whose data it is. The role is loaded from the database on each request, so role checks can use it when a second role exists.

### Account enumeration

| Endpoint | What an outsider sees |
| --- | --- |
| Sign in | The same message for an unknown email and a wrong password. A dummy hash is checked when the account does not exist, so both take the same time |
| Forgot password, resend verification | Always `200 {}`. The email is prepared after the answer is sent |
| Register | Always `202 {}`. If the email is taken, nothing changes and its owner gets an email saying so |

"This account is not active" and "Confirm your email first" appear only after the correct password.

### Rate limits

| Action | Limit |
| --- | --- |
| Any request | 300 a minute per IP address (in memory, per instance) |
| Sign in | 5 failures in 15 minutes per email and IP address; 50 per IP address; 30 an hour per email |
| Register | 5 an hour per IP address |
| Password reset and verification emails | 5 an hour per email; 20 an hour per IP address |
| Using a reset or verification link | 30 in 15 minutes per IP address |

Attempts are counted before the password is checked, so many requests at once cannot get past a limit. IPv6 addresses are counted by their /64 network.

**Known weakness.** Someone with about six addresses can use up an owner's 30 attempts, and do it again every hour. The owner then cannot sign in, even with the right password. Resetting the password lifts the block, but five requests from the attacker also use up the hour's reset emails. Without this limit, guessing from many addresses would be unlimited. Recognising browsers that have signed in before would solve both, and is not built.

### Registration

`POST /api/auth/register` works and is tested, but it answers `403 REGISTRATION_CLOSED` unless `ALLOW_REGISTRATION=true`. The website tells owners that SportVenue sets up their account with them, so an open sign-up would contradict the product. Opening it, and adding a sign-up page, is a product decision.

**Do not switch it on in production as it is.** Someone could register another person's email with a password of their own. If that person then presses "Confirm my email", the stranger's password opens an account in their name. Confirming proves who owns the inbox, not who chose the password. A sign-up that sets the password from the emailed link does not have this problem.

### Emails

Messages are plain text and never include anything a visitor typed, such as a name. Otherwise anyone could register with someone else's address and use SportVenue to send them a message.

## Errors and logs

Every error is `{ "code": "...", "message": "..." }`, plus `fieldErrors` on a 422. Unexpected errors are logged and answered with a generic 500. A database that cannot be reached is a 503.

The log has the method, the route pattern, the status and the time taken. Security events add the user id, and refused ones the IP address. The log never has the URL, because reset links carry their token in it. It never has bodies, cookies, emails or query parameters either. Drizzle puts query parameters in its error messages, so only the underlying PostgreSQL error is logged.

## Not in Phase 1

Profile editing (`PATCH /api/me`), the lead form (`POST /api/leads`), bookings, courts, customers, payments, pricing, notifications, billing and the help assistant. With the live API switched on, those screens show their error states. The web app therefore stays in mock mode by default.
