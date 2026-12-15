# SportVenue backend

The API for the SportVenue web app: Node.js, Express 5, TypeScript, PostgreSQL and Drizzle ORM.

Phase 1 has the database foundation and authentication. Other features are not built yet. [docs/architecture.md](docs/architecture.md) explains the design, the database schema and the security decisions.

## Set up for local development

You need Node.js 22.12 or newer and PostgreSQL. It was tested with PostgreSQL 17.

1. Install the packages. Run every command here from the `backend` folder.

   ```bash
   npm install
   ```

2. Create the database and its two roles, as a PostgreSQL administrator. The script asks for a new password for each role, and does not show it as you type.

   ```bash
   psql -U postgres -h localhost -v db=sportvenue_dev -f scripts/setup-database.sql
   ```

   On Windows, `psql` is in `C:\Program Files\PostgreSQL\17\bin`.

3. Copy `.env.example` to `.env`, and put the two passwords where it says `CHANGE_ME`.

4. Create the tables, then start the server.

   ```bash
   npm run db:migrate
   npm run dev
   ```

   `http://localhost:4000/health` answers `{"status":"ok"}` when the server and the database work.

5. Point the web app at it: see "Use the live API" in [WebApp/README.md](../WebApp/README.md).

### Create the first account

There is no sign-up page, so create an account through the API. `.env.example` allows this in development. On Windows, run this in Git Bash.

```bash
curl -X POST http://localhost:4000/api/auth/register -H "Content-Type: application/json" -d '{"email":"you@example.com","password":"choose-1-password","firstName":"Your","lastName":"Name","facilityName":"Your Club","timezone":"America/New_York","currency":"USD"}'
```

Without a mail server, emails are written to `.outbox/` as text files. Open the link in the newest one to confirm the address, then log in.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the server and restarts it on changes |
| `npm run build`, `npm start` | Compiles to `dist/`, and runs the compiled server |
| `npm run typecheck`, `npm run lint` | Checks types and code style |
| `npm test` | Runs all tests. Needs the test database |
| `npm run test:unit` | Runs the tests that need no database |
| `npm run db:generate -- --name what_changed` | Writes a migration for your schema changes |
| `npm run db:check` | Checks that the migration files are consistent |
| `npm run db:migrate` | Applies new migrations |
| `npm run db:migrate:deploy` | The same, from the compiled code, for production |

### Change the schema

1. Edit the files in `src/db/schema/`.
2. Run `npm run db:generate -- --name what_changed`.
3. Read the new SQL file in `drizzle/`. Look for anything that drops or rewrites data.
4. Run `npm run db:migrate`, then `npm test`.
5. Commit the schema and the whole `drizzle/` folder together.

Never edit a migration that has been applied anywhere. Write a new one.

## Tests

The integration tests send real requests to the app and use a real PostgreSQL database. **They empty every table**, so they refuse any database whose name does not end in `_test`.

Create the test database once, with the same roles:

```bash
psql -U postgres -h localhost -v db=sportvenue_test -f scripts/setup-database.sql
```

Then create `.env.test`, which Git ignores:

```bash
DATABASE_URL=postgres://sportvenue_app:CHANGE_ME@localhost:5432/sportvenue_test
MIGRATION_DATABASE_URL=postgres://sportvenue_owner:CHANGE_ME@localhost:5432/sportvenue_test
```

The tests apply the migrations themselves.

## Environment variables

Wrong or missing values stop the server at startup, with a message that names the variable.

