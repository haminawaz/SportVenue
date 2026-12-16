import { and, asc, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';

import type { Database } from '../../db/client.ts';
import { bookings, courts, customers } from '../../db/schema/index.ts';
import { localText, momentText } from '../../db/sql.ts';
import type { Owner } from '../../http/owner.ts';
import { addDays, clockOf, dateOf, daysBetween, daysOf, formatClock, minutesOf, nowIn, weekdayOf, WEEKDAYS } from '../../lib/localTime.ts';
import { round2 } from '../../lib/money.ts';
import { findFacility, findHours, type Hours } from '../facility/repository.ts';
import type { Finding } from './repository.ts';
import type { RuleKind, Rules, Settings } from './rules.ts';

/**
 * Looks for patterns worth a second look, once a day for each facility. When
 * something counts as one is the business's decision, in the table
 * opportunity_rules; this file only knows how each is worked out. To work one
 * out differently, change its function. To add one, add a function to DETECTORS,
 * its settings to rules.ts, and a row to the table.
 */

const WORKDAYS = [1, 2, 3, 4, 5];

/** Every amount is for this long: the app says "for the next 4 weeks". */
const ESTIMATE_WEEKS = 4;

type Game = { courtId: string; date: string; start: number; end: number; total: number };
type Court = { id: string; name: string; hourlyRate: number; createdOn: string };

/** What is known about a facility on the day of the check. Nothing here depends on the settings. */
type Facts = { db: Database; owner: Owner; now: string; today: string; cancellationWindowHours: number; hours: Hours[]; courts: Court[]; games: Game[] };

type Detector<Kind extends RuleKind> = (facts: Facts, settings: Settings[Kind]) => Finding[] | Promise<Finding[]>;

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

const quietCourts: Detector<'quietCourt'> = ({ today, courts: courtList, games, hours }, { weeks, belowPercent, periods, discountPercent, expectedGainPercent }) => {
  const since = addDays(today, -7 * weeks);
  const days = daysOf(since, addDays(today, -1)).filter((d) => WORKDAYS.includes(weekdayOf(d)));
  return courtList.flatMap((court) => {
    const own = games.filter((g) => g.courtId === court.id && g.date >= since);
    // A new court, or one nobody plays on at all, is a different problem from a quiet afternoon.
    if (court.createdOn > since || own.length === 0) return [];
    const parts = Object.entries(periods).flatMap(([part, period]) => {
      const [start, end] = [minutesOf(period.from), minutesOf(period.to)];
      const open = days.reduce((sum, d) => {
        const [from, to] = openPart(hours[weekdayOf(d)]!, start, end);
        return sum + Math.max(0, to - from);
      }, 0);
      const booked = own.filter((g) => WORKDAYS.includes(weekdayOf(g.date))).reduce((sum, g) => sum + overlapMinutes(g, start, end), 0);
      return open > 0 ? [{ part, start, end, open, percent: (booked / open) * 100 }] : [];
    });
    const quietest = parts.sort((a, b) => a.percent - b.percent)[0];
    if (!quietest || quietest.percent >= belowPercent) return [];
    const { part, start, end, open, percent } = quietest;
    const next = nextDay(today, WORKDAYS, hours);
    return [
      {
        type: 'LOW_UTILIZATION',
        subject: `court:${court.id}:${part}`,
        title: `${court.name} is quiet on weekday ${part}s`,
        description: `${court.name} averaged ${Math.round(percent)}% utilization between ${hourLabel(start)} and ${hourLabel(end)} on weekdays over the last ${weeks === 1 ? 'week' : `${weeks} weeks`}.`,
        courtId: court.id,
        ...(next && { startAt: `${next}T${clockText(start)}:00`, endAt: `${next}T${clockText(end)}:00` }),
        recommendedAction: { type: 'DISCOUNT', value: discountPercent, unit: 'PERCENT', window: { weekdays: WORKDAYS, startTime: clockText(start), endTime: clockText(end) } },
        potentialRevenue: Math.round((open / 60) * (ESTIMATE_WEEKS / weeks) * (expectedGainPercent / 100) * court.hourlyRate * (1 - discountPercent / 100)),
      },
    ];
  });
};

const fullEvenings: Detector<'fullEvenings'> = ({ today, courts: courtList, games, hours }, { hours: evening, weekdaysInARow, weekendsInARow, priceIncreasePercent }) =>
  courtList.flatMap((court) =>
    WEEKDAYS.flatMap((dayName, weekday): Finding[] => {
      const [start, end] = openPart(hours[weekday]!, minutesOf(evening.from), minutesOf(evening.to));
      if (end - start < 60) return [];
      const weekend = weekday === 0 || weekday === 6;
      const inARow = weekend ? weekendsInARow : weekdaysInARow;
      const last = daysOf(addDays(today, -7 * inARow), addDays(today, -1)).filter((d) => weekdayOf(d) === weekday);
      const own = games.filter((g) => g.courtId === court.id);
      const full = last.length === inARow && last.every((d) => own.filter((g) => g.date === d).reduce((sum, g) => sum + overlapMinutes(g, start, end), 0) >= end - start);
      if (!full) return [];
      const recent = last.slice(-ESTIMATE_WEEKS);
      const revenue = own.filter((g) => recent.includes(g.date)).reduce((sum, g) => sum + (g.total * overlapMinutes(g, start, end)) / (g.end - g.start), 0);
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
          recommendedAction: { type: 'PRICE_INCREASE', value: priceIncreasePercent, unit: 'PERCENT', window: { weekdays: [weekday], startTime: clockText(start), endTime: clockText(end) } },
          potentialRevenue: Math.round((revenue / recent.length) * ESTIMATE_WEEKS * (priceIncreasePercent / 100)),
        },
      ];
    }),
  );

