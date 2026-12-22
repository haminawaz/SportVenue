# SportVenue Super Admin

The panel for whoever runs SportVenue: approve owners, manage their subscriptions, answer their renewal requests, set plans and opportunity rules, and see what was changed.

It is a separate Next.js app with its own sign-in. It uses the same backend and database as the owners' app in `../WebApp`, through `/api/admin`. Nothing here links to or from that app.

## Set up for local development

You need Node.js 22.12 or newer.

1. Set up the backend, as [its README](../backend/README.md) says. Its `.env` needs this line:

   ```bash
   ADMIN_ORIGIN=http://localhost:3001
   ```

2. Create the one account, in `backend`: [Create the Super Admin](../backend/README.md#create-the-super-admin).

3. Start the backend (`npm run dev` in `backend`), then the panel:

   ```bash
   npm install
   npm run dev
   ```

4. Open `http://localhost:3001` and sign in with the email and password of step 2.

Use `localhost`, not `127.0.0.1`. The browser and the backend treat them as different sites.

The owners' app runs next to it on `http://localhost:3000`.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the panel on port 3001 |
| `npm run build`, `npm start` | Builds it for production, and serves the build on port 3001 |
| `npm run typecheck`, `npm run lint` | Checks types and code style |
| `npm test` | Runs the tests. They need no backend |

## Environment variables

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_API_URL` | The address of the backend, without a path. Required for a build |

It is built into the pages, so build again after a change. `.env.development` has the value for local development, `.env.production` the one for the live panel. For another one on your computer, use `.env.local`, which Git ignores.

Everything in these files can be read in the browser. **Never put a password or another secret in them.**

## How signing in works

- The backend checks the email and the password, and sets a cookie that scripts cannot read. The panel stores nothing itself.
- A session lasts 8 hours (`ADMIN_SESSION_TTL_HOURS` in the backend). It ends when you sign out, and on every other browser when the password changes.
- Every request is checked by the backend. The pages themselves hold no data, so hiding them from visitors is only for convenience.
- An owner's account cannot sign in here, and this account cannot sign in to the owners' app.
- There is one account. It cannot be created, invited or removed here.

**Change the password** under Account Settings. You need the current one. **If it is lost**, somebody with access to the server replaces it with the seed: see [Create the Super Admin](../backend/README.md#create-the-super-admin). There is no link by email.

## Pages

| Address | What it is for |
| --- | --- |
| `/` | How many owners and subscriptions there are, and what is waiting |
| `/owners`, `/owners/:id` | Find an owner. See their account, facility and subscription. Suspend or reactivate them |
| `/approvals` | Approve or reject who signed up |
| `/subscriptions`, `/subscriptions/:id` | Who has which plan and until when. Give, change, renew or cancel one, and see its history. The id is the owner's |
| `/renewal-requests` | Owners who asked to renew, or for another plan, and whether they have an answer. "Review" opens the subscription, where renewing or changing the plan answers the request |
| `/plans` | Create, edit, approve, activate and deactivate plans, and choose the one for new owners |
| `/opportunity-settings` | When opportunities are suggested to owners |
| `/audit-log` | Everything that was changed here |
| `/account` | The password |

The panel never shows customers, bookings or payments of a facility. The backend does not send them.

### Answer a renewal request

1. Open Renewal Requests. The number in the menu says how many are waiting.
2. Choose "Review". The page shows what the owner asked for, and the terms that were agreed. If the plan costs something else today, it says that too.
3. Check that the payment has arrived. Nothing is charged here.
4. Choose "Renew" to go on with the agreed terms, or "Change plan" to give a plan with the terms it has today.

The owner is told in the app and by email, and the request moves to "Answered". If the owner asks for something else while you are looking, your answer is refused: reload the page and check again. A request cannot be declined.

## Code

```text
app/                 the routes. Each page is a few lines around a component of src/features
src/api/             client.ts: the only place that calls fetch. queries.ts: reading and changing. types.ts
src/session/         who is signed in, the sign-in form, the frame with the menu
src/features/        the pages
src/ui/              buttons, fields, dialogs, tables, filters
src/lib/             dates, money and labels
src/__tests__/       tests, with a fake backend in support.tsx
```

- **Every change goes through `useChange()`.** It says how it went, shows refusals, and reads everything on the screen again.
- **Filters are in the address**, so a list can be reloaded, and opened from a number on the dashboard.
- **The look comes from the owners' app**: the colors, type and shapes in `app/globals.css` are those of `WebApp/app/globals.css`. The dark sidebar tells the two apart.
- The backend decides. The limits in the forms are there to help, and the backend checks them again.

## Deploy

1. Give the panel an address on the same site as the API, such as `admin.example.com` for `api.example.com`. Browsers do not send the session cookie between unrelated domains.
2. Set `NEXT_PUBLIC_API_URL` to the API's address, in `.env.production` or at the host, and build. The build stops without it.
3. Set `ADMIN_ORIGIN` in the backend to the panel's address, and restart it.
4. Serve it over HTTPS.
5. If the host can do it, let only a VPN or known addresses reach the panel. There is no second factor.

`next.config.ts` sends the security headers. `robots.txt` and a header keep search engines away.
