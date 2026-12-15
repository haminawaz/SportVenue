import { and, asc, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';

import type { Database } from '../../db/client.ts';
import { bookings, courts, customers } from '../../db/schema/index.ts';
import { localText, momentText } from '../../db/sql.ts';
import type { Owner } from '../../http/owner.ts';
import { addDays, clockOf, dateOf, daysBetween, daysOf, formatClock, minutesOf, nowIn, weekdayOf, WEEKDAYS } from '../../lib/localTime.ts';
import { round2 } from '../../lib/money.ts';
import { findFacility, findHours, type Hours } from '../facility/repository.ts';
import type { Finding } from './repository.ts';

/**
 * Looks for patterns worth acting on, once a day for each facility. The limits
 * below are the ones the app's sample opportunities describe, for example "6%
 * between 1 PM and 5 PM over the last 4 weeks" or "booked for 6 weeks running".
 */

const WORKDAYS = [1, 2, 3, 4, 5];
const MINUTES_OF_DAY = { morning: [8 * 60, 12 * 60], afternoon: [13 * 60, 17 * 60] } as const;
const EVENING_STARTS = 18 * 60;
const EVENING_ENDS = 23 * 60;

/** Below this share of a quiet stretch booked, suggest a discount. */
const QUIET_PERCENT = 10;
const QUIET_WEEKS = 4;
const QUIET_DISCOUNT = 15;
/** What a discount might fill: the estimate shown as "revenue at stake". */
const QUIET_GAIN = 0.2;

const FULL_WEEKDAYS_IN_A_ROW = 6;
const FULL_WEEKENDS_IN_A_ROW = 5;
const PRICE_INCREASE = 10;

const LAPSED_AFTER_DAYS = 21;
/** Someone gone for longer has moved on. */
const LAPSED_UNTIL_DAYS = 60;
const REGULAR_BOOKINGS = 4;
const REGULAR_WEEKS = 8;

const RISK_OF_LAST = 5;
const RISK_CANCELLED = 2;
const RISK_DAYS_AHEAD = 7;

/** So one bad week does not fill the list. */
const MOST_PER_TYPE = 3;

type Game = { courtId: string; date: string; start: number; end: number; total: number };
type Court = { id: string; name: string; hourlyRate: number; createdOn: string };

const overlapMinutes = (g: Game, start: number, end: number) => Math.max(0, Math.min(g.end, end) - Math.max(g.start, start));
/** "6 PM", or "6:30 PM" when it is not on the hour. */
const hourLabel = (minute: number) => formatClock(`${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`).replace(':00', '');
const clockText = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

/** The next of these days after today that the facility is open. */
const nextDay = (today: string, weekdays: number[], hours: Hours[]) => daysOf(addDays(today, 1), addDays(today, 7)).find((d) => weekdays.includes(weekdayOf(d)) && !hours[weekdayOf(d)]!.closed);

/** The part of a stretch of the day the facility is open. */
function openPart(day: Hours, start: number, end: number): [number, number] {
  return day.closed ? [0, 0] : [Math.max(start, minutesOf(day.open)), Math.min(end, minutesOf(day.close))];
}

function quietCourts(today: string, courtList: Court[], games: Game[], hours: Hours[]): Finding[] {
  const since = addDays(today, -7 * QUIET_WEEKS);
  const days = daysOf(since, addDays(today, -1)).filter((d) => WORKDAYS.includes(weekdayOf(d)));
  return courtList.flatMap((court) => {
    const own = games.filter((g) => g.courtId === court.id && g.date >= since);
    // A new court, or one nobody plays on at all, is a different problem from a quiet afternoon.
    if (court.createdOn > since || own.length === 0) return [];
    const parts = Object.entries(MINUTES_OF_DAY).flatMap(([part, [start, end]]) => {
      const open = days.reduce((sum, d) => {
        const [from, to] = openPart(hours[weekdayOf(d)]!, start, end);
        return sum + Math.max(0, to - from);
      }, 0);
      const booked = own.filter((g) => WORKDAYS.includes(weekdayOf(g.date))).reduce((sum, g) => sum + overlapMinutes(g, start, end), 0);
      return open > 0 ? [{ part, start, end, open, percent: (booked / open) * 100 }] : [];
    });
    const quietest = parts.sort((a, b) => a.percent - b.percent)[0];
    if (!quietest || quietest.percent >= QUIET_PERCENT) return [];
    const { part, start, end, open, percent } = quietest;
    const next = nextDay(today, WORKDAYS, hours);
    return [
      {
        type: 'LOW_UTILIZATION',
        subject: `court:${court.id}:${part}`,
        title: `${court.name} is quiet on weekday ${part}s`,
        description: `${court.name} averaged ${Math.round(percent)}% utilization between ${hourLabel(start)} and ${hourLabel(end)} on weekdays over the last ${QUIET_WEEKS} weeks.`,
        courtId: court.id,
        ...(next && { startAt: `${next}T${clockText(start)}:00`, endAt: `${next}T${clockText(end)}:00` }),
        recommendedAction: { type: 'DISCOUNT', value: QUIET_DISCOUNT, unit: 'PERCENT', window: { weekdays: WORKDAYS, startTime: clockText(start), endTime: clockText(end) } },
        potentialRevenue: Math.round((open / 60) * QUIET_GAIN * court.hourlyRate * (1 - QUIET_DISCOUNT / 100)),
      },
    ];
  });
}

function fullEvenings(today: string, courtList: Court[], games: Game[], hours: Hours[]): Finding[] {
  return courtList.flatMap((court) =>
    WEEKDAYS.flatMap((dayName, weekday): Finding[] => {
      const [start, end] = openPart(hours[weekday]!, EVENING_STARTS, EVENING_ENDS);
      if (end - start < 60) return [];
      const weekend = weekday === 0 || weekday === 6;
      const inARow = weekend ? FULL_WEEKENDS_IN_A_ROW : FULL_WEEKDAYS_IN_A_ROW;
      const last = daysOf(addDays(today, -7 * inARow), addDays(today, -1)).filter((d) => weekdayOf(d) === weekday);
      const own = games.filter((g) => g.courtId === court.id);
      const full = last.length === inARow && last.every((d) => own.filter((g) => g.date === d).reduce((sum, g) => sum + overlapMinutes(g, start, end), 0) >= end - start);
      if (!full) return [];
      const lastFour = own.filter((g) => last.slice(-4).includes(g.date));
      const revenue = lastFour.reduce((sum, g) => sum + (g.total * overlapMinutes(g, start, end)) / (g.end - g.start), 0);
      const next = nextDay(today, [weekday], hours);
      const hoursText = `from ${hourLabel(start)} to ${hourLabel(end)}`;
      return [
        {
          type: weekend ? 'FULLY_BOOKED_PERIOD' : 'PRICE_OPPORTUNITY',
          subject: `court:${court.id}:evening:${weekday}`,
          title: weekend ? `${dayName} nights on ${court.name} were full` : `${dayName} evenings on ${court.name} sell out`,
          description: weekend ? `Every slot ${hoursText} was booked for ${inARow} ${dayName}s in a row.` : `Every ${dayName} slot ${hoursText} was booked for ${inARow} weeks running.`,
          courtId: court.id,
          ...(next && { startAt: `${next}T${clockText(start)}:00`, endAt: `${next}T${clockText(end)}:00` }),
          recommendedAction: { type: 'PRICE_INCREASE', value: PRICE_INCREASE, unit: 'PERCENT', window: { weekdays: [weekday], startTime: clockText(start), endTime: clockText(end) } },
          potentialRevenue: Math.round(revenue * (PRICE_INCREASE / 100)),
        },
      ];
    }),
  );
}

async function unpaidBalances(db: Database, owner: Owner, today: string): Promise<Finding[]> {
  const owed = sql<number>`(${bookings.total} - ${bookings.amountPaid})`;
  const rows = await db
    .select({ id: bookings.id, courtId: bookings.courtId, courtName: courts.name, customerId: bookings.customerId, customerName: customers.name, date: sql<string>`${bookings.startAt}::date::text`, owed: owed.mapWith(Number) })
    .from(bookings)
    .innerJoin(courts, eq(courts.id, bookings.courtId))
    .innerJoin(customers, eq(customers.id, bookings.customerId))
    .where(and(eq(bookings.facilityId, owner.facilityId), sql`${bookings.status} <> 'CANCELLED' and ${bookings.amountPaid} < ${bookings.total}`, sql`${bookings.startAt} < ${today}`))
    .orderBy(desc(owed), asc(bookings.startAt))
    .limit(MOST_PER_TYPE);
  return rows.map((b) => ({
    type: 'OUTSTANDING_PAYMENT',
    subject: `booking:${b.id}`,
    title: `${b.customerName} has an unpaid balance`,
    description: `The ${b.courtName} booking on ${b.date} has not been fully paid.`,
    courtId: b.courtId,
    bookingId: b.id,
    customerId: b.customerId,
    recommendedAction: { type: 'REMIND' },
    potentialRevenue: b.owed,
  }));
}

async function likelyCancellations(db: Database, owner: Owner, now: string, windowHours: number): Promise<Finding[]> {
  if (windowHours === 0) return [];
  const upcoming = await db
    .selectDistinctOn([bookings.customerId], { id: bookings.id, courtId: bookings.courtId, customerId: bookings.customerId, customerName: customers.name, startAt: localText(bookings.startAt), endAt: localText(bookings.endAt), total: bookings.total })
    .from(bookings)
    .innerJoin(customers, eq(customers.id, bookings.customerId))
    .where(
      and(
        eq(bookings.facilityId, owner.facilityId),
        inArray(bookings.status, ['CONFIRMED', 'PENDING']),
        sql`${bookings.startAt} > ${now}`,
        sql`${bookings.startAt} < ${addDays(dateOf(now), RISK_DAYS_AHEAD)}`,
      ),
    )
    .orderBy(bookings.customerId, asc(bookings.startAt));
  if (upcoming.length === 0) return [];

  // Each of those customers' last bookings, and whether it was cancelled late.
  const ranked = db
    .select({
      customerId: bookings.customerId,
      late: sql<boolean>`coalesce(${bookings.status} = 'CANCELLED' and ${bookings.cancelledAt} at time zone ${owner.timezone} > ${bookings.startAt} - make_interval(hours => ${windowHours}), false)`.as('late'),
      position: sql<number>`row_number() over (partition by ${bookings.customerId} order by ${bookings.startAt} desc)`.as('position'),
    })
    .from(bookings)
    .where(
      and(
        eq(bookings.facilityId, owner.facilityId),
        inArray(
          bookings.customerId,
          upcoming.map((b) => b.customerId),
        ),
        sql`(${bookings.startAt} <= ${now} or ${bookings.status} = 'CANCELLED')`,
      ),
    )
    .as('ranked');
  const late = await db
    .select({ customerId: ranked.customerId, n: sql<number>`(count(*) filter (where ${ranked.late}))::int`, of: sql<number>`count(*)::int` })
    .from(ranked)
    .where(sql`${ranked.position} <= ${RISK_OF_LAST}`)
    .groupBy(ranked.customerId);

  return upcoming.flatMap((b): Finding[] => {
    const history = late.find((l) => l.customerId === b.customerId);
    if (!history || history.n < RISK_CANCELLED) return [];
    return [
      {
        type: 'CANCELLATION_RISK',
        subject: `booking:${b.id}`,
        title: `${b.customerName} may cancel`,
        description: `They cancelled ${history.n} of their last ${history.of} bookings less than ${windowHours} hours before the start.`,
        bookingId: b.id,
        customerId: b.customerId,
        courtId: b.courtId,
        startAt: b.startAt,
        endAt: b.endAt,
        recommendedAction: { type: 'CONTACT' },
        potentialRevenue: b.total,
      },
    ];
  });
}

async function lapsedRegulars(db: Database, owner: Owner, today: string): Promise<Finding[]> {
  const played = and(eq(bookings.facilityId, owner.facilityId), sql`${bookings.status} <> 'CANCELLED'`);
  const last = sql<string>`max(${bookings.startAt})`;
  const gone = db
    .select({ customerId: bookings.customerId, lastAt: last.as('last_at') })
    .from(bookings)
    .where(played)
    .groupBy(bookings.customerId)
    .having(sql`${last} < ${addDays(today, -LAPSED_AFTER_DAYS + 1)} and ${last} >= ${addDays(today, -LAPSED_UNTIL_DAYS)}`)
    .as('gone');
  const rows = await db
    .select({
      customerId: customers.id,
      name: customers.name,
      lastOn: sql<string>`${gone.lastAt}::date::text`,
      games: sql<number>`count(*)::int`,
      average: sql<number>`avg(${bookings.total})::float8`,
      usualCourt: sql<string>`mode() within group (order by ${bookings.courtId})`,
    })
    .from(gone)
    .innerJoin(customers, and(eq(customers.id, gone.customerId), eq(customers.status, 'ACTIVE')))
    .innerJoin(bookings, and(eq(bookings.customerId, gone.customerId), played, sql`${bookings.startAt} >= ${gone.lastAt} - make_interval(weeks => ${REGULAR_WEEKS})`))
    .groupBy(customers.id, gone.lastAt)
    .having(sql`count(*) >= ${REGULAR_BOOKINGS}`);

  return rows.map(({ customerId, name, lastOn, games, average, usualCourt }) => ({
    type: 'REPEAT_CUSTOMER',
    // With the date, so it can be raised again if they come back and lapse once more.
    subject: `customer:${customerId}:${lastOn}`,
    title: `${name} has not booked in ${Math.floor(daysBetween(lastOn, today) / 7)} weeks`,
    description: `They played ${games} times in the ${REGULAR_WEEKS} weeks before their last game on ${lastOn}.`,
    customerId,
    courtId: usualCourt,
    recommendedAction: { type: 'CONTACT' },
    // One game a week for the next four weeks.
    potentialRevenue: round2(average * 4),
  }));
}

/** Everything found today, the most valuable first within each kind. */
export async function detect(db: Database, owner: Owner): Promise<Finding[]> {
  const now = nowIn(owner.timezone);
  const today = dateOf(now);
  const since = addDays(today, -7 * FULL_WEEKDAYS_IN_A_ROW);

  const [facility, hours, courtList, recent] = await Promise.all([
    findFacility(db, owner.facilityId),
    findHours(db, owner.facilityId),
    db
      .select({ id: courts.id, name: courts.name, hourlyRate: courts.hourlyRate, createdAt: momentText(courts.createdAt, owner.timezone) })
      .from(courts)
      .where(and(eq(courts.facilityId, owner.facilityId), eq(courts.status, 'ACTIVE'))),
    db
      .select({ courtId: bookings.courtId, startAt: localText(bookings.startAt), endAt: localText(bookings.endAt), total: bookings.total })
      .from(bookings)
      .where(and(eq(bookings.facilityId, owner.facilityId), sql`${bookings.status} <> 'CANCELLED'`, gte(bookings.startAt, since), lt(bookings.startAt, today))),
  ]);
  const activeCourts = courtList.map((c) => ({ ...c, createdOn: dateOf(c.createdAt) }));
  const games = recent.map((b) => ({ courtId: b.courtId, date: dateOf(b.startAt), start: minutesOf(clockOf(b.startAt)), end: minutesOf(clockOf(b.endAt)), total: b.total }));

  const kinds = [
    quietCourts(today, activeCourts, games, hours),
    fullEvenings(today, activeCourts, games, hours),
    await unpaidBalances(db, owner, today),
    await likelyCancellations(db, owner, now, facility.cancellationWindowHours),
    await lapsedRegulars(db, owner, today),
  ];
  return kinds.flatMap((found) => found.sort((a, b) => b.potentialRevenue - a.potentialRevenue).slice(0, MOST_PER_TYPE));
}
