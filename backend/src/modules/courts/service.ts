import { inTransaction, type Database, type Transaction } from '../../db/client.ts';
import { isUniqueViolation } from '../../db/errors.ts';
import { omitNulls } from '../../db/sql.ts';
import { conflict, invalid, notFound } from '../../http/errors.ts';
import { changes } from '../../http/fields.ts';
import type { Owner } from '../../http/owner.ts';
import { parse } from '../../http/validation.ts';
import { atMinute, minutesOf, nowIn, overlaps, todayIn, weekdayOf } from '../../lib/localTime.ts';
import { formatMoney, round2 } from '../../lib/money.ts';
import { findTerms } from '../billing/repository.ts';
import { findHours, lockFacility, type Hours } from '../facility/repository.ts';
import { addNotification } from '../notifications/repository.ts';
import { quote, type Rate } from '../pricing/quote.ts';
import { findRules, logChange } from '../pricing/repository.ts';
import * as repository from './repository.ts';
import { courtInput, type CourtInput } from './schemas.ts';

type Slot = { startAt: string; endAt: string; status: 'FREE' | 'BOOKED' | 'CLOSED' | 'PAST'; bookingId?: string; customerName?: string; rate?: number };

const openMinutes = (day: Hours) => (day.closed ? 0 : minutesOf(day.close) - minutesOf(day.open));

/** One court's day in slots of its length; `booked` holds that court's bookings of the day. */
function dayOf(court: repository.Court, hours: Hours[], booked: Awaited<ReturnType<typeof repository.findBooked>>, rates: Rate[], date: string, now: string) {
  const day = hours[weekdayOf(date)]!;
  const step = court.slotMinutes;
  const slots: Slot[] = [];
  for (let m = minutesOf(day.open); !day.closed && m + step <= minutesOf(day.close); m += step) {
    const startAt = atMinute(date, m);
    const endAt = atMinute(date, m + step);
    const booking = booked.find((b) => overlaps(b.startAt, b.endAt, startAt, endAt));
    if (booking) slots.push({ startAt, endAt, status: 'BOOKED', bookingId: booking.id, customerName: booking.customerName });
    else if (court.status !== 'ACTIVE') slots.push({ startAt, endAt, status: 'CLOSED' });
    else if (startAt < now) slots.push({ startAt, endAt, status: 'PAST' });
    else slots.push({ startAt, endAt, status: 'FREE', rate: quote(court, rates, startAt, atMinute(date, m + 60)).price });
  }
  return { courtId: court.id, date, slotMinutes: step, slots };
}

export type CourtService = ReturnType<typeof createCourtService>;

