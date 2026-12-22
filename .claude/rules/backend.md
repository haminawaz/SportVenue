---
paths:
  - "backend/**"
  - "**/src/api/**"
  - "**/src/session/**"
  - "**/src/config/**"
  - "WebApp/src/dev/**"
  - "WebApp/app/**/route.ts"
  - "WebApp/proxy.ts"
  - "WebApp/next.config.ts"
  - "**/.env*"
  - "**/.gitignore"
  - "MobileApp/app.json"
  - "MobileApp/eas.json"
  - "**/package.json"
---

# Backend, security and data rules

**The API server is in `backend/` and covers everything the web app and the Super Admin panel do.** `WebApp/`, `SuperAdmin/` and `MobileApp/` are clients of it (`src/api/client.ts`); the mobile app cannot sign in to it yet. The web app uses the mock server in `WebApp/src/dev/mockServer/` unless `NEXT_PUBLIC_API_URL` is set and `NEXT_PUBLIC_USE_MOCKS` is `0`. `backend/docs/architecture.md` explains the design.

Server-side items below (database, password hashing, CORS, rate limiting, CSRF, email sending, data retention) apply to `backend/`, and to any route handlers, `proxy.ts` or server actions. When auditing a feature the backend does not have, such as online payments, mark them NOT APPLICABLE. Never invent backend services. The client-side items always apply.

## Secrets and environment variables

- Only public values go in client code. On the web, only `NEXT_PUBLIC_*` vars reach the browser. On mobile, everything bundled is public. Server secrets never appear in frontend code, client bundles or build output.
- `.env.development` and `.env.production` are committed on purpose (see `.gitignore`), so they may hold only non-secret public config. Real secrets go in `.env*.local` (ignored), the hosting provider's env settings, EAS secrets or a secret manager.
- When auditing, check `.env` files, config files, build outputs, `.gitignore` and the full git history for leaked keys, tokens, passwords and credentials.
- Report a leaked secret by location and type only, never by its value. Recommend immediate rotation or revocation. Explain how to purge it from history safely (e.g. `git filter-repo`, then force-push and re-clone) without running destructive commands unasked.

## Authentication and sessions

- Use established libraries for login, logout, session management and account recovery. Never invent your own crypto or auth.
- Hash passwords with Argon2id (or another current secure algorithm). Never store or log plaintext passwords.
- Sessions expire, are invalidated on logout and on password reset, and cookies are `Secure`, `HttpOnly` and `SameSite` as appropriate.
- Protect state-changing requests against CSRF when using cookie auth.
- The live web session is an `HttpOnly` cookie: never put its token where scripts can read it. Other tokens are stored client-side only through the session layer (`src/session/tokenStorage.ts`). On mobile, keep them in `expo-secure-store`. On 401, sign the user out via `onUnauthorized`.

## Authorization

- Enforce role-based access control on the server for admin routes, APIs and sensitive resources. Client-side route guards are UX only.
- Users must never reach another user's or another venue's data (no IDOR). Test cross-user access explicitly.
- In `backend/`, every query takes the facility from the session (`ownerOf(req)`), never from the request. A new route with an id must be added to `backend/test/isolation.test.ts`, which fails until it is.

## Super Admin

`/api/admin` (`backend/src/modules/admin`) is for the one Super Admin. It is closed in itself: it is mounted before the routes for owners, and no request that comes in there goes on to them.

- **One account, made only by the seed.** No endpoint creates, invites or lists administrators. The database allows one row in `super_admin`, and a trigger stops the server's own role from adding, removing or renaming it. Don't weaken either.
- **Nothing is shared with the sign-in of owners**: another allowed site (`ADMIN_ORIGIN`, never the same as `WEB_ORIGIN`), cookie (`sportvenue_admin_session`), table (`super_admin_sessions`), guard (`http/adminSession.ts`) and rate limits. Neither session opens anything of the other.
- A new route goes below the guard in `modules/admin/routes.ts`. The tests read the routes from the app: without a session, and with the session of an owner, each has to answer `401`.
- **Every action that changes something writes one entry to `admin_audit_log` in the same transaction**, with `record()`. `test/admin-plans.test.ts` fails until a new action is added to its list. Entries are never changed or deleted, and owners never see them.
- **An answer is about what was on the screen.** Changes of terms send back the `version` of the terms, and renewing or giving a plan also the time of the open request. If either has changed, the server refuses with `409`.
- Never select customers, bookings, payments, cards, password hashes or owners' sessions in this module, and never return or log a password, a hash or a token.
- Changing the password needs the current one, ends every other session and gives this browser a new one.
- **There is no second factor.** In production, let only a VPN or known addresses reach the panel. Don't add another way to sign in unasked.

