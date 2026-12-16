import { and, desc, eq, isNull, or, sql } from 'drizzle-orm';
import type { Logger } from 'pino';

import type { Database } from '../db/client.ts';
import { bookings, courts, customers, facilities, notificationPreferences, notifications as sent, users } from '../db/schema/index.ts';
import { localText } from '../db/sql.ts';
import type { Owner } from '../http/owner.ts';
import { addDays, clockOf, formatClock, formatDay, nowIn, todayIn } from '../lib/localTime.ts';
import { formatMoney } from '../lib/money.ts';
import { isUnpaid, owed } from '../modules/bookings/repository.ts';
import { findTerms } from '../modules/billing/repository.ts';
import { formatPrice } from '../modules/billing/service.ts';
import { addNotification, findRecipient } from '../modules/notifications/repository.ts';
import type { EmailSetting, NotificationService } from '../modules/notifications/service.ts';
import { detect } from '../modules/opportunities/detect.ts';
import { dropPastRisks, raise } from '../modules/opportunities/repository.ts';
import { readRules } from '../modules/opportunities/rules.ts';

/**
 * What happens without anybody asking: booking reminders every minute, and once
 * a morning notices about the trial or the renewal, opportunities, unpaid balances and the daily summary. Several
 * servers may run these at once. The database makes sure each thing happens once.
 */

/** The morning run starts at this hour on the facility's clock. */
const MORNING = 6;
/** So a facility with a long list of old debts is not flooded. The largest go first. */
const UNPAID_PER_DAY = 5;
const UNPAID_FOR_DAYS = 14;

const MOST_REMINDERS_AT_ONCE = 500;

/** The owner hears about the end of their trial this many days ahead, and once more when it has come. Fewest first. */
const TRIAL_NOTICE_DAYS = [1, 7];
/** The same for the renewal date of a paid plan. 0 is the day itself. */
const RENEWAL_NOTICE_DAYS = [0, 3, 7];

type Dependencies = { db: Database; notifications: NotificationService; log: Logger };

export type Jobs = ReturnType<typeof createJobs>;