export function createCourtService({ db }: { db: Database }) {
  async function summaries(source: Database | Transaction, owner: Owner, filter: { id?: string; statuses?: repository.CourtStatus[] }) {
    const now = nowIn(owner.timezone);
    // One after the other: inside a transaction both use the same connection.
    const courts = await repository.findCourtsWithStats(source, owner, now, filter);
    const hours = await findHours(source, owner.facilityId);
    const open = openMinutes(hours[weekdayOf(todayIn(owner.timezone))]!);
    return courts.map(({ minutesToday, upcoming, revenue30d, ...court }) => ({
      ...omitNulls(court),
      // A court that takes no bookings has no share of the day to fill.
      todayUtilization: court.status === 'ACTIVE' && open > 0 ? round2((minutesToday / open) * 100) : 0,
      todayBookedSlots: Math.round(minutesToday / court.slotMinutes),
      todayTotalSlots: court.status === 'ACTIVE' ? Math.round(open / court.slotMinutes) : 0,
      upcomingBookings: upcoming,
      revenue30d: round2(revenue30d),
    }));
  }

  async function summary(source: Database | Transaction, owner: Owner, id: string) {
    const [court] = await summaries(source, owner, { id });
    if (!court) throw notFound('Court');
    return court;
  }

  const nameTaken = (error: unknown) => (isUniqueViolation(error, 'courts_name_key') ? invalid({ name: 'Another court already uses this name.' }) : error);

  return {
    list: (owner: Owner, statuses?: repository.CourtStatus[]) => summaries(db, owner, { statuses }),
    get: (owner: Owner, id: string) => summary(db, owner, id),

    create: (owner: Owner, input: CourtInput) =>
      inTransaction(db, async (tx) => {
        // Locked, so two courts added at once cannot both take the last place in the plan.
        await lockFacility(tx, owner.facilityId);
        // Without a plan there is no limit: nobody has decided on one.
        const limit = (await findTerms(tx, owner.facilityId))?.courtsLimit ?? Infinity;
        if ((await repository.countCourts(tx, owner)) >= limit) throw conflict(`Your plan includes ${limit} ${limit === 1 ? 'court' : 'courts'}. Upgrade to add more.`, 'PLAN_LIMIT');
        const id = await repository.insertCourt(tx, owner, input);
        await logChange(tx, owner, { subject: 'COURT_RATE', subjectName: input.name, change: `Created with a base rate of ${formatMoney(input.hourlyRate, owner.currency)} per hour` });
        return summary(tx, owner, id);
      }).catch((error: unknown) => {
        throw nameTaken(error);
      }),

    update: (owner: Owner, id: string, body: unknown) =>
      inTransaction(db, async (tx) => {
        const before = await repository.findCourt(tx, owner, id);
        if (!before) throw notFound('Court');
        const after = parse(courtInput, { ...before, ...parse(changes, body) });
        await repository.updateCourt(tx, owner, id, after);
        if (after.hourlyRate !== before.hourlyRate) {
          const money = (amount: number) => formatMoney(amount, owner.currency);
          await logChange(tx, owner, { subject: 'COURT_RATE', subjectName: after.name, change: `Base rate changed from ${money(before.hourlyRate)} to ${money(after.hourlyRate)} per hour` });
        }
        if (after.status !== before.status && after.status !== 'ACTIVE') {
          await addNotification(tx, owner.facilityId, {
            type: 'SYSTEM',
            title: `${after.name} is ${after.status === 'MAINTENANCE' ? 'in maintenance' : 'inactive'}`,
            body: 'New bookings are paused until you set it back to active.',
            link: { kind: 'court', id },
          });
        }
        return summary(tx, owner, id);
      }).catch((error: unknown) => {
        throw nameTaken(error);
      }),

    /** Only a court without bookings. Deactivating keeps the history. */
    remove: (owner: Owner, id: string) =>
      inTransaction(db, async (tx) => {
        const court = await repository.findCourt(tx, owner, id);
        if (!court) throw notFound('Court');
        const bookings = await repository.countBookings(tx, owner, id);
        if (bookings > 0) throw conflict(`${court.name} has ${bookings} bookings on record, so it can't be deleted. Deactivate it instead to keep its history.`, 'HAS_BOOKINGS');
        await repository.deleteCourt(tx, owner, id);
      }),

    /** The day in slots of the court's length: free, booked, past, or closed. */
    async availability(owner: Owner, id: string, date: string) {
      const court = await repository.findCourt(db, owner, id);
      if (!court) throw notFound('Court');
      const [hours, booked, rates] = await Promise.all([findHours(db, owner.facilityId), repository.findBooked(db, owner, date, id), findRules(db, owner, id)]);
      return dayOf(court, hours, booked, rates, date, nowIn(owner.timezone));
    },

    /** The same for every court, in one answer, for the day schedule. */
    async availabilityOfAll(owner: Owner, date: string) {
      const [all, hours, booked, rates] = await Promise.all([repository.findCourts(db, owner), findHours(db, owner.facilityId), repository.findBooked(db, owner, date), findRules(db, owner)]);
      const now = nowIn(owner.timezone);
      return all.map((court) => dayOf(court, hours, booked.filter((b) => b.courtId === court.id), rates, date, now));
    },
  };
}
