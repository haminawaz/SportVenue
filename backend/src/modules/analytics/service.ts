import type { Database } from '../../db/client.ts';
import type { Owner } from '../../http/owner.ts';
import { addDays, daysBetween, daysOf, minutesOf, weekdayOf } from '../../lib/localTime.ts';
import { round2 } from '../../lib/money.ts';
import { findHours } from '../facility/repository.ts';
import * as repository from './repository.ts';
import type { Period } from './repository.ts';

const sum = <T>(rows: T[], value: (row: T) => number) => rows.reduce((total, row) => total + value(row), 0);

/** Null when there was nothing before to compare with. */
const changePercent = (current: number, previous: number) => (previous > 0 ? round2(((current - previous) / previous) * 100) : null);

/** The hours the heat map shows, 7 AM to 11 PM. */
const FIRST_HOUR = 7;
const LAST_HOUR = 22;

const AGES = [
  ['week', '0-7 days'],
  ['month', '8-30 days'],
  ['older', 'Over 30 days'],
] as const;

export type AnalyticsService = ReturnType<typeof createAnalyticsService>;

/** The dashboard's report. Revenue is the value of the games played in a period (not cancelled), whether or not they are paid yet. */
export function createAnalyticsService({ db }: { db: Database }) {
  return {
    /**
     * Compared with `compare`, or by default with the period of the same length
     * just before. With `aheadUntil`, also what is already booked for the days
     * after the period, kept apart from every total.
     */
    async report(owner: Owner, period: Period, { aheadUntil, compare }: { aheadUntil?: string; compare?: Period }) {
      const { startDate, endDate } = period;
      const span = daysBetween(startDate, endDate) + 1;
      const before = compare ?? { startDate: addDays(startDate, -span), endDate: addDays(startDate, -1) };
      const ahead = aheadUntil ? { startDate: addDays(endDate, 1), endDate: aheadUntil } : null;

      const [rows, beforeRows, aheadRows, times, reasons, players, owed, courts, hours] = await Promise.all([
        repository.sumByDayAndCourt(db, owner, period),
        repository.sumByDayAndCourt(db, owner, before),
        ahead ? repository.sumByDayAndCourt(db, owner, ahead) : [],
        repository.countByTimeOfWeek(db, owner, period),
        repository.countCancelReasons(db, owner, period),
        repository.topCustomers(db, owner, period, 5),
        repository.sumOwedByAge(db, owner),
        repository.findCourts(db, owner),
        findHours(db, owner.facilityId),
      ]);

      const days = daysOf(startDate, endDate);
      const revenue = sum(rows, (r) => r.revenue);
      const played = sum(rows, (r) => r.count);
      const cancelled = sum(rows, (r) => r.cancelled);
      const byDay = (source: typeof rows, dates: string[]) => dates.map((date) => ({ date, amount: round2(sum(source.filter((r) => r.day === date), (r) => r.revenue)) }));

      // Inactive courts count only if they were played on in this period.
      const shown = courts.filter((c) => c.status !== 'INACTIVE' || rows.some((r) => r.courtId === c.id && r.count > 0));
      const openMinutes = sum(days, (d) => {
        const day = hours[weekdayOf(d)]!;
        return day.closed ? 0 : minutesOf(day.close) - minutesOf(day.open);
      });
      const share = (minutes: number, of: number) => (of > 0 ? round2((minutes / of) * 100) : 0);
      const perCourt = shown.map((c) => {
        const own = rows.filter((r) => r.courtId === c.id);
        return { courtId: c.id, courtName: c.name, minutes: sum(own, (r) => r.minutes), revenue: round2(sum(own, (r) => r.revenue)) };
      });

      const openCourts = courts.filter((c) => c.status === 'ACTIVE').length || 1;
      const peakHours = Array.from({ length: 7 }, (_, weekday) => {
        const capacity = days.filter((d) => weekdayOf(d) === weekday).length * openCourts * 60;
        const games = times.filter((t) => t.weekday === weekday);
        return Array.from({ length: LAST_HOUR - FIRST_HOUR + 1 }, (_, i) => {
          const hour = FIRST_HOUR + i;
          const booked = sum(games, (g) => Math.max(0, Math.min(g.end, (hour + 1) * 60) - Math.max(g.start, hour * 60)) * g.count);
          return { weekday, hour, utilization: Math.min(100, share(booked, capacity)) };
        });
      }).flat();

      const owedIn = (bucket: string) => owed.find((o) => o.bucket === bucket)?.amount ?? 0;

      return {
        period,
        currency: owner.currency,
        comparison: before,
        revenue: {
          total: round2(revenue),
          changePercent: changePercent(
            revenue,
            sum(beforeRows, (r) => r.revenue),
          ),
          byDay: byDay(rows, days),
          ...(ahead && { bookedAhead: byDay(aheadRows, daysOf(ahead.startDate, ahead.endDate)) }),
        },
        bookings: {
          total: played,
          changePercent: changePercent(
            played,
            sum(beforeRows, (r) => r.count),
          ),
          averagePerDay: round2(played / span),
          averageValue: played > 0 ? Math.round(revenue / played) : 0,
        },
        utilization: {
          overall: share(
            sum(perCourt, (c) => c.minutes),
            openMinutes * shown.length,
          ),
          byCourt: perCourt.map(({ courtId, courtName, minutes }) => ({ courtId, courtName, utilization: share(minutes, openMinutes) })),
        },
        revenueByCourt: perCourt.map(({ courtId, courtName, revenue: amount }) => ({ courtId, courtName, amount })).sort((a, b) => b.amount - a.amount),
        customers: { active: players.active, new: players.joined, returning: players.active - players.joined, top: players.top.map((c) => ({ ...c, spent: round2(c.spent) })) },
        outstanding: { total: round2(sum(owed, (o) => o.amount)), bookingCount: sum(owed, (o) => o.count), aging: AGES.map(([bucket, label]) => ({ label, amount: round2(owedIn(bucket)) })) },
        cancellations: { count: cancelled, rate: share(cancelled, played + cancelled), noShows: sum(rows, (r) => r.noShows), reasons },
        peakHours,
      };
    },
  };
}