export function createJobs({ db, notifications, log }: Dependencies) {
  type News = Parameters<typeof addNotification>[2] & { path: string };

  /** Adds it to the list and, the first time only, emails it. An email that fails is logged, and the rest go on. */
  async function tell(facilityId: string, setting: EmailSetting | 'always' | null, { path, ...notification }: News) {
    if (!(await addNotification(db, facilityId, notification)) || !setting) return;
    await notifications.email(facilityId, setting, { title: notification.title, body: notification.body, path }).catch((err: unknown) => log.error({ err, facilityId }, 'Could not email the owner'));
  }

  /** Games that start within the time the owner chose, for owners who want to be reminded. */
  async function bookingReminders() {
    const localNow = sql`(now() at time zone ${facilities.timezone})`;
    const onceKey = sql<string>`'starts:' || ${bookings.id} || ':' || to_char(${bookings.startAt}, 'YYYYMMDDHH24MI')`;
    const due = await db
      .select({ id: bookings.id, facilityId: bookings.facilityId, startAt: localText(bookings.startAt), court: courts.name, customer: customers.name, onceKey })
      .from(bookings)
      .innerJoin(facilities, eq(facilities.id, bookings.facilityId))
      .innerJoin(users, and(eq(users.facilityId, facilities.id), eq(users.status, 'ACTIVE')))
      .innerJoin(courts, eq(courts.id, bookings.courtId))
      .innerJoin(customers, eq(customers.id, bookings.customerId))
      .leftJoin(notificationPreferences, eq(notificationPreferences.userId, users.id))
      // The key has the start time in it, so a booking that is moved is reminded about again.
      .leftJoin(sent, and(eq(sent.facilityId, bookings.facilityId), eq(sent.onceKey, onceKey)))
      .where(
        and(
          sql`${bookings.status} in ('CONFIRMED', 'PENDING')`,
          // No zone is further than this from UTC. It lets the index on start_at narrow the search.
          sql`${bookings.startAt} between (now() at time zone 'UTC') - interval '1 day' and (now() at time zone 'UTC') + interval '3 days'`,
          sql`${bookings.startAt} > ${localNow}`,
          sql`${bookings.startAt} <= ${localNow} + make_interval(mins => coalesce(${notificationPreferences.reminderLeadMinutes}, 60))`,
          or(isNull(notificationPreferences.userId), and(notificationPreferences.bookingReminders, or(notificationPreferences.push, notificationPreferences.email))),
          isNull(sent.id),
        ),
      )
      .orderBy(bookings.startAt)
      .limit(MOST_REMINDERS_AT_ONCE);
    for (const b of due) {
      await tell(b.facilityId, 'bookingReminders', {
        type: 'BOOKING_REMINDER',
        title: `Upcoming: ${b.court}`,
        body: `${b.customer} is booked for ${formatClock(clockOf(b.startAt))}. The court should be ready 10 minutes before.`,
        link: { kind: 'booking', id: b.id },
        onceKey: b.onceKey,
        path: `/booking/${b.id}`,
      });
    }
    return due.length;
  }

  async function trialNotice({ facilityId }: Owner) {
    const terms = await findTerms(db, facilityId);
    if (terms?.status !== 'TRIALING') return;
    const { plan, daysLeft, renewsOn, ended } = terms;
    const notice = TRIAL_NOTICE_DAYS.find((days) => daysLeft <= days);
    if (!notice && !ended) return;
    const after = 'you can still see and export all your data, finish the bookings you have and record payments, but not add anything new';
    const news = ended
      ? { title: 'Your trial has ended', body: `Your trial of ${plan} has ended. Your data is safe: ${after}. Renew or change plan under Settings, Subscription and billing.` }
      : { title: `Your trial ends in ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'}`, body: `From ${formatDay(renewsOn)} ${after}. To go on with ${plan}, or to change plan, ask for it under Settings, Subscription and billing.` };
    // With the date, so a trial that is extended is announced again.
    await tell(facilityId, 'always', { type: 'SYSTEM', ...news, onceKey: `trial:${renewsOn}:${ended ? 'ended' : notice}`, path: '/settings/billing' });
  }

  async function renewalNotice({ facilityId }: Owner) {
    const terms = await findTerms(db, facilityId);
    if (terms?.status !== 'ACTIVE' && terms?.status !== 'PAST_DUE') return;
    const { plan, daysLeft, renewsOn, worksUntil, ended } = terms;
    const notice = RENEWAL_NOTICE_DAYS.find((days) => daysLeft <= days);
    if (notice === undefined && !ended) return;
    const where = 'under Settings, Subscription and billing';
    const grace = worksUntil > renewsOn ? `Everything keeps working until ${formatDay(worksUntil)}. After that` : 'After that day';
    const news = ended
      ? { title: 'Your plan has ended', body: `${plan} was due for renewal on ${formatDay(renewsOn)}. Your data is safe: you can still see and export all of it, finish the bookings you have and record payments, but not add anything new. Renew or change plan ${where}.` }
      : {
          title: daysLeft > 0 ? `Your plan is due for renewal in ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'}` : daysLeft === 0 ? 'Your plan is due for renewal today' : 'Your plan is due for renewal',
          body: `${plan}, ${formatPrice(terms)}, is due for renewal on ${formatDay(renewsOn)}. Nothing is charged automatically: ask to renew or change plan ${where}. ${grace} you can't add anything new until it is renewed.`,
        };
    await tell(facilityId, 'always', { type: 'SYSTEM', ...news, onceKey: `renewal:${renewsOn}:${ended ? 'ended' : notice}`, path: '/settings/billing' });
  }

  async function opportunities(owner: Owner) {
    await dropPastRisks(db, owner.facilityId, nowIn(owner.timezone));
    const { rules, problems } = await readRules(db);
    if (problems.length > 0) log.error({ problems }, 'Opportunity rules with a mistake were left out');
    for (const { finding, raiseAgainAfterDays } of await detect(db, owner, rules)) {
      const id = await raise(db, owner.facilityId, finding, raiseAgainAfterDays);
      if (!id) continue;
      await tell(owner.facilityId, null, { type: 'SYSTEM', title: 'New revenue opportunity', body: `${finding.title}. See the suggested action.`, link: { kind: 'opportunity', id }, path: `/opportunities/${id}` });
    }
  }

  async function unpaidBalances({ facilityId, timezone }: Owner) {
    const today = todayIn(timezone);
    const onceKey = sql<string>`'unpaid:' || ${bookings.id}`;
    const rows = await db
      .select({ id: bookings.id, reference: bookings.reference, customer: customers.name, onceKey })
      .from(bookings)
      .innerJoin(customers, eq(customers.id, bookings.customerId))
      .leftJoin(sent, and(eq(sent.facilityId, bookings.facilityId), eq(sent.onceKey, onceKey)))
      .where(
        and(
          eq(bookings.facilityId, facilityId),
          isUnpaid,
          sql`${bookings.startAt} < ${today} and ${bookings.startAt} >= ${addDays(today, -UNPAID_FOR_DAYS)}`,
          isNull(sent.id),
        ),
      )
      .orderBy(desc(owed), bookings.startAt)
      .limit(UNPAID_PER_DAY);
    for (const b of rows) {
      await tell(facilityId, 'paymentReminders', {
        type: 'PAYMENT_REMINDER',
        title: 'Balance still unpaid',
        body: `${b.customer} has not paid for ${b.reference}. Send a reminder or record a payment.`,
        link: { kind: 'booking', id: b.id },
        onceKey: b.onceKey,
        path: `/booking/${b.id}`,
      });
    }
  }

  /** "Yesterday's revenue and today's bookings, each morning", as the switch in Settings says. */
  async function dailySummary({ facilityId, timezone, currency }: Owner) {
    const today = todayIn(timezone);
    const yesterday = addDays(today, -1);
    const on = (date: string) => sql`(${bookings.startAt} >= ${date} and ${bookings.startAt} < ${addDays(date, 1)})`;
    const [row] = await db
      .select({
        revenue: sql<number>`coalesce(sum(${bookings.total}) filter (where ${on(yesterday)}), 0)::float8`,
        played: sql<number>`(count(*) filter (where ${on(yesterday)}))::int`,
        today: sql<number>`(count(*) filter (where ${on(today)}))::int`,
        first: sql<string | null>`${localText(sql`min(${bookings.startAt}) filter (where ${on(today)})`)}`,
      })
      .from(bookings)
      .where(and(eq(bookings.facilityId, facilityId), sql`${bookings.status} <> 'CANCELLED'`, sql`${bookings.startAt} >= ${yesterday} and ${bookings.startAt} < ${addDays(today, 1)}`));
    const { revenue, played, today: ahead, first } = row!;
    const games = (n: number) => `${n} ${n === 1 ? 'booking' : 'bookings'}`;
    const body = [
      played > 0 ? `Yesterday: ${formatMoney(revenue, currency)} from ${games(played)}.` : 'Yesterday: no bookings.',
      ahead > 0 ? `Today: ${games(ahead)}, the first at ${formatClock(clockOf(first!))}.` : 'Today: no bookings yet.',
    ].join(' ');
    await notifications.email(facilityId, 'dailySummary', { title: 'Your daily summary', body, path: '/' });
  }

  /** Takes one facility whose morning has come and whose jobs have not run today. Others running this skip it. */
  async function claimFacility() {
    const local = sql`(now() at time zone ${facilities.timezone})`;
    const next = db
      .select({ id: facilities.id })
      .from(facilities)
      .where(
        and(
          sql`extract(hour from ${local}) >= ${MORNING}`,
          sql`${facilities.dailyJobsRanOn} is distinct from ${local}::date`,
          sql`exists (select 1 from ${users} where ${users.facilityId} = ${facilities.id} and ${users.status} = 'ACTIVE')`,
        ),
      )
      .limit(1)
      .for('update', { skipLocked: true });
    const [row] = await db
      .update(facilities)
      .set({ dailyJobsRanOn: sql`${local}::date`, updatedAt: sql`${facilities.updatedAt}` })
      .where(sql`${facilities.id} = (${next})`)
      .returning({ facilityId: facilities.id, timezone: facilities.timezone, currency: facilities.currency });
    return row ? { ...row, userId: '', name: 'SportVenue' } : null;
  }

  async function morning() {
    let done = 0;
    for (let owner = await claimFacility(); owner; owner = await claimFacility()) {
      done++;
      const { facilityId } = owner;
      const preferences = (await findRecipient(db, facilityId))?.preferences;
      const steps: [string, boolean, (o: Owner) => Promise<void>][] = [
        ['trial', true, trialNotice],
        ['renewal', true, renewalNotice],
        ['opportunities', true, opportunities],
        ['unpaid balances', !!preferences?.paymentReminders && (preferences.push || preferences.email), unpaidBalances],
        ['daily summary', !!preferences?.dailySummary, dailySummary],
      ];
      for (const [step, wanted, run] of steps) {
        // One that fails must not stop the others, or the other facilities.
        if (wanted) await run(owner).catch((err: unknown) => log.error({ err, facilityId, step }, 'A morning job failed'));
      }
    }
    return done;
  }

  return { bookingReminders, morning };
}