## Input and API security

- Validate and sanitize all input at the server boundary. Prevent XSS, SQL injection, command injection, path traversal and unsafe file uploads (check type, size and storage location).
- Never render untrusted HTML (`dangerouslySetInnerHTML`) without sanitizing it.
- Every endpoint needs authentication, authorization, input validation, safe error handling and rate limiting where appropriate.
- Organize endpoints, validation, auth and error responses in a consistent, scalable structure. Errors are meaningful to users but never leak stack traces, SQL or internals.
- On the client, map failures to `ApiError` / `NetworkError` from `src/api/client.ts` and show a meaningful message.

## CORS and security headers

- CORS allows only trusted origins, methods and headers. No `*` or credentialed wildcards without written justification.
- Web headers (`next.config.ts` or the host config): Content-Security-Policy, Strict-Transport-Security, `X-Content-Type-Options: nosniff`, clickjacking protection (`frame-ancestors` / `X-Frame-Options`), Referrer-Policy and Permissions-Policy. Test that the CSP doesn't break the app.
- HTTPS everywhere: valid SSL, HTTP→HTTPS redirects, no mixed content.

## Database

- Use parameterized queries or safe ORM methods only, with least-privilege DB accounts, TLS connections and proper access controls.
- Change the schema with a new Drizzle migration that keeps existing data. Never edit a migration that may have been applied anywhere.

## Abuse protection

- Rate limiting, login throttling, request size limits, and protection against brute force and resource exhaustion.

## Plans and business settings

- Plans, prices, trial lengths, limits and opportunity rules are rows in PostgreSQL (`plans`, `opportunity_rules`), managed in the Super Admin panel. Never put such a value in code, in config or in an app. The demo in `WebApp/src/dev/mockServer/` is the only exception.
- `approved = false` marks a placeholder. Never show its price to an owner, and never describe it as a decision.
- A facility's own terms are in `subscriptions`. Once `terms_fixed_at` is set, only an explicit change by the Super Admin in the panel may alter them. Editing or switching off a plan must not.
- Nothing charges a card. Never add real charging without explicit authorization.

## Logging and monitoring

- Log relevant security events (auth failures, permission denials, password resets) without passwords, tokens or sensitive personal data.
- The API client never logs requests, headers, tokens or response bodies. Keep it that way.

## Production configuration and exposed files

- Production has debug mode, verbose errors, dev endpoints, unnecessary services and insecure defaults turned off.
- Mocks turn on when `NEXT_PUBLIC_USE_MOCKS` is `1` (set at a demo deployment's host), and when `NEXT_PUBLIC_API_URL` is unset and mocks are not turned off. The committed `WebApp/.env.production` turns them off. Before a real launch, confirm `NEXT_PUBLIC_API_URL` points at the live API.
- Nothing sensitive is publicly reachable: `.env`, source maps, backups, logs, `.git`, database dumps, config files, private uploads.
- File, database and backup permissions follow least privilege. Protect sensitive operations, backups and uploads.

## Dependencies

- Run `npm audit`, update vulnerable or outdated packages safely, remove unused dependencies and review the lockfiles.
- MobileApp: add or upgrade packages with `npx expo install` (SDK-compatible versions), then run `npx expo-doctor`.

## Privacy and data protection

- Collect, store and return only the data that's needed. Never expose unnecessary sensitive information in API responses.
- Data access, correction and deletion requests go through a secure process that verifies identity, so nobody can request deletion of someone else's data.
- Consent preferences are stored and respected server-side. Users can change or withdraw them.
- Data retention periods, security measures and third-party sharing must be defined and match the privacy notice.
- Every marketing email has a working unsubscribe link that's honored. Review email templates for this.
- Never claim legal compliance without evidence. Flag items for qualified legal review.

## Payments

- Test only in sandbox: success, failure, cancellation and duplicate submissions (idempotency keys or server-side dedupe).
- Never run live payments without explicit authorization. Never store raw card data.
- Don't show misleading prices or hidden fees. Totals shown must match what's charged.

## Operations

- Backups must be configured, and recovery steps documented. Verify, don't assume.
- Set up domain email, DNS and the custom domain only when credentials and provider access are available. Otherwise report BLOCKED.

## Architecture and docs

- Config and secrets live in environment variables, never hard-coded.
- Keep secrets of the seed (`SUPER_ADMIN_PASSWORD`) out of the server's environment and out of every file that is committed.
- Document project setup, env vars (names and purpose, never values), API usage and important business logic.
- Use established security libraries. Before broad config changes or disabling a security control, understand the impact. Keep a rollback path for risky changes.
