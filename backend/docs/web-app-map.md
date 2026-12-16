# Screens, endpoints and tables

Which screen of the web app does what, through which endpoint, with which tables. Read it before you change an endpoint, to see who depends on it.

`sessions`, `users` and `facilities` are read on every request with a session, so they are listed only where they are the point. "Form" names the fields the screen sends.

## Before log-in

| Screen | Action | Data | Endpoint | Tables |
| --- | --- | --- | --- | --- |
| Get started (`/request-demo`) | Sign up | Form: name, facility, city, phone, email, number of courts, note. Added: time zone, currency | `POST /api/auth/register` | writes `facilities`, `users`, `facility_hours`, `user_tokens` |
| | "Send again" | Email | `POST /api/auth/resend-verification` | `users`, writes `user_tokens` |
| Book a demo, Get a quote (`/request-demo?intent=demo`, `quote`) | Send the request | The same form | `POST /api/leads` | writes `leads` |
| Confirm email (`/verify-email`) | Open the emailed link | Token | `POST /api/auth/verify-email` | writes `users`, `user_tokens` |
| Log in (`/sign-in`) | Log in | Email, password | `POST /api/auth/sign-in`, then `GET /api/me` | `users`, writes `sessions` |
| Forgot password | Ask for a link | Email | `POST /api/auth/forgot-password` | `users`, writes `user_tokens` |
| Reset password | Check the link, then save | Token, new password | `GET /api/auth/reset-password/:token`, `POST /api/auth/reset-password` | writes `users`, `user_tokens`, deletes `sessions` |
| Landing page, legal pages | None | | None | |

## Every page after log-in

| Part | Action | Endpoint | Tables |
| --- | --- | --- | --- |
| Session | Loads the owner and facility | `GET /api/me` | `sessions`, `users`, `facilities` |
| Log out | Ends the session | `POST /api/auth/sign-out` | deletes from `sessions` |
| Bell | Number of unread notifications | `GET /api/notifications/unread-count` | `notifications` |
| Help assistant | Lists, opens, starts, continues and deletes chats | `GET`, `POST /api/help/chats`, `GET`, `DELETE /api/help/chats/:id`, `POST /api/help/chats/:id/messages` | `help_chats`, `help_messages` |
| | Works out its answers each time they are shown | `GET` on analytics, bookings, courts, customers, payments, outstanding, rates and discounts | the tables of those endpoints |

## Dashboard and opportunities

| Screen | Action | Data | Endpoint | Tables |
| --- | --- | --- | --- | --- |
| Dashboard (`/`) | Show the report for a period, and compare it | Dates, dates to compare with, days ahead | `GET /api/analytics` | `bookings`, `courts`, `customers`, `facility_hours` |
| Opportunities | List by status | Status | `GET /api/opportunities` | `opportunities` |
| Opportunity | Show one | | `GET /api/opportunities/:id` | `opportunities` |
| | Start, resolve, dismiss, reopen | Note | `POST /api/opportunities/:id/start`, `/resolve`, `/dismiss`, `/reopen` | writes `opportunities` |
| | Send the suggested payment reminder | | `POST /api/bookings/:id/payment-reminders` | see Booking |
| | Create the suggested rate or discount | | Opens the pricing form, filled in | see Pricing |

## Bookings

