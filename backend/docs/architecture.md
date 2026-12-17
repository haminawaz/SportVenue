# Backend architecture

The API behind the SportVenue web app, for owners who run a court venue, and behind the [Super Admin panel](#the-super-admin), for whoever runs SportVenue.

Setup, commands, environment variables and the list of endpoints are in the [README](../README.md). [web-app-map.md](web-app-map.md) connects each screen to its endpoints and tables.

## What the web app already expects

The web app was finished first, so it sets the contract. Its demo server, `WebApp/src/dev/mockServer`, has the rules in code: prices, conflicts, limits and messages. The backend gives the same answers.

| Fact in the web app | Where | Effect on the backend |
| --- | --- | --- |
| Auth paths are `/api/auth/sign-in`, `/api/auth/sign-out`, `/api/auth/forgot-password`, `/api/auth/reset-password` (GET with a token, and POST) and `/api/me` | `src/session/SessionProvider.tsx`, `src/features/marketing/api.ts` | Those paths are used instead of `/auth/login`, `/auth/logout` and `/auth/me` |
| Errors are read as `{ message, code, fieldErrors }`, with field errors only on 422 | `src/api/client.ts`, `src/api/errors.ts` | Every error has this shape |
| Reset links fail with 410 and `RESET_INVALID`, `RESET_EXPIRED` or `RESET_USED`, and last 30 minutes | `ResetPasswordScreen.tsx` | Used links are kept, so "used" and "invalid" can be told apart |
| The session needs a facility: id, name, time zone, currency | `src/session/types.ts` | Every account has a facility from the moment it signs up |
| There is one role, `OWNER`, and one owner per facility | `src/domain/types.ts`, `src/session/types.ts` | One-value role enum; `users.facility_id` is unique |
| "Get started" is the sign-up form, and has no password field | `RequestDemoScreen.tsx` | The account waits for approval, and its owner sets a password from an emailed link (see [Registration](#registration)) |
| Booking times are written without a zone, as `2026-09-29T20:00:00` | `src/lib/datetime.ts`, `src/domain/types.ts` | They are stored as wall time too (see [Times and money](#times-and-money)) |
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
  drizzle/                 the SQL migrations (committed): one initial migration, and those that follow it
  scripts/                 setup-database.sql: roles, database, privileges
  src/
    server.ts              starts the process, shuts down cleanly
    app.ts                 builds the Express app: middleware and routes, in order
    config/env.ts          reads and validates the environment once
    db/                    pool, Drizzle client, migration runner
    db/schema/             one file per table
    http/                  errors, validation, shared fields, paging, headers, origin check, session guard
    jobs/                  what runs on a schedule
    lib/                   tokens, rate limits, background tasks, local time, money
    mail/                  mail transport and the message texts
    cli/                   commands: seedAdmin, activateOwner, assignPlan, renewPlan
    modules/admin/         the Super Admin's part, under /api/admin: own session, owners, terms, renewal requests, plans, rules, audit log
    modules/auth/          accounts, sessions, emailed links, the owner's profile
    modules/facility/      profile, booking settings, opening hours
    modules/courts/        courts and their day in slots
    modules/customers/     customers and notes
    modules/bookings/      bookings, their history, payment reminders
    modules/payments/      payments received and balances due
    modules/pricing/       special rates, discounts, price history, and quote.ts: what a slot costs
    modules/analytics/     the dashboard report
    modules/opportunities/ suggestions. detect.ts: how they are found. rules.ts: what can be set
    modules/notifications/ the notification list, preferences and emails to the owner
    modules/billing/       plans, a facility's terms, requests to renew
    modules/credits/       refunds kept as credit, and paying with it
    modules/export/        everything a facility has, as a ZIP of CSV files
    modules/help/          the help assistant's history
    modules/leads/         demo and quote requests from the website
    modules/health/        health check
  test/                    integration tests against a real PostgreSQL
```

A new module adds a folder under `src/modules` and one `app.use` line in `app.ts`, below the session guard. Routes only read the request, call the service and answer. Rules and transactions are in the service, queries in the repository. A module leaves out a layer it does not need: `health` has only a route, `export` streams from `datasets.ts`, and `admin` keeps the queries of each area next to its decisions.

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
facilities 1 ── 1 users 1 ── n sessions, user_tokens, help_chats 1 ── n help_messages
    │                   1 ── 1 notification_preferences
    ├── 7 facility_hours
    ├── 0-1 subscriptions, n plan_requests, n invoices
    ├── n courts ◄──────────────┐
    ├── n customers ◄────────┐  │      customers 1 ── n customer_notes
    ├── n discounts ◄─────┐  │  │
    ├── n pricing_rules ──┼──┼──┤      a rule for one court, or for all
    ├── n bookings ───────┴──┴──┘      bookings 1 ── n booking_events, n booking_adjustments
    ├── n payments ──► bookings, customers
    ├── n opportunities ──► courts, bookings, customers
    ├── n notifications
    └── n pricing_history

plans, opportunity_rules, billing_changes, leads, rate_limits (standalone)
```

| Table | Holds | Notes |
| --- | --- | --- |
| `facilities` | The venue: profile, booking settings, time zone, currency, the next booking number | The root of everything an owner has |
| `facility_hours` | Opening hours, one row for each weekday | |
| `users` | The owner: names, `email`, `pending_email`, `password_hash`, `status` | `email` is unique and always lower case, enforced by a check constraint. `status` has no default, so nobody becomes active by accident |
| `sessions` | `token_hash`, `user_id`, `expires_at` | Deleting a row revokes the session |
| `super_admin` | The one account that runs the platform: `email`, `password_hash`, `password_changed_at` | Never more than one row. Only the role of the migrations can add or remove it. See [The Super Admin](#the-super-admin) |
| `super_admin_sessions` | Where the Super Admin is signed in | Separate from `sessions`, so one kind can never pass for the other |
| `admin_audit_log` | What the Super Admin did: when, to whom, before and after | Cannot be changed or deleted. See [Audit log](#audit-log) |
| `user_tokens` | `token_hash`, `user_id`, `purpose`, `expires_at`, `used_at` | Email confirmation and password links |
| `courts` | Name, sport, base rate, slot length, status | Names are unique in a facility, ignoring case |
| `customers`, `customer_notes` | Contact details, usual slot, notes | Phone numbers are unique in a facility, comparing digits only |
| `bookings` | Court, customer, time, status, price, discount, `amount_paid`, `amount_refunded`, `amount_credited` | `total` and `refund_due` are generated columns. See [Two bookings for one slot](#two-bookings-for-one-slot) |
| `booking_events` | A booking's history, in words | |
| `payments` | Money received: amount, method, date, note | Never changed or deleted |
| `booking_adjustments` | Why a booking's money is not simply "paid" | See [Refunds and price changes](#refunds-and-price-changes) |
| `customer_credits`, `credit_uses` | Refunds a customer kept as credit, and which payments used them | See [Customer credit](#customer-credit) |
| `billing_changes` | Every change to a plan or to a facility's terms, with who made it | Written by a trigger. No foreign keys: it outlives what it describes |
| `plan_requests` | Owners who ask to renew or change plan | One open request for each facility. `handled_at` says when it was answered. See [Renewal requests](#renewal-requests) |
| `pricing_rules`, `discounts`, `pricing_history` | Special rates, discounts, and every change to a price | History keeps names, not references, so it outlives what it describes |
| `opportunities` | What the daily check found, and what became of it | One open row for each subject |
| `notifications`, `notification_preferences` | The owner's list, and the switches in Settings | `once_key` stops the same news from appearing twice |
| `plans` | Plans: terms, whether they are approved and active, and which one new facilities start on | See [Business settings](#business-settings) |
| `opportunity_rules` | When each kind of opportunity is raised | See [Business settings](#business-settings) |
| `subscriptions`, `invoices` | A facility's own terms and its bills | Copied from an approved plan when somebody gives it to them. Later changes to the plan do not touch them. At most the card's brand, last four digits and expiry |
| `help_chats`, `help_messages` | The help assistant's history | Which questions were asked, not the answers |
| `leads` | Demo and quote requests | |
| `rate_limits` | `key`, `points`, `expire` | Keys are hashed, so no emails or IP addresses are stored |

Decisions:

- **`users.facility_id` is `NOT NULL` and unique.** The database guarantees that every account has the facility its session needs. Adding staff accounts later means dropping the unique constraint.
- **UUID keys** for everything that has an address in the app, so ids cannot be guessed or counted.
- **Links between records include the facility.** A booking refers to `(facility_id, court_id)`, not only to the court. The database therefore refuses a booking on another facility's court, even if a query forgets to check.
- **What has history is not deleted.** A court or customer with bookings can only be made inactive. Deleting a facility that still has a user or bookings is refused.
- **What was written about money stays.** Triggers refuse any change to `payments`, `booking_adjustments` and `billing_changes`, and to `admin_audit_log`.
- **`amount_paid` is stored on the booking**, in the same transaction as each payment, so lists of unpaid bookings need no sum over payments.
- **A discount's courts are a list of ids, not foreign keys.** If a listed court is deleted, its id stays. Removing the last one would leave an empty list, which means "every court".
- **Tokens are stored only as SHA-256 hashes.** They are 256 random bits, so a fast hash is enough. Passwords are guessable, so they get Argon2id.
- **Sessions do not store an IP address or browser string.** Nothing uses them, so they are not collected.
- **Security events go to the log, not to a table.** No screen or rule reads them. What the Super Admin decides is another matter: that is in `admin_audit_log`.
- **The schema starts with one migration**, `drizzle/0000_initial_schema.sql`: the nine development migrations were merged before the first release. Databases that had all nine count as up to date, and `db/migrations.ts` refuses one that stopped earlier, without changing it. The README explains both cases. Later changes are new migrations after it.
- **Transactions go through `inTransaction()` in `db/client.ts`.** Drizzle's own `db.transaction()` never returns a connection that is lost as the transaction begins, so enough of those would leave the server without any.

### Times and money

A booking's start and end are the time on the facility's own clock, in a `timestamp` column without a zone. "8 PM on court 1" stays 8 PM when the clocks change, or when the owner corrects the time zone. Moments, such as when a payment arrived, are `timestamptz` and are shown on the facility's clock. "Now" and "today" always mean the facility's.

Money is `numeric(12,2)`. Amounts are rounded to cents at each step, the same way the web app does it.

## Business rules

### Two bookings for one slot

The server checks for a clash first, so that the answer can name the other booking. Two requests that arrive together can both pass that check. The constraint `bookings_no_overlap` then lets only one of them in, and the other gets `409 SLOT_TAKEN`. Cancelled bookings do not count.

A slot must also be in the opening hours, not in the past (five minutes of grace, for a booking made at the counter), and no further ahead than the facility allows.

### Prices

The server works out every price. The web app only shows the quote, and a price in a request is ignored.

- A rate for one court goes before a rate for all courts, and both go before the court's base rate.
- A game that crosses into another rate pays each rate for its own part, in steps of 30 minutes.
- Two active rates for the same courts, days and hours are refused.
- A discount counts as used once it lowers a price. The last use of a limited discount goes to one booking only. Cancelling a booking does not give the use back, the same as in the demo.
- Moving a booking prices it again. Its own discount stays if it still applies.

### Payments

SportVenue records payments. It does not charge anyone and does not send money. A payment cannot be more than the balance, also when two arrive together, because the booking is locked while one is saved. Payments are never changed or deleted.

### Refunds and price changes

A booking can cost less than was paid for it, for example after a move to a cheaper slot:

```text
refund_due  = amount_paid - amount_refunded - amount_credited - total     (never below 0; the database works it out)
outstanding = total - amount_paid + amount_refunded + amount_credited     (never below 0; 0 for a cancelled booking)
```

| What happens | Effect | Written to `booking_adjustments` |
| --- | --- | --- |
| $100 paid, moved to an $80 slot | `refund_due` is $20. The status is "Refund due", not "Paid". The payment of $100 stays | `REFUND_DUE` $20 |
| Moved to a $120 slot instead | $20 is still to be paid | nothing |
| $20 is due back, then moved to a dearer slot | What is due pays for the difference first | `USED`, up to $20 |
| The owner gives the $20 back and records it | `amount_refunded` is $20, nothing is due | `REFUNDED` $20 |
| The customer keeps the $20 as credit instead | `amount_credited` is $20, nothing is due | `CREDITED` $20 |
| Cancelled, payment kept (`KEEP`) | What was already due back stays due | nothing |
| Cancelled, everything given back (`REFUNDED`) | Nothing is due | `REFUND_DUE` for the rest, then `REFUNDED` |
| Cancelled, to be given back later (`DUE`) | All that was paid is due. It can be given back or become credit | `REFUND_DUE` for the rest |

- For a cancelled booking, `cancel_charge` takes the place of `total`: 0 when everything goes back.
- `REFUND_DUE` minus `USED`, `REFUNDED` and `CREDITED` is always `refund_due`. The tests check this for every booking after every case, also when moves, payments, refunds and cancellations arrive at the same moment.
- All of it happens in one transaction that holds the booking's row, so two changes to one booking take turns. The same refund sent twice is recorded once.
- `POST /api/bookings/quote` with a `bookingId` uses the same rule as the move, so the price shown before is the price after.
- A customer's "total paid" is what they paid less what they got back. The list of payments received, and its total, shows what came in and is not reduced by refunds. Payments with credit are listed, but bring in no new money, so the total leaves them out.

### Customer credit

A refund that is due can become credit for the same customer at the same facility, if the customer agrees: the request has to say so.

```text
booking_adjustments (CREDITED) 1 ── 1 customer_credits 1 ── n credit_uses n ── 1 payments (method CREDIT)
```

- **Never both a refund and credit.** What becomes credit leaves `refund_due` in the same transaction, while the booking is held. The database also refuses `amount_refunded + amount_credited` above `amount_paid`.
- **Never spent twice.** Paying locks the customer's open credits and takes the oldest first. Adding a row to `credit_uses` is the only way to use credit: a trigger counts it, and a check stops it at the amount.
- **Only for its own customer and facility.** The foreign keys of both tables include the customer and the facility.
- **Traceable both ways.** A credit names the booking and the adjustment it came from. A payment with credit names the credits it used.
- A booking that was paid with credit can be moved or cancelled like any other. What is then due back can be given back or become new credit.
- Credit does not expire, and cannot be paid out later.

### Opportunities

`modules/opportunities/detect.ts` looks for these once a day:

| Kind in `opportunity_rules` | What it looks for | Placeholder values |
| --- | --- | --- |
| `quietCourt` | A court that is mostly empty in a part of the weekdays | Less than 10% booked from 8 AM to noon or 1 to 5 PM, over 4 weeks. Suggests 15% off |
| `fullEvenings` | The same evening fully booked, week after week | 6 PM to 11 PM, 6 weeks in a row, or 5 on a Saturday or Sunday. Suggests 10% more |
| `unpaidBalance` | The largest balances of games already played | |
| `lateCancellation` | A customer with a booking coming up who cancelled late before | 2 of their last 5 bookings, and one in the next 7 days |
| `lapsedRegular` | Somebody who came often and then stopped | 4 games in 8 weeks, then none for 3 weeks |

Each kind raises at most 3 at once, and can raise the same thing again 28 days after it was resolved. One that the owner dismissed never comes back. Both numbers are in the row too.

**These values come from the sample texts in the demo. Nobody has tested them or approved them as advice.** The app calls the results automatic suggestions, and its amounts rough estimates.

How a kind is worked out is one function in `detect.ts`. To work it out differently, change that function. To add a kind, add a function, its settings in `rules.ts`, and a row. The rules are passed in, so facilities could have their own later.

### Plans and a facility's terms

`plans` holds what is on offer. `subscriptions` holds what each facility has. The Billing page and the court limit use the second, read from the database on every request.

**A facility's terms change only when somebody gives it a plan.** `assignPlan()` in `modules/billing/repository.ts` is the only code that does it. `renewTerms()` moves only the renewal date, and `cancelTerms()` changes only the status. The panel and the commands use the same functions.

| What happens | Effect on facilities |
| --- | --- |
| An owner signs up | None yet. They have no terms while they wait for approval |
| The owner is approved | Gets the plan with `for_sign_ups`, if it is approved and active: its terms are copied, and the trial starts that day |
| ... and there is no such plan | Gets no plan. Billing says so, nothing is limited, nothing ends, and the server's log counts these facilities |
| A plan is approved, edited or switched off | None. Nobody gets it, loses it or sees other terms, also not those without a plan |
| Renewed, in the panel or with `plan:renew` | That facility goes on with the terms it has, also when the plan has changed or is off. Renewed before the end, the new period follows the old one. After it, it starts today |
| Given a plan, in the panel or with `plan:assign` | That facility gets the plan's terms as they are now, and an email and a notification that say what they are |
| Cancelled in the panel | Everything works until `renews_on`, then it ends without days of grace. What was agreed stays, so it can be renewed later. The owner gets an email and a notification |
| The owner is suspended or reactivated | None. Dates keep running |
| The owner asks to renew or for another plan | None. The request is saved, emailed to `OPERATOR_EMAIL` and listed in the panel. See [Renewal requests](#renewal-requests) |

Rows in `subscriptions` without `terms_fixed_at` are left from before this rule. They were copies of the unapproved demo plan, and count as no plan.

The database enforces the rest itself:

- Terms cannot come from a plan that is not approved.
- A change to `plans` or `subscriptions` that does not say who made it is refused, also one made by hand.
- Every change is written to `billing_changes`: when, who, and the row before and after. Those rows cannot be changed or deleted.
- The plan for new facilities cannot be switched off, and a plan a facility is on cannot be deleted.

**Nothing is ever charged**: there is no payment provider in the code.

### When a trial or a plan ends

| | Trial | Paid plan | Cancelled plan |
| --- | --- | --- | --- |
| `renews_on` is | The first day it no longer covers | The day it is due for renewal | The first day it no longer covers |
| Days of grace | none | `grace_days`, 7 unless changed | none |
| Ends | On `renews_on` | The day after the last day of grace | On `renews_on` |
| Notices | 7 days before, 1 day before, when it ends | 7 days before, 3 days before, on the day, when it ends | none |

A plan due on December 1 with 7 days of grace works through December 8, and ends on December 9.

- Days are counted on the facility's own clock. Whether a plan has ended is worked out on every request, so no job has to run for it.
- The lengths are in the database: `trial_days`, `interval` with `interval_count` (3 with `MONTH` is a quarter) and `grace_days`. A facility's own are in `subscriptions`, so a change to the plan is for new terms only.
- Notices go out in the app and by email, whatever the owner's email switches say, because they are about the account. From 7 days before, every page of the app also says so.
- **Nothing is charged.** The owner asks to renew, somebody who runs SportVenue confirms the payment and renews it, and everything works again at once.

**After the end, the server refuses every request that changes something** with `403 PLAN_ENDED`, except the ones listed in `http/planGuard.ts`. A new route is refused until somebody adds it there.

| Still possible | No longer possible |
| --- | --- |
| See everything, and export all of it | New bookings, and moving or editing one |
| Cancel a booking, mark it completed or a no-show | New courts and customers, and new notes |
| Record payments, refunds and credit for existing bookings | Changes to courts, prices, discounts, opening hours and the facility |
| Correct or delete a customer and their notes, because people may ask for that | Payment reminders to customers |
| Their own profile, notifications and the help assistant | Working on opportunities |
| Ask to renew or for another plan | |

Nothing is deleted or hidden.

### Export

`GET /api/export` sends everything the facility has as a ZIP of 12 CSV files. The facility comes from the session, as everywhere. It reads, so it works after a trial or a plan has ended.

- Rows are written while they are read, 2,000 at a time, so a big facility needs no more memory.
- If it fails halfway, the connection is cut, so that half a file never looks like a whole one.
- Text that a spreadsheet would run as a formula gets a `'` in front.
- The log says who exported, and when.

## Business settings

`plans` and `opportunity_rules` hold decisions of whoever runs SportVenue. The server reads them when it needs them, so a change applies without a restart or a release.

They are changed in the Super Admin panel, under Plans and Opportunity Settings. `modules/admin/plans.ts` and `rules.ts` check every value before it is saved. The rules are checked with the same code that the daily check reads them with.

Every change to `plans` or `subscriptions` first says who makes it, with `actAs()` in `modules/billing/repository.ts`. A new kind of limit, such as a number of staff accounts, needs a column and the code that enforces it.

### Placeholders

**`approved` tells a decision from a placeholder.** The initial migration adds the opportunity rules with sample values and `approved = false`, and no plan. Databases from before the first release may also have the demo's plan, `Starter`, with `approved = false`. While any of those is in use, a production server says so in its log when it starts. In the panel, a plan is approved with a button of its own, and saving a rule approves it.

Without the panel, SQL does the same. It does not write to the audit log:

```sql
-- The numbers here are examples. A change to a plan must say who makes it.
begin;
set local sportvenue.actor = 'Your name';
update plans set price = 99, trial_days = 30, courts_limit = 6, approved = true, updated_at = now() where name = 'Your plan';
commit;

-- "||" replaces only the settings you name.
update opportunity_rules set settings = settings || '{"belowPercent": 20}', approved = true, updated_at = now() where kind = 'quietCourt';

-- Switch one kind off.
update opportunity_rules set enabled = false, updated_at = now() where kind = 'fullEvenings';
```

A rule with a mistake, such as a misspelled name, is left out and named in the log. The other kinds keep working.

## Scheduled jobs

`src/jobs/schedule.ts` runs the jobs in `jobs.ts` once a minute, in the server's own process. Several servers can run them at once:

- A reminder has a `once_key` with the booking and its start time. Only the server that inserts it sends the email. A booking that is moved gets a new key, so it is reminded about again.
- The morning run claims one facility at a time, by writing that facility's date to `daily_jobs_ran_on`. Servers skip facilities that another one has claimed.
- The notices about a trial have a `once_key` with the day it ends, so each comes once. If that day moves, they come again.

A server that stops between saving a notification and sending its email loses that email. The notification is still in the list. If the server was down at 6 AM, the morning run happens when it is back.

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

Handlers get the user and facility from `ownerOf(req)`, which reads only the session. They never take a user id or facility id from the client to decide whose data it is.

Three things keep facilities apart:

1. Every query has the session's `facilityId` in it. Each repository writes that condition once and uses it everywhere.
2. An id from another facility gives `404`, in an address and in a body, so nobody can find out which ids exist.
3. The database refuses links between records of two facilities.

`test/isolation.test.ts` tries every route that takes an id with another owner's ids. It reads the routes from the app itself, so a new route fails the test until it is covered.

The help assistant's history belongs to the user, not to the facility. The role is loaded from the database on each request, so role checks can use it when a second role exists.

### Account enumeration

| Endpoint | What an outsider sees |
| --- | --- |
| Sign in | The same message for an unknown email and a wrong password. A dummy hash is checked when the account does not exist, so both take the same time |
| Forgot password, resend verification | Always `200 {}`. The email is prepared after the answer is sent |
| Register | Always `202 {}`. If the email is taken, nothing changes and its owner gets an email saying so |
| Change of email in the profile | "Another account uses this email." Only a signed-in owner sees this, and each try counts toward the limits for emails below |

"This account is not active" and "Confirm your email first" appear only after the correct password.

### Rate limits

| Action | Limit |
| --- | --- |
| Any request | 300 a minute per IP address (in memory, per instance) |
| Sign in | 5 failures in 15 minutes per email and IP address; 50 per IP address; 30 an hour per email |
| Register | 5 an hour per IP address |
| Demo and quote requests | 5 an hour per IP address |
| Payment reminders | 3 a day per booking; 200 a day per facility |
| Password reset and verification emails | 5 an hour per email; 20 an hour per IP address |
| Using a reset or verification link | 30 in 15 minutes per IP address |

Attempts are counted before the password is checked, so many requests at once cannot get past a limit. IPv6 addresses are counted by their /64 network.

**Known weakness.** Someone with about six addresses can use up an owner's 30 attempts, and do it again every hour. The owner then cannot sign in, even with the right password. Resetting the password lifts the block, but five requests from the attacker also use up the hour's reset emails. Without this limit, guessing from many addresses would be unlimited. Recognising browsers that have signed in before would solve both, and is not built.

### Registration

```text
"Get started" form ──> PENDING ── approved ──> ACTIVE ── password set from the emailed link ──> can log in
                          │
                          └─ email confirmed from its own link, before or after approval
```

- The form saves the owner, the facility and its opening hours (8 AM to 10 PM every day, to be changed). The account has no password and no plan.
- Approval starts the trial, so waiting for it does not use the trial up.
- **The Super Admin approves**, in the panel or with `npm run owner:activate -- EMAIL`. Both run `activateOwner()` in `modules/auth/repository.ts`.
- The Super Admin can also say no: the account is then `REJECTED`. See [Letting owners in](#letting-owners-in).
- Approval emails a link that works for 7 days. It works once, holds 256 random bits, and only its hash is stored. Opening it and choosing a password also confirms the address. If it has expired, "Forgot password?" sends a new one.
- **Nobody can sign up with someone else's address and keep a password for it**, because only the emailed link sets one.
- Signing up again while waiting sends the confirmation again. "Forgot password?" while waiting answers with an email saying that the account is being reviewed.
- The web app sends the browser's time zone if it offers that zone in its own list, and the currency of its region. The owner can change the time zone in the facility settings.

### A new email address

Saving a new email in the profile stores it as `pending_email` and sends it a link. The old address keeps working until the link is opened, and then gets a message about the change. A typo therefore cannot lock an owner out, and a stranger at an open computer cannot quietly take the account.

### Emails

Messages are plain text. Those sent to an address a visitor typed never include anything else they typed, such as a name. Otherwise anyone could sign up with someone else's address and use SportVenue to send them a message.

Payment reminders go to a facility's customer, so they do name the facility, the booking and the amount. Replies go to the facility. They ask for a payment that is due and contain no advertising. Whether a country needs more than that in such a message is a legal question.

Emails to the owner about their own facility follow the switches in Settings, and link to them.

## The Super Admin

One account runs the platform. It is not an owner with more rights: it has a table, a cookie, sessions and routes of its own, all in `modules/admin`.

### Exactly one account

- **Only the seed makes it**: `npm run admin:seed`, with the email and the password from the environment. There is no endpoint to register, invite or create an administrator.
- **The database allows one row.** `only_one` is always true and unique.
- **The running server cannot add, remove or rename it.** A trigger lets only members of the role that owns the tables do that, and the server runs as another role. The server may change the password, nothing else.
- There is no status. An account that could be switched off could lock everybody out.
- Seeding again changes nothing, so a release that runs it every time cannot bring an old password back.

### Closed in itself

`/api/admin` is mounted before everything for owners, and no request that comes in there goes on. It exists only if `ADMIN_ORIGIN` is set.

| | Owners | Super Admin |
| --- | --- | --- |
| Allowed site | `WEB_ORIGIN` | `ADMIN_ORIGIN`. The two must differ |
| Cookie | `sportvenue_session` | `sportvenue_admin_session`, with `__Host-` in production. `HttpOnly`, `Secure` in production, `SameSite=Strict` |
| Sessions | `sessions`, 7 days | `super_admin_sessions`, 8 hours |
| Guard | `http/authenticate.ts` | `http/adminSession.ts`. Everything below it in `routes.ts` is closed, also an address that does not exist |
| Wrong sign-ins | See [Rate limits](#rate-limits) | 5 in 15 minutes per IP address, 200 an hour in total |
| Password | 8 characters, Argon2id | 12 characters, without the name in the email, Argon2id |

- An unknown email and a wrong password get the same answer after the same time.
- The limit in total is high on purpose: there is one account, so a low one would let a stranger lock it out.
- A new password needs the current one, at most 5 tries in 15 minutes. It ends every session, gives this browser a new one, and sends an email. If that email was not expected, `npm run admin:seed -- --reset-password` takes the account back.
- Nothing ever returns or logs a password or its hash.

**Known weakness.** There is no second factor. Put the panel behind a VPN or an access list of the host as well.

### What it can see

Owners' accounts, the profile of their facility, how many courts count toward the limit, and their terms. **Nothing in `modules/admin` reads customers, bookings, payments, cards, password hashes or owners' sessions**, and it cannot sign in as an owner. `test/admin-owners.test.ts` fills a facility with such data and checks that no answer has any of it.

### Letting owners in

```text
PENDING ── approve ──> ACTIVE ── suspend ──> DISABLED ── reactivate ──> ACTIVE
   │                      ▲
   └──── reject ──> REJECTED ── approve after all
```

- Each decision locks the account, so two at the same moment happen once. The second gets `409`.
- Approval runs the same code as `owner:activate`: the trial starts that day.
- A rejected owner gets a short email without the reason. So do later attempts to sign up or to reset the password with that address, and none of them opens anything.
- Suspending ends every session of the owner. Data and terms are not touched.
- "Inactive" is not a state of its own. The panel calls `DISABLED` "Suspended".

### Changing terms

The rules are in `modules/billing`, for the panel and the commands alike. The panel adds two things in the same transaction: an entry in the audit log, and a check that the terms are still the ones that were on the screen (`version`). Without that check, two clicks on "Renew" would add two periods.

If the email to the owner cannot be sent, the decision stands and the answer says `emailSent: false`, so that somebody can tell them.

### Renewal requests

```text
owner: "Ask to renew", or asks for another plan ──> open ── renewed, or given a plan ──> answered
                                                     │  ▲
                                                     └──┘ asks again: replaces the open request
```

An owner asks under "Renew or change plan" in the web app. That saves a row in `plan_requests` and changes nothing else. The panel lists the requests under Renewal Requests, with who waits the longest first.

- **Renewing or giving a plan is the answer.** It closes the request in the same transaction, in the panel and with `plan:renew` and `plan:assign` alike. Cancelling a subscription does not close one.
- **Asking for the plan they have is a request to renew.** The web app sends the id of that plan while it is on offer, and none once it is not. `requestedPlan` in `modules/admin/owners.ts` treats both the same.
- **A request is answered once, and never unseen.** The panel sends back when the request on the screen was made (`requestedAt`), next to the `version` of the terms. If the owner has asked again since, the answer is refused and the new request stays open. The row is locked meanwhile, so a request that comes in at that very moment is not lost either.
- **The entry in the audit log names the request**: the plan that was asked for, by whom and when. The commands do not write to that log.
- The web app shows what a plan costs today, also next to "Ask to renew", while renewing keeps the agreed terms. The panel says so when the two differ. Giving the plan again, with "Change plan", applies today's terms.
- For an answered request, the list shows the plan the facility has today, not the one it had then. The history of the subscription has that.

### Audit log

Every decision writes one row to `admin_audit_log` in the same transaction: who, what, about whom, before and after, and the reason if there is one. If the entry cannot be saved, nothing changes. Rows cannot be changed or deleted, not even by the owner of the tables. Only the panel can read them.

`billing_changes` is the second record. A trigger writes it for every change to plans and terms, also for those made with a command or with SQL.

## Errors and logs

Every error is `{ "code": "...", "message": "..." }`, plus `fieldErrors` on a 422. Unexpected errors are logged and answered with a generic 500. A database that cannot be reached is a 503.

The log has the method, the route pattern, the status and the time taken. Security events add the user id, and refused ones the IP address. The log never has the URL, because reset links carry their token in it. It never has bodies, cookies, emails or query parameters either. Drizzle puts query parameters in its error messages, so only the underlying PostgreSQL error is logged.

## Known limits

| What | Why |
| --- | --- |
| The panel cannot change one facility's price or limit on its own, or make invoices | Nobody has asked for it. Create a plan for that facility and switch it off again: it keeps the terms |
| The panel does not show demo and quote requests | They are emailed to `OPERATOR_EMAIL` and saved in `leads` |
| A request to renew can be answered only by renewing or giving a plan | There is no "no, thank you" yet |
| Push notifications are saved as a choice, not delivered | They need the mobile app. The list in the app and emails work |
| No text messages | No provider, and no screen asks for them. A reminder needs the customer's email |
| No online payment, for bookings or for the plan | No provider. Refunds are recorded, not sent, and somebody confirms each renewal |
| Credit cannot be paid out as money later | Nobody has decided how that should work |
| An export is not one moment in time | Long tables are read in pieces, so a change made meanwhile may be in one file and not in another |
| The buffer between bookings does nothing | It is part of the contract, but no screen sets it and the demo does not apply it |
| The mobile app cannot log in | It expects an access token rather than a cookie |
| One owner for each facility, no staff accounts | The app has one role |
| No deletion of an account | The Privacy Policy says owners can ask for it. Somebody has to do it in the database |
| Old notifications, leads and history stay forever | No rule says how long to keep them |
