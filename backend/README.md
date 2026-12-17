# SportVenue backend

The API for the SportVenue web app and the Super Admin panel: Node.js, Express 5, TypeScript, PostgreSQL and Drizzle ORM.

It covers everything the web app does: accounts, facility, courts, customers, bookings, payments, pricing, analytics, opportunities, notifications, billing and the help assistant. Under `/api/admin` it serves the panel in `../SuperAdmin`, for whoever runs SportVenue.

- [docs/architecture.md](docs/architecture.md): the design, the database schema, the business rules and the security decisions.
- [docs/web-app-map.md](docs/web-app-map.md): which screen calls which endpoint and uses which tables.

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

   The first run creates the whole schema from the one migration in `drizzle/`. It adds no plan and no other sample data, apart from the opportunity rules the daily check needs.

   `http://localhost:4000/health` answers `{"status":"ok"}` when the server and the database work.

5. Start the web app: `npm install` and `npm run dev` in `WebApp`. In development it already points at `http://localhost:4000`.

### Create the Super Admin

There is exactly one, and only this command can make it. No page and no endpoint can.

1. Put the email and a password of your own in a new file, `.env.seed`, next to `.env`. Git ignores it. The password needs at least 12 characters, with a letter and a number.

   ```bash
   SUPER_ADMIN_EMAIL=
   SUPER_ADMIN_PASSWORD=
   ```

   Put the value in single quotes if it has a `#` or a space in it. Environment variables with these names work too.

2. Create the account. This uses `MIGRATION_DATABASE_URL`.

   ```bash
   npm run admin:seed
   ```

3. Delete `.env.seed`. Nothing needs the password any more: the database has only its Argon2id hash.

4. Check that `.env` has `ADMIN_ORIGIN=http://localhost:3001`, restart the server, and start the panel as [its README](../SuperAdmin/README.md) says.

Running the command again changes nothing, also with another email or password. Change the password in the panel, under Account Settings. If it is lost, put the email and a new password in `.env.seed` again and run `npm run admin:seed -- --reset-password`. That also ends every session of the panel, and is written to the audit log. There is no way to read the old password.

### Create the first owner

1. Open `http://localhost:3000/request-demo` and fill in the "Get started" form. This creates the owner, who is not active yet.
2. Approve the owner in the panel, under Approvals. Without the panel, this does the same:

   ```bash
   npm run owner:activate -- you@example.com "Your name"
   ```

3. Open the link in the email "Your SportVenue account is active", choose a password and log in.

Without a mail server, emails are written to `.outbox/` as text files, so open the newest one there.

Every owner needs this approval. Their request is saved in `facilities` (`signup_courts`, `signup_note`) and `users` (`status = 'PENDING'`), and emailed to `OPERATOR_EMAIL` if that is set.

### Plans and opportunity rules