| Screen | Action | Data | Endpoint | Tables |
| --- | --- | --- | --- | --- |
| Bookings | List, filter, search | Dates, court, status, text, order | `GET /api/bookings` | `bookings`, `courts`, `customers` |
| | Day view of all courts | Date | `GET /api/courts`, `GET /api/courts/:id/availability` | `courts`, `bookings`, `facility_hours`, `pricing_rules` |
| New booking | Choose a customer, or add one | Text | `GET /api/customers`, `POST /api/customers` | `customers` |
| | Choose a slot | Court, date | `GET /api/courts/:id/availability` | as above |
| | See the price | Court, start, end, discount | `POST /api/bookings/quote` | `courts`, `pricing_rules`, `discounts` |
| | Book | Form: customer, court, start, end, discount, notes | `POST /api/bookings` | writes `bookings`, `booking_events`, `notifications`, `discounts` (uses), `facilities` (booking number) |
| Booking | Show it with history and payments | | `GET /api/bookings/:id` | `bookings`, `booking_events`, `payments` |
| | Cancel | Reason, and what happens to what was paid | `POST /api/bookings/:id/cancel` | writes `bookings`, `booking_events`, `booking_adjustments`, `notifications`, `opportunities` |
| | Completed, no-show, undo | Status | `POST /api/bookings/:id/status` | writes `bookings`, `booking_events` |
| | Record a payment | See Payments | `POST /api/payments` | see Payments |
| | Send a payment reminder | | `POST /api/bookings/:id/payment-reminders` | `customers`, writes `booking_events`, `rate_limits` |
| | Record a refund | Amount, method, note | `POST /api/bookings/:id/refunds` | writes `bookings`, `booking_events`, `booking_adjustments` |
| | Keep a refund as credit | Amount, the customer agrees, note | `POST /api/bookings/:id/credits` | writes `bookings`, `booking_events`, `booking_adjustments`, `customer_credits` |
| | Pay with credit | Amount | `POST /api/bookings/:id/credit-payments` | writes `payments`, `credit_uses`, `customer_credits`, `bookings`, `booking_events` |
| Edit booking | Change customer or notes | Customer, notes | `PATCH /api/bookings/:id` | writes `bookings`, `booking_events` |
| Reschedule | Move it | Court, start, end | `POST /api/bookings/quote`, `POST /api/bookings/:id/reschedule` | writes `bookings`, `booking_events`, `booking_adjustments` |

## Courts

| Screen | Action | Data | Endpoint | Tables |
| --- | --- | --- | --- | --- |
| Courts | List with today's use | Status | `GET /api/courts` | `courts`, `bookings`, `facility_hours` |
| Court | Show it, its day and its rates | Date | `GET /api/courts/:id`, `GET /api/courts/:id/availability`, `GET /api/pricing/rules?courtId=` | the same, `pricing_rules` |
| | Activate, maintenance, deactivate | Status | `PATCH /api/courts/:id` | writes `courts`, `notifications` |
| | Delete | | `DELETE /api/courts/:id` | deletes from `courts`, with its own rates |
| Court calendar | One court, day by day | Date | `GET /api/courts/:id/availability` | `courts`, `bookings`, `facility_hours`, `pricing_rules` |
| New court, Edit court | Save | Form: name, sport, surface, indoor, status, rate, slot length, notes | `POST /api/courts`, `PATCH /api/courts/:id` | `subscriptions` (court limit), writes `courts`, `pricing_history` |

## Customers

| Screen | Action | Data | Endpoint | Tables |
| --- | --- | --- | --- | --- |
| Customers | List, filter, sort, search | Text, filter, order | `GET /api/customers` | `customers`, `bookings` |
| Customer | Show with totals, last bookings and payments | | `GET /api/customers/:id`, `GET /api/bookings?customerId=`, `GET /api/payments?customerId=` | `customers`, `customer_notes`, `bookings`, `payments` |
| | See credit: balance, source and use | | `GET /api/customers/:id/credits` | `customer_credits`, `credit_uses`, `bookings` |
| | Add or delete a note | Text | `POST /api/customers/:id/notes`, `DELETE /api/customers/:id/notes/:noteId` | writes `customer_notes` |
| | Activate, deactivate | Status | `PATCH /api/customers/:id` | writes `customers` |
| | Delete | | `DELETE /api/customers/:id` | deletes from `customers`, `customer_notes` |
| New customer, Edit customer | Save | Form: name, phone, email, regular yes or no, usual court, day, time and length, first note | `POST /api/customers`, `PATCH /api/customers/:id` | writes `customers`, `customer_notes` |
| Customer bookings, Customer payments | Full lists | | `GET /api/bookings?customerId=`, `GET /api/payments?customerId=` | `bookings`, `payments` |