const unpaidBalances: Detector<'unpaidBalance'> = async ({ db, owner, today }) => {
  const owed = sql<number>`(${bookings.total} - ${bookings.amountPaid})`;
  const rows = await db
    .select({ id: bookings.id, courtId: bookings.courtId, courtName: courts.name, customerId: bookings.customerId, customerName: customers.name, date: sql<string>`${bookings.startAt}::date::text`, owed: owed.mapWith(Number) })
    .from(bookings)
    .innerJoin(courts, eq(courts.id, bookings.courtId))
    .innerJoin(customers, eq(customers.id, bookings.customerId))
    .where(and(eq(bookings.facilityId, owner.facilityId), sql`${bookings.status} <> 'CANCELLED' and ${bookings.amountPaid} < ${bookings.total}`, sql`${bookings.startAt} < ${today}`))
    .orderBy(desc(owed), asc(bookings.startAt))
    // More than the list will ever show of one kind.
    .limit(50);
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
};

const likelyCancellations: Detector<'lateCancellation'> = async ({ db, owner, now, cancellationWindowHours: windowHours }, { lastBookings, cancelledLate, daysAhead }) => {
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
        sql`${bookings.startAt} < ${addDays(dateOf(now), daysAhead)}`,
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
    .where(sql`${ranked.position} <= ${lastBookings}`)
    .groupBy(ranked.customerId);

  return upcoming.flatMap((b): Finding[] => {
    const history = late.find((l) => l.customerId === b.customerId);
    if (!history || history.n < cancelledLate) return [];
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
};

const lapsedRegulars: Detector<'lapsedRegular'> = async ({ db, owner, today }, { absentDays, goneAfterDays, bookings: regularBookings, withinWeeks }) => {
  const played = and(eq(bookings.facilityId, owner.facilityId), sql`${bookings.status} <> 'CANCELLED'`);
  const last = sql<string>`max(${bookings.startAt})`;
  const gone = db
    .select({ customerId: bookings.customerId, lastAt: last.as('last_at') })
    .from(bookings)
    .where(played)
    .groupBy(bookings.customerId)
    .having(sql`${last} < ${addDays(today, -absentDays + 1)} and ${last} >= ${addDays(today, -goneAfterDays)}`)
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
    .innerJoin(bookings, and(eq(bookings.customerId, gone.customerId), played, sql`${bookings.startAt} >= ${gone.lastAt} - make_interval(weeks => ${withinWeeks}::int)`))
    .groupBy(customers.id, gone.lastAt)
    .having(sql`count(*) >= ${regularBookings}`);

  return rows.map(({ customerId, name, lastOn, games, average, usualCourt }) => ({
    type: 'REPEAT_CUSTOMER',
    // With the date, so it can be raised again if they come back and lapse once more.
    subject: `customer:${customerId}:${lastOn}`,
    title: `${name} has not booked in ${Math.floor(daysBetween(lastOn, today) / 7)} weeks`,
    description: `They played ${games} times in the ${withinWeeks} weeks before their last game on ${lastOn}.`,
    customerId,
    courtId: usualCourt,
    recommendedAction: { type: 'CONTACT' },
    // As if they came back for one game a week.
    potentialRevenue: round2(average * ESTIMATE_WEEKS),
  }));
};

const DETECTORS: { [Kind in RuleKind]: Detector<Kind> } = {
  quietCourt: quietCourts,
  fullEvenings,
  unpaidBalance: unpaidBalances,
  lateCancellation: likelyCancellations,
  lapsedRegular: lapsedRegulars,
};

/** What one kind finds, the most valuable first. Nothing if it is switched off. */
async function run<Kind extends RuleKind>(kind: Kind, facts: Facts, rules: Rules) {
  const rule = rules[kind];
  if (!rule) return [];
  const found = await DETECTORS[kind](facts, rule.settings);
  const most = found.sort((a, b) => b.potentialRevenue - a.potentialRevenue).slice(0, rule.mostAtOnce);
  return most.map((finding) => ({ finding, raiseAgainAfterDays: rule.raiseAgainAfterDays }));
}

/** Everything the rules find at one facility today. Rules are passed in, so facilities could have their own later. */
export async function detect(db: Database, owner: Owner, rules: Rules) {
  const now = nowIn(owner.timezone);
  const today = dateOf(now);
  const weeksBack = Math.max(rules.quietCourt?.settings.weeks ?? 0, rules.fullEvenings?.settings.weekdaysInARow ?? 0, rules.fullEvenings?.settings.weekendsInARow ?? 0);
  const since = addDays(today, -7 * weeksBack);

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
  const facts: Facts = {
    db,
    owner,
    now,
    today,
    cancellationWindowHours: facility.cancellationWindowHours,
    hours,
    courts: courtList.map((c) => ({ ...c, createdOn: dateOf(c.createdAt) })),
    games: recent.map((b) => ({ courtId: b.courtId, date: dateOf(b.startAt), start: minutesOf(clockOf(b.startAt)), end: minutesOf(clockOf(b.endAt)), total: b.total })),
  };

  const all = [];
  for (const kind of Object.keys(DETECTORS) as RuleKind[]) all.push(...(await run(kind, facts, rules)));
  return all;
}