The plan for new facilities and the limits for opportunities are in the tables `plans` and `opportunity_rules`. **A new database has no plan**: the Super Admin creates the first one in the panel and chooses it for new owners. Until then, new facilities get none: they have no limits and no trial that ends. The opportunity rules start with sample values, marked `approved = false`. Decide on them before launch, in the panel under Plans and Opportunity Settings. [Business settings](docs/architecture.md#business-settings) has the rules.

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
| `npm run admin:seed` | Creates the one Super Admin account, if there is none. With `-- --reset-password` it replaces a lost password |
| `npm run owner:activate -- EMAIL "Your name"` | Approves an owner who signed up, starts their trial and emails them a link to choose a password |
| `npm run plan:renew -- EMAIL "Your name"` | Renews a facility on the terms it has, once its payment has arrived. Also turns a trial into the paid plan |
| `npm run plan:assign -- EMAIL "Plan" active "Your name"` | Gives a facility a plan with the terms that plan has now. `trial` instead of `active` starts a new trial |
| `admin:seed:deploy`, `owner:activate:deploy`, `plan:renew:deploy`, `plan:assign:deploy` | The same, from the compiled code, for production |

The panel does what the `owner` and `plan` commands do, and more. They stay for when the panel is not at hand. Only the panel writes to the audit log. Both write to `billing_changes`.

### Change the schema

1. Edit the files in `src/db/schema/`.
2. Run `npm run db:generate -- --name what_changed`.
3. Read the new SQL file in `drizzle/`. Look for anything that drops or rewrites data.
4. Run `npm run db:migrate`, then `npm test`.
5. Commit the schema and the whole `drizzle/` folder together.

Never edit a migration that has been applied anywhere. Write a new one.

`0000_initial_schema.sql` creates everything. Its first part is generated from `src/db/schema/`. The part after "Written by hand" is what Drizzle cannot generate: the rule against double bookings, the triggers that keep money and decisions permanent, and the opportunity rules. For a change like that, run `npm run db:generate -- --custom --name what_changed` and write the SQL yourself.

### Upgrade a development database

Before the first release, the nine development migrations (`0000_init` to `0008_super_admin`) were merged into `0000_initial_schema.sql`. Nothing in a database has to change for that:

- **A database that had all nine** counts as up to date: the new migration carries the time of the last old one, which is what Drizzle compares. `npm run db:migrate` applies nothing, and keeps every row.
- **A database that stopped before `0008`** is refused with a message, and nothing changes. Bring it up to date with the old migrations first, from the commit before they were merged, then come back:

  ```bash
  git worktree add ../sportvenue-old 24a1465
  cd ../sportvenue-old/backend && npm ci && npm run db:migrate
  cd - && git worktree remove ../sportvenue-old
  ```

  It needs the same `.env`. Or create a new, empty database instead.

To see which case a database is in, compare `select max(created_at) from drizzle.__drizzle_migrations` with `1797406387269`, the time of the last old migration.

### If a migration goes wrong

All migrations that are waiting run in one transaction. If one fails, nothing changes, so fix it and run the command again.

There are no "down" migrations. To go back after a migration has succeeded, either write a new migration that undoes it, or restore the backup you made before the release. A restore loses everything saved since then.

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
| `ADMIN_ORIGIN` | none | The Super Admin panel's address, without a path: the only site allowed to call `/api/admin`. Must differ from `WEB_ORIGIN`, and use HTTPS in production. Empty means the admin API does not exist |
| `ADMIN_SESSION_TTL_HOURS` | `8` | How long a sign-in to the panel lasts, 1 to 24 |
| `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD` | required for `admin:seed` | The account to create. Only that command reads them. Keep them out of the server's environment |
| `TRUST_PROXY` | none; required in production | The reverse proxies in front: their addresses or ranges, or how many there are. `0` means there is none. See [Deploy](#deploy) |
| `SESSION_TTL_DAYS` | `7` | How long a sign-in lasts, 1 to 30. The web app's Cookie Policy and Privacy Policy say 7 days, so change them together |
| `SMTP_URL` | required in production | Mail server, as `smtps://USER:PASSWORD@HOST:465` or `smtp://USER:PASSWORD@HOST:587`. Production always uses TLS, so options after a `?` are refused. Write special characters in the password in URL form, such as `%40` for `@` |
| `MAIL_FROM` | required in production | Sender, as `SportVenue <address@your-domain>` |
| `OPERATOR_EMAIL` | none | The inbox of whoever runs SportVenue. Told about sign-ups, demo and quote requests. If it is empty in production, the server starts with a warning |

## API

Requests and responses are JSON. Requests that change something must come from `WEB_ORIGIN`, and under `/api/admin` from `ADMIN_ORIGIN`. [docs/web-app-map.md](docs/web-app-map.md) shows where each endpoint is used.

### Open to visitors

| Endpoint | Body | Success | Errors of its own |
| --- | --- | --- | --- |
| `POST /api/auth/register` | `name`, `facilityName`, `city`, `phone`, `email`, `courts`, `note` (optional), `timezone`, `currency` | `202 {}`, whether or not the email is taken | none |
| `POST /api/leads` | the same without `timezone` and `currency`, plus `intent`: `demo` or `quote` | `201` with `id` | none |
| `POST /api/auth/verify-email` | `token` | `200` with `status`: `PENDING` or `ACTIVE` | `410` `VERIFY_INVALID`, `VERIFY_EXPIRED` or `VERIFY_USED` |
| `POST /api/auth/resend-verification` | `email` | `200 {}`, whether or not the account exists | none |
| `POST /api/auth/sign-in` | `email`, `password` | `204`, sets the session cookie | `401` `BAD_CREDENTIALS`, `EMAIL_NOT_VERIFIED` (also sends a new link) or `ACCOUNT_DISABLED` |
| `POST /api/auth/sign-out` | none | `204`, clears the cookie | none |
| `POST /api/auth/forgot-password` | `email` | `200 {}`, whether or not the account exists | none |
| `GET /api/auth/reset-password/:token` | none | `200` with the masked `email` | `410` `RESET_INVALID`, `RESET_EXPIRED` or `RESET_USED` |
| `POST /api/auth/reset-password` | `token`, `password` | `204`, signs out every device | the same `410`s |
| `GET /health` | none | `200 {"status":"ok"}` | `503` when the database is down |

### Only with a session

Every one of these works on the signed-in owner's own facility. An id that belongs to another facility answers `404`, the same as one that does not exist.

| Endpoint | What it does | Errors of its own |
| --- | --- | --- |
| `GET`, `PATCH /api/me` | The owner and their facility. A new email takes over once it is confirmed, and is `pendingEmail` until then | |
| `GET`, `PUT /api/me/notification-preferences` | The switches in Settings | |
| `GET`, `PATCH /api/facility` | Profile and booking settings | |
| `PUT /api/facility/hours` | Opening hours, all seven days at once | |
| `GET /api/courts?status=` | Courts with today's use, upcoming bookings and 30-day revenue | |
| `POST /api/courts` | Adds a court | `409` `PLAN_LIMIT` |
| `GET`, `PATCH`, `DELETE /api/courts/:id` | One court | `409` `HAS_BOOKINGS` on delete |
| `GET /api/courts/:id/availability?date=` | The day in slots: free, booked, past or closed | |
| `GET /api/customers?q=&filter=&sort=` | Customers, in pages | |
| `POST /api/customers` | Adds a customer, with a first `note` if given | |
| `GET`, `PATCH`, `DELETE /api/customers/:id` | One customer. `PATCH {"status"}` alone activates or deactivates | `409` `HAS_BOOKINGS` on delete |
| `POST /api/customers/:id/notes`, `DELETE /api/customers/:id/notes/:noteId` | Notes | |
| `GET /api/bookings?from=&to=&courtId=&customerId=&status=&q=&order=` | Bookings, in pages | |
| `POST /api/bookings/quote` | The price of a slot, with or without a discount. With `bookingId`, what moving that booking there would cost, and what would then be owed or due back. Saves nothing | |
| `POST /api/bookings` | Books a slot. The server works out the price | `409` `SLOT_TAKEN`, `COURT_UNAVAILABLE` |
| `GET`, `PATCH /api/bookings/:id` | One booking with its history, payments and adjustments. `PATCH` changes the customer or the notes | `409` |
| `POST /api/bookings/:id/reschedule` | Moves it and prices it again | `409` `SLOT_TAKEN`, `COURT_UNAVAILABLE` |
| `POST /api/bookings/:id/cancel` | Frees the slot. `payment` says what happens to what was paid: `KEEP`, `REFUNDED` (already given back) or `DUE` | `409` |
| `POST /api/bookings/:id/refunds` | Records that money was given back, up to `refundDue`. Sends nothing | `409` `NOTHING_DUE` |
| `POST /api/bookings/:id/credits` | Turns what is due back into credit. Needs `agreed: true` | `409` `NOTHING_DUE` |
| `POST /api/bookings/:id/credit-payments` | Pays with the customer's credit, the oldest first | `409` `NO_CREDIT` |
| `GET /api/customers/:id/credits` | The balance, and each credit with its source and what it paid for | |
| `POST /api/bookings/:id/status` | `COMPLETED`, `NO_SHOW` or `CONFIRMED` | `409` |
| `POST /api/bookings/:id/payment-reminders` | Emails the customer what they owe | `409` `ALREADY_PAID`, `NO_EMAIL`; `503` `MAIL_UNAVAILABLE` |
| `GET`, `POST /api/payments`, `GET /api/payments/:id` | Payments received. `POST` records one, up to the balance | `409` on a cancelled booking |
| `GET /api/payments/outstanding?sort=&customerId=` | Bookings not paid in full | |
| `GET`, `POST /api/pricing/rules`, `GET`, `PATCH`, `DELETE /api/pricing/rules/:id` | Special rates | `409` when two overlap |
| `GET`, `POST /api/pricing/discounts`, `GET`, `PATCH`, `DELETE /api/pricing/discounts/:id` | Discounts | `409` on delete when it has been used |
| `GET /api/pricing/history` | Every price change, in pages | |
| `GET /api/analytics?startDate=&endDate=` | The dashboard report, compared with an earlier period | |
| `GET /api/opportunities?status=`, `GET /api/opportunities/:id` | Suggestions from the daily check | |
| `POST /api/opportunities/:id/start`, `/resolve`, `/dismiss`, `/reopen` | Moves one along, with an optional `note` | `409` |
| `GET /api/notifications?filter=&type=`, `GET /api/notifications/:id`, `GET /api/notifications/unread-count` | The notification list | |
| `POST /api/notifications/:id/read`, `/unread`, `POST /api/notifications/read-all` | Marks them | |
| `GET /api/billing/subscription` | The facility's terms, whether they have `ended`, courts used and invoices | |
| `GET /api/billing/plans` | Approved plans that are on offer | |
| `GET /api/export` | Everything the facility has, as a ZIP of CSV files. At most 10 an hour | |
| `POST /api/billing/requests` | Asks to renew (no `planId`, or that of the plan the facility has) or for another plan. Asking again replaces the open request. Changes nothing by itself: the Super Admin answers it | |
| `GET`, `POST /api/help/chats`, `GET`, `DELETE /api/help/chats/:id`, `POST /api/help/chats/:id/messages` | The help assistant's history, at most 10 chats for each owner | `409` `HELP_CHAT_LIMIT` |

### Only for the Super Admin

All of these are under `/api/admin`, which has its own cookie. An owner's session opens none of them. Without the Super Admin's session, everything except signing in and out answers `401`.

| Endpoint | What it does | Errors of its own |
| --- | --- | --- |
| `POST /auth/sign-in` | `email`, `password`. `204`, sets the cookie | `401` `BAD_CREDENTIALS`, the same for a wrong email and a wrong password |
| `POST /auth/sign-out` | `204`, ends the session | |
| `GET /me` | The email, and when the password was last changed | |
| `POST /me/password` | `currentPassword`, `newPassword`, `confirmPassword`. Ends every other session and gives this browser a new one | |
| `GET /dashboard` | How many owners and subscriptions there are of each kind | |
| `GET /owners?q=&status=&approval=&from=&to=&phase=&planId=&requested=&sort=` | Owners with their facility and plan, in pages | |
| `GET /owners/:id` | One owner: account, facility, terms and open request | |
| `POST /owners/:id/approve` | Lets the owner in, starts the trial and emails the link for a password. Answers `{ emailSent }` | `409` `OWNER_STATUS` |
| `POST /owners/:id/reject` | Says no to somebody who waits, by email. Optional `reason`, for the audit log only | `409` `OWNER_STATUS` |
| `POST /owners/:id/suspend`, `/reactivate` | Locks an approved owner out, or lets them in again. Data and terms stay as they are | `409` `OWNER_STATUS` |
| `GET /owners/:id/subscription/history` | Every change of the terms, in pages | |
| `POST /owners/:id/subscription/assign` | `planId`, `as` (`ACTIVE` or `TRIALING`), `version`, `requestedAt`. Also answers the open request | `409` `CHANGED`, `PLAN_NOT_OFFERED`, `OWNER_STATUS` |
| `POST /owners/:id/subscription/renew` | `version`, `requestedAt`. Also answers the open request | `409` `CHANGED`, `NO_PLAN`, `OWNER_STATUS` |
| `POST /owners/:id/subscription/cancel` | `version`, optional `reason` | `409` `CHANGED`, `NOTHING_TO_CANCEL`, `OWNER_STATUS` |
| `GET /renewal-requests?q=&status=` | What owners asked for, in pages: the owner, the facility, its plan and dates today, the plan that was asked for, and when. `status` is `OPEN` (the default, longest waiting first) or `ANSWERED` (latest first) | |
| `GET`, `POST /plans`, `PUT /plans/:id` | Plans. One that is made here is approved. Editing does not approve one | |
| `POST /plans/:id/approve`, `/activate`, `/deactivate` | | `409` |
| `PUT /plans/for-new-owners` | `planId`, or `null` for none | `409` `PLAN_NOT_OFFERED` |
| `GET /opportunity-rules`, `PUT /opportunity-rules/:kind` | When opportunities are raised. Saving also approves | |
| `GET /audit?q=&action=&targetId=&from=&to=` | The audit log, in pages. There is nothing to change or delete an entry | |

`version` is `subscription.version` from `GET /owners/:id`, or `null` without a plan. It says which terms were on the screen, so a second click cannot renew twice.

`requestedAt` is `request.at` from the same answer, or `null` without an open request. It says which request was on the screen. If the owner has asked for something else since, the answer is `409` `CHANGED`, and their request stays open. See [Renewal requests](docs/architecture.md#renewal-requests).

Lists in pages answer `{ items, nextCursor, total }`. Pass `nextCursor` back as `cursor` for the next page. `limit` is at most 100.

### Errors

Errors look like this. `fieldErrors` comes only with a `422`.

```json
{ "code": "VALIDATION", "message": "Enter a valid email address.", "fieldErrors": { "email": "Enter a valid email address." } }
```

Once a trial or a plan is over, most requests that change something answer `403` `PLAN_ENDED`: see [architecture.md](docs/architecture.md#when-a-trial-or-a-plan-ends).

Any endpoint can also answer `400` (unreadable request), `403` `ORIGIN_NOT_ALLOWED`, `404`, `413` (over 16 KB), `415` (not JSON), `422`, `429` `RATE_LIMITED` (with `Retry-After`), `500` or `503`. Without a session, every address that is not in the first table answers `401`.

Passwords need 8 to 128 characters, with at least one letter and one number. The Super Admin's needs 12.

## Scheduled jobs

The server runs them itself, once a minute. There is nothing to install, and several servers can run at once: the database makes sure each thing happens once.

| Job | When | What it does |
| --- | --- | --- |
| Booking reminders | Every minute | Tells the owner about games that start within the time they chose |
| Morning run | Once a day for each facility, from 6 AM on its own clock | Announces the end of a trial and the renewal of a plan, looks for opportunities, points out unpaid balances and sends the daily summary |

[architecture.md](docs/architecture.md#scheduled-jobs) has the rules.

## Deploy

1. **Give the API an address on the web app's site**, such as `api.example.com` for `app.example.com`. Browsers do not send the session cookie between unrelated domains.
   The Super Admin panel needs the same: for example `admin.example.com`. Set `ADMIN_ORIGIN` to it.
2. **Serve it over HTTPS.** Browsers refuse the production cookie without it. TLS normally ends at the reverse proxy.
3. **Set `TRUST_PROXY` to match the proxies in front.** Too narrow, every visitor seems to have the proxy's address, and one of them can use up the rate limits for everybody. Too broad, visitors can fake their address and avoid the limits.
4. **Keep tokens out of access logs.** The reset and confirmation links carry one in `/reset-password?token=` and `/verify-email?token=` on the web app's host, and in `/api/auth/reset-password/` on this one. Remove them from the logs of both hosts and their proxies. This server does not log them.
5. **Set up email with a real provider.** You need an SMTP account, and a sending domain with the SPF, DKIM and DMARC records the provider asks for. Then request a password reset and check that it arrives.
6. **Run `scripts/setup-database.sql` once** on the production database server. Managed services may need small changes, because their administrator is not a full superuser. This has not been tested on one.
7. **On each release:** run `npm ci`, `npm run build` and `npm run db:migrate:deploy`, then restart the server. Only the migration step needs `MIGRATION_DATABASE_URL`. After that, `npm ci --omit=dev` leaves out the development packages.
   For the first release, also create the Super Admin: run `npm run admin:seed:deploy` once, with `MIGRATION_DATABASE_URL`, `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD` set for that command only.
8. **Run it as a long-lived process.** It sends emails after answering and runs the scheduled jobs, so a platform that stops the process between requests would lose both. On `SIGTERM` it finishes open requests and emails first.
9. **Decide on the plan and the opportunity rules**, in the panel. See [Plans and opportunity rules](#plans-and-opportunity-rules). The log names the ones that are still placeholders.
10. **Back up the database**, and practise restoring it. Nothing here does that for you.
11. **Turn off mock data in the web app.** `WebApp/.env.production` switches it on, so that demo deployments work without a server. For the real site, set `NEXT_PUBLIC_USE_MOCKS=0` and `NEXT_PUBLIC_API_URL` at the host, then rebuild.