## Payments

| Screen | Action | Data | Endpoint | Tables |
| --- | --- | --- | --- | --- |
| Payments | Received, newest first | | `GET /api/payments` | `payments`, `bookings`, `customers` |
| | Outstanding | Order | `GET /api/payments/outstanding` | `bookings`, `customers`, `courts` |
| Payment | Show it with its booking | | `GET /api/payments/:id`, `GET /api/bookings/:id` | `payments`, `bookings` |
| Record payment | Save | Form: booking, amount, method, note | `POST /api/payments` | writes `payments`, `bookings` (amount paid), `booking_events`, `notifications`, `opportunities` |

## Pricing

| Screen | Action | Data | Endpoint | Tables |
| --- | --- | --- | --- | --- |
| Pricing | Base rates, special rates, discounts | | `GET /api/courts`, `GET /api/pricing/rules`, `GET /api/pricing/discounts` | `courts`, `pricing_rules`, `discounts` |
| Special rate | Add, change, switch on or off, delete | Form: name, court or all, days, hours, rate, active | `POST /api/pricing/rules`, `GET`, `PATCH`, `DELETE /api/pricing/rules/:id` | writes `pricing_rules`, `pricing_history` |
| Discount | Show it | | `GET /api/pricing/discounts/:id` | `discounts` |
| New discount, Edit discount | Save, switch on or off, delete | Form: name, code, kind, value, courts, dates, days, hours, most uses, active | `POST /api/pricing/discounts`, `PATCH`, `DELETE /api/pricing/discounts/:id` | writes `discounts`, `pricing_history` |
| | Close the opportunity it came from | | `POST /api/opportunities/:id/resolve` | writes `opportunities` |
| Price history | List | | `GET /api/pricing/history` | `pricing_history` |

## Facility, notifications and settings

| Screen | Action | Data | Endpoint | Tables |
| --- | --- | --- | --- | --- |
| Facility | Show | | `GET /api/facility` | `facilities`, `facility_hours` |
| Edit facility | Save | Form: name, description, sports, address, city, state, postal code, country, phone, email, website | `PATCH /api/facility` | writes `facilities` |
| Opening hours | Save | Seven days: closed, opens, closes | `PUT /api/facility/hours` | writes `facility_hours` |
| Booking settings | Save | Form: currency, time zone, slot length, cancellation window, days ahead | `PATCH /api/facility` | writes `facilities` |
| Notifications | List, filter, mark all read | Unread, kind | `GET /api/notifications`, `POST /api/notifications/read-all` | `notifications` |
| Notification | Show, mark read or unread | | `GET /api/notifications/:id`, `POST /api/notifications/:id/read`, `/unread` | writes `notifications` |
| Profile | Save | Form: first name, last name, email, phone | `PATCH /api/me` | writes `users`, and `user_tokens` for a new email |
| Notification settings | Save | Each switch, and how long before a game | `GET`, `PUT /api/me/notification-preferences` | writes `notification_preferences` |
| Billing | Show the facility's own terms and invoices | | `GET /api/billing/subscription` | `subscriptions`, `plan_requests`, `invoices`, `courts` |
| | Ask to renew, or for another plan | Plan | `GET /api/billing/plans`, `POST /api/billing/requests` | `plans`, writes `plan_requests` |
| Settings, Billing after the end | Download everything | | `GET /api/export` | reads every table of the facility |
| Every page | Notice near and after the end of a trial or a plan | | `GET /api/billing/subscription` | `subscriptions` |
| Settings, More | Links to the above. The theme is kept in the browser | | | |

## In the demo, but not in the backend

`GET /api/owner/dashboard` exists in the web app's demo server. No web screen calls it, so it was not built.