| Variable | Default | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `production` | `development`, `test` or `production`. Unset means production, the strictest |
| `HOST`, `PORT` | `127.0.0.1`, `4000` | Where the server listens. In a container, set `HOST=0.0.0.0` |
| `LOG_LEVEL` | `info` | `fatal`, `error`, `warn`, `info`, `debug` or `silent` |
| `DATABASE_URL` | required | Connection for the server, as `sportvenue_app` |
| `DATABASE_POOL_MAX` | `10` | Most connections one server process opens |
| `DATABASE_SSL` | `verify` in production, otherwise `disable` | `verify` uses TLS and checks the certificate. `disable` in production starts with a warning in the log. For a private certificate authority, also set Node's `NODE_EXTRA_CA_CERTS` |
| `MIGRATION_DATABASE_URL` | required for migrations | Connection as `sportvenue_owner`. Keep it out of the server's own environment |
| `WEB_ORIGIN` | required | The web app's address, without a path. The only site allowed to call the API, and where emailed links point |
| `TRUST_PROXY` | none; required in production | The reverse proxies in front: their addresses or ranges, or how many there are. `0` means there is none. See [Deploy](#deploy) |
| `SESSION_TTL_DAYS` | `7` | How long a sign-in lasts, 1 to 30. The web app's Cookie Policy and Privacy Policy say 7 days, so change them together |
| `ALLOW_REGISTRATION` | `false` | `true` lets anyone create an account through the API. Keep it `false` in production: [architecture.md](docs/architecture.md#registration) says why |
| `SMTP_URL` | required in production | Mail server, as `smtps://USER:PASSWORD@HOST:465` or `smtp://USER:PASSWORD@HOST:587`. Production always uses TLS, so options after a `?` are refused. Write special characters in the password in URL form, such as `%40` for `@` |
| `MAIL_FROM` | required in production | Sender, as `SportVenue <address@your-domain>` |

## API

Requests and responses are JSON. Requests that change something must come from `WEB_ORIGIN`.

| Endpoint | Body | Success | Errors of its own |
| --- | --- | --- | --- |
| `POST /api/auth/sign-in` | `email`, `password` | `204`, sets the session cookie | `401` `BAD_CREDENTIALS`, `EMAIL_NOT_VERIFIED` (also sends a new link) or `ACCOUNT_DISABLED` |
| `POST /api/auth/sign-out` | none | `204`, clears the cookie | none |
| `GET /api/me` | none | `200` with `user` and `facility` | `401` `UNAUTHENTICATED` |
| `POST /api/auth/forgot-password` | `email` | `200 {}`, whether or not the account exists | none |
| `GET /api/auth/reset-password/:token` | none | `200` with the masked `email` | `410` `RESET_INVALID`, `RESET_EXPIRED` or `RESET_USED` |
| `POST /api/auth/reset-password` | `token`, `password` | `204`, signs out every device | the same `410`s |
| `POST /api/auth/register` | `email`, `password`, `firstName`, `lastName`, `phone` (optional), `facilityName`, `timezone`, `currency` | `202 {}`, whether or not the email is taken | `403` `REGISTRATION_CLOSED` |
| `POST /api/auth/verify-email` | `token` | `204` | `410` `VERIFY_INVALID`, `VERIFY_EXPIRED` or `VERIFY_USED` |
| `POST /api/auth/resend-verification` | `email` | `200 {}`, whether or not the account exists | none |
| `GET /health` | none | `200 {"status":"ok"}` | `503` when the database is down |

Errors look like this. `fieldErrors` comes only with a `422`.

```json
{ "code": "VALIDATION", "message": "Enter a valid email address.", "fieldErrors": { "email": "Enter a valid email address." } }
```

Any endpoint can also answer `400` (unreadable request), `403` `ORIGIN_NOT_ALLOWED`, `413` (over 16 KB), `415` (not JSON), `429` `RATE_LIMITED` (with `Retry-After`), `500` or `503`. Without a session, every other address answers `401`.

Passwords need 8 to 128 characters, with at least one letter and one number.

## Deploy

1. **Give the API an address on the web app's site**, such as `api.example.com` for `app.example.com`. Browsers do not send the session cookie between unrelated domains.
2. **Serve it over HTTPS.** Browsers refuse the production cookie without it. TLS normally ends at the reverse proxy.
3. **Set `TRUST_PROXY` to match the proxies in front.** Too narrow, every visitor seems to have the proxy's address, and one of them can use up the rate limits for everybody. Too broad, visitors can fake their address and avoid the limits.
4. **Keep tokens out of access logs.** The reset and confirmation links carry one in `/reset-password?token=` and `/verify-email?token=` on the web app's host, and in `/api/auth/reset-password/` on this one. Remove them from the logs of both hosts and their proxies. This server does not log them.
5. **Set up email with a real provider.** You need an SMTP account, and a sending domain with the SPF, DKIM and DMARC records the provider asks for. Then request a password reset and check that it arrives.
6. **Run `scripts/setup-database.sql` once** on the production database server. Managed services may need small changes, because their administrator is not a full superuser. This has not been tested on one.
7. **On each release:** run `npm ci`, `npm run build` and `npm run db:migrate:deploy`, then restart the server. Only the migration step needs `MIGRATION_DATABASE_URL`. After that, `npm ci --omit=dev` leaves out the development packages.
8. **Run it as a long-lived process.** It sends emails after answering, so a platform that stops the process between requests would lose them. On `SIGTERM` it finishes open requests and emails first.
9. **Back up the database**, and practise restoring it. Nothing here does that for you.
10. **Turn off mock data in the web app.** Set `NEXT_PUBLIC_USE_MOCKS=0` and `NEXT_PUBLIC_API_URL`, then rebuild it.
