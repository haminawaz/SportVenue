import type { z } from 'zod';

import { inTransaction, type Database, type Transaction } from '../../db/client.ts';
import { isExclusionViolation } from '../../db/errors.ts';
import { AppError, conflict, invalid, notFound } from '../../http/errors.ts';
import type { Owner } from '../../http/owner.ts';
import { toPage, type PageRequest } from '../../http/paging.ts';
import { clockOf, dateOf, daysBetween, formatClock, minutesOf, nowIn, toMs, weekdayOf } from '../../lib/localTime.ts';
import { formatMoney, round2 } from '../../lib/money.ts';
import type { Limit, RateLimits } from '../../lib/rateLimits.ts';
import type { Mailer } from '../../mail/mailer.ts';
import { paymentReminder } from '../../mail/messages.ts';
import { findCourt } from '../courts/repository.ts';
import { findBalance } from '../credits/repository.ts';
import { findCustomer } from '../customers/repository.ts';
import { findFacility, findHours } from '../facility/repository.ts';
import { addNotification } from '../notifications/repository.ts';
import type { NotificationService } from '../notifications/service.ts';
import { closeForBooking } from '../opportunities/repository.ts';
import { findPayments } from '../payments/repository.ts';
import { quote } from '../pricing/quote.ts';
import { countUse, findDiscount, findRules, lockDiscount } from '../pricing/repository.ts';
import * as repository from './repository.ts';
import type { BookingInput, bookingPatch, cancelInput, quoteInput, refundInput, SlotInput } from './schemas.ts';

/** A booking made at the counter may start a moment before it is typed in. */
const LATE_START_MS = 5 * 60_000;

const DAY = 24 * 60 * 60;
/** Reminders go to people who did not sign up here, so how many one facility can send is limited. */
const REMINDERS_PER_BOOKING: Limit = { name: 'remind-booking', points: 3, windowSeconds: DAY };
const REMINDERS_PER_FACILITY: Limit = { name: 'remind-facility', points: 200, windowSeconds: DAY };

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "2026-09-29 8:00 PM" */
const dayAndClock = (local: string) => `${dateOf(local)} ${formatClock(clockOf(local))}`;

type Dependencies = { db: Database; mailer: Mailer; limits: RateLimits; notifications: NotificationService };

export type BookingService = ReturnType<typeof createBookingService>;

export function createBookingService({ db, mailer, limits, notifications }: Dependencies) {
  async function detail(source: Database | Transaction, owner: Owner, id: string) {
    const booking = await repository.findBooking(source, owner, id);
    if (!booking) throw notFound('Booking');
    const history = await repository.findEvents(source, owner, id);
    const payments = await findPayments(source, owner, { bookingId: id });
    const adjustments = await repository.findAdjustments(source, owner, id);
    const customerCredit = await findBalance(source, owner, booking.customerId);
    return { ...booking, history, payments, adjustments, customerCredit };
  }

  /** The court, if this slot can be booked on it. Otherwise an error that says why not. */
  async function checkSlot(tx: Transaction, owner: Owner, slot: SlotInput, ignoreId?: string) {
    const { courtId, startAt, endAt } = slot;
    const court = await findCourt(tx, owner, courtId);
    if (!court) throw notFound('Court');
    if (court.status !== 'ACTIVE') throw conflict(`${court.name} is not accepting bookings right now.`, 'COURT_UNAVAILABLE');
    if (endAt <= startAt) throw invalid({ startAt: 'The end time must be after the start time.' });

    const now = nowIn(owner.timezone);
    if (toMs(startAt) < toMs(now) - LATE_START_MS) throw invalid({ startAt: 'Choose a time that has not passed.' });
    const { bookingLeadDays } = await findFacility(tx, owner.facilityId);
    if (daysBetween(dateOf(now), dateOf(startAt)) > bookingLeadDays) throw invalid({ startAt: `Bookings open ${bookingLeadDays} days ahead.` });

    const day = (await findHours(tx, owner.facilityId))[weekdayOf(dateOf(startAt))]!;
    const inHours = !day.closed && dateOf(endAt) === dateOf(startAt) && minutesOf(clockOf(startAt)) >= minutesOf(day.open) && minutesOf(clockOf(endAt)) <= minutesOf(day.close);
    if (!inHours) throw invalid({ startAt: 'That time is outside business hours.' });

    const clash = await repository.findClash(tx, owner, slot, ignoreId);
    if (clash) throw conflict(`${court.name} is already booked ${formatClock(clockOf(clash.startAt))} - ${formatClock(clockOf(clash.endAt))}. Pick another slot.`, 'SLOT_TAKEN');
    return court;
  }

  /** What a booking costs at another time or court, with its own discount if that still applies. */
  async function priceMove(source: Database | Transaction, owner: Owner, { discountId }: { discountId: string | null }, court: { id: string; hourlyRate: number }, { startAt, endAt }: SlotInput) {
    const discount = discountId ? await findDiscount(source, owner, discountId) : null;
    // This booking is one of the discount's uses, so it must not count against itself.
    const own = discount && { ...discount, usageCount: discount.usageCount - 1 };
    return quote(court, await findRules(source, owner, court.id), startAt, endAt, own);
  }

  /** The database has the last word: of two requests for one slot at the same moment, one ends here. */
  const slotTaken = (error: unknown) => (isExclusionViolation(error, 'bookings_no_overlap') ? conflict('Someone just booked that time. Pick another slot.', 'SLOT_TAKEN') : error);

  async function lockOr404(tx: Transaction, owner: Owner, id: string) {
    const booking = await repository.lockBooking(tx, owner, id);
    if (!booking) throw notFound('Booking');
    return booking;
  }

  return {
    async list(owner: Owner, filters: repository.BookingFilters, page: PageRequest) {
      const { items, total } = await repository.findBookings(db, owner, filters, page);
      return toPage(items, total, page);
    },

    get: (owner: Owner, id: string) => detail(db, owner, id),

    /**
     * The price of a slot, without checking that it is free. For a booking that
     * would move there, also what the customer would then owe or be owed.
     */
    async quote(owner: Owner, { courtId, startAt, endAt, discountId, bookingId }: z.output<typeof quoteInput>) {
      const court = await findCourt(db, owner, courtId);
      if (!court) throw notFound('Court');
      if (endAt <= startAt || dateOf(endAt) !== dateOf(startAt)) throw invalid({ startAt: 'Choose a time slot.' });
      if (bookingId) {
        const booking = await repository.findMoney(db, owner, bookingId);
        if (!booking) throw notFound('Booking');
        const price = await priceMove(db, owner, booking, court, { courtId, startAt, endAt });
        const { held } = booking;
        return { ...price, refundDue: round2(Math.max(0, held - price.total)), outstanding: round2(Math.max(0, price.total - held)) };
      }
      const [rates, discount] = await Promise.all([findRules(db, owner, courtId), discountId ? findDiscount(db, owner, discountId) : null]);
      if (discountId && !discount) throw invalid({ discountId: 'That discount no longer exists.' });
      return quote(court, rates, startAt, endAt, discount);
    },

    async create(owner: Owner, { customerId, discountId, notes, ...slot }: BookingInput) {
      const created = await inTransaction(db, async (tx) => {
        const customer = await findCustomer(tx, owner, customerId);
        if (!customer) throw notFound('Customer');
        if (customer.status !== 'ACTIVE') throw invalid({ customerId: `${customer.name} is inactive. Reactivate them first.` });
        const court = await checkSlot(tx, owner, slot);

        const discount = discountId ? await lockDiscount(tx, owner, discountId) : null;
        if (discountId && !discount) throw invalid({ discountId: 'That discount no longer exists.' });
        const price = quote(court, await findRules(tx, owner, court.id), slot.startAt, slot.endAt, discount);
        const applied = price.discountAmount > 0 ? discount : null;
        if (applied) await countUse(tx, owner, applied.id);

        const id = await repository.insertBooking(tx, owner, {
          ...slot,
          reference: await repository.takeReference(tx, owner),
          customerId,
          status: 'CONFIRMED',
          price: price.price,
          discountAmount: price.discountAmount,
          discountId: applied?.id,
          discountName: applied?.name,
          notes,
        });
        await repository.addEvent(tx, owner, id, 'CREATED', `Booked ${court.name}${applied ? ` with ${applied.name}` : ''}`);
        const news = { title: 'New booking', body: `${customer.name} booked ${court.name} at ${formatClock(clockOf(slot.startAt))}.` };
        await addNotification(tx, owner.facilityId, { type: 'BOOKING_CREATED', ...news, link: { kind: 'booking', id } });
        return { booking: await detail(tx, owner, id), news };
      }).catch((error: unknown) => {
        throw slotTaken(error);
      });
      notifications.emailLater(owner.facilityId, 'newBookings', { ...created.news, path: `/booking/${created.booking.id}` });
      return created.booking;
    },

    update: (owner: Owner, id: string, { customerId, notes }: z.output<typeof bookingPatch>) =>
      inTransaction(db, async (tx) => {
        const before = await lockOr404(tx, owner, id);
        if (before.status === 'CANCELLED') throw conflict('Cancelled bookings cannot be edited.');
        const changed: string[] = [];
        const values: { customerId?: string; notes?: string | null } = {};
        if (customerId && customerId !== before.customerId) {
          const customer = await findCustomer(tx, owner, customerId);
          if (!customer) throw notFound('Customer');
          if (customer.status !== 'ACTIVE') throw invalid({ customerId: `${customer.name} is inactive.` });
          if (before.paid > 0) throw conflict('This booking has payments recorded against the current customer, so the customer cannot be changed.');
          values.customerId = customerId;
          changed.push(`customer changed to ${customer.name}`);
        }
        if (notes !== undefined && notes !== before.notes) {
          values.notes = notes;
          changed.push('notes updated');
        }
        if (changed.length > 0) {
          await repository.updateBooking(tx, owner, id, values);
          await repository.addEvent(tx, owner, id, 'UPDATED', capitalized(changed.join(', ')));
        }
        return detail(tx, owner, id);
      }),

    /**
     * Moves it and prices it again, with its own discount if that still applies.
     * Payments stay as they are. If they are now more than the price, the rest
     * is written down as due to the customer.
     */
    reschedule: (owner: Owner, id: string, slot: SlotInput) =>
      inTransaction(db, async (tx) => {
        const before = await lockOr404(tx, owner, id);
        if (before.status !== 'CONFIRMED' && before.status !== 'PENDING') throw conflict('Only upcoming bookings can be rescheduled.');
        const court = await checkSlot(tx, owner, slot, id);
        const from = await findCourt(tx, owner, before.courtId);
        const price = await priceMove(tx, owner, before, court, slot);
        await repository.updateBooking(tx, owner, id, { ...slot, price: price.price, discountAmount: price.discountAmount, discountName: price.discountName ?? null });
        const after = await lockOr404(tx, owner, id);
        const money = (amount: number) => formatMoney(amount, owner.currency);
        const prices = `${money(before.total)} to ${money(after.total)}`;
        const change = round2(after.refundDue - before.refundDue);
        if (change > 0) await repository.addAdjustment(tx, owner, id, { kind: 'REFUND_DUE', amount: change, description: `Moved to a cheaper slot, from ${prices}` });
        if (change < 0) await repository.addAdjustment(tx, owner, id, { kind: 'USED', amount: -change, description: `Used for a dearer slot, from ${prices}` });
        const moved = `Moved from ${from!.name}, ${dayAndClock(before.startAt)} to ${court.name}, ${dayAndClock(slot.startAt)}`;
        const priceChange = after.total === before.total ? '' : `. Price changed from ${prices}`;
        const due = change > 0 ? `. ${money(after.refundDue)} is due back to the customer` : '';
        await repository.addEvent(tx, owner, id, 'RESCHEDULED', moved + priceChange + due);
        return detail(tx, owner, id);
      }).catch((error: unknown) => {
        throw slotTaken(error);
      }),

    /**
     * Frees the slot. What happens to the money: KEEP it (what was already due
     * back stays due), it was all REFUNDED, or all of it is DUE, to be given
     * back or turned into credit later.
     */
    async cancel(owner: Owner, id: string, { reason, payment }: z.output<typeof cancelInput>) {
      const { booking, news } = await inTransaction(db, async (tx) => {
        const before = await lockOr404(tx, owner, id);
        if (before.status !== 'CONFIRMED' && before.status !== 'PENDING') throw conflict('This booking can no longer be cancelled.');
        const held = round2(before.paid - before.refunded - before.credited);
        const returned = payment !== 'KEEP' && held > 0;
        const refunded = returned && payment === 'REFUNDED';
        await repository.updateBooking(tx, owner, id, {
          ...{ status: 'CANCELLED' as const, cancelReason: reason, cancelledAt: new Date(), refunded },
          ...(returned && { cancelCharge: 0 }),
          ...(refunded && { amountRefunded: round2(before.refunded + held) }),
        });
        const extra = round2(held - before.refundDue);
        if (returned && extra > 0) await repository.addAdjustment(tx, owner, id, { kind: 'REFUND_DUE', amount: extra, description: 'Booking cancelled' });
        if (refunded) await repository.addAdjustment(tx, owner, id, { kind: 'REFUNDED', amount: held, description: 'Booking cancelled' });
        const due = returned ? held : before.refundDue;
        const stillDue = !refunded && due > 0 ? `. ${formatMoney(due, owner.currency)} is due back to the customer` : '';
        await repository.addEvent(tx, owner, id, 'CANCELLED', `Cancelled: ${reason}${refunded ? '. Payment marked as refunded.' : stillDue}`);
        await closeForBooking(tx, owner, id, 'The booking was cancelled.');
        const after = await detail(tx, owner, id);
        const text = { title: 'Booking cancelled', body: `${after.customerName} ${after.reference} was cancelled (${reason}).` };
        await addNotification(tx, owner.facilityId, { type: 'BOOKING_CANCELLED', ...text, link: { kind: 'booking', id } });
        return { booking: after, news: text };
      });
      notifications.emailLater(owner.facilityId, 'cancellations', { ...news, path: `/booking/${id}` });
      return booking;
    },

    /** Records that the owner gave money back, outside SportVenue. It cannot be more than what is due. */
    refund: (owner: Owner, id: string, { amount, method, note }: z.output<typeof refundInput>) =>
      inTransaction(db, async (tx) => {
        // Locked, so two refunds at once cannot both be checked against the same amount.
        const before = await lockOr404(tx, owner, id);
        const money = (value: number) => formatMoney(value, owner.currency);
        if (before.refundDue <= 0) throw conflict('Nothing is due back to the customer on this booking.', 'NOTHING_DUE');
        if (amount > before.refundDue) throw invalid({ amount: `${money(before.refundDue)} is due back. Enter that amount or less.` });
        await repository.updateBooking(tx, owner, id, { amountRefunded: round2(before.refunded + amount) });
        await repository.addAdjustment(tx, owner, id, { kind: 'REFUNDED', amount, method, note, description: 'Given back to the customer' });
        const left = round2(before.refundDue - amount);
        await repository.addEvent(tx, owner, id, 'REFUND', `${money(amount)} given back${left > 0 ? `, ${money(left)} still due` : ''}`);
        return detail(tx, owner, id);
      }),

    setStatus: (owner: Owner, id: string, status: 'COMPLETED' | 'NO_SHOW' | 'CONFIRMED') =>
      inTransaction(db, async (tx) => {
        const before = await lockOr404(tx, owner, id);
        if (before.status === 'CANCELLED') throw conflict('Cancelled bookings cannot change status.');
        if (status !== 'CONFIRMED' && before.startAt > nowIn(owner.timezone)) throw conflict('This booking has not started yet.');
        await repository.updateBooking(tx, owner, id, { status });
        await repository.addEvent(tx, owner, id, 'STATUS', { NO_SHOW: 'Marked as no-show', COMPLETED: 'Marked as completed', CONFIRMED: 'Confirmed' }[status]);
        return detail(tx, owner, id);
      }),

    /** Emails the customer. Answers only once the mail server has taken the message, because the app then says "Reminder sent". */
    async remind(owner: Owner, id: string) {
      const booking = await repository.findBooking(db, owner, id);
      if (!booking) throw notFound('Booking');
      if (booking.outstanding <= 0) throw conflict('This booking is already paid.', 'ALREADY_PAID');
      const customer = await findCustomer(db, owner, booking.customerId);
      if (!customer?.email) throw conflict(`${booking.customerName} has no email address. Add one to their profile, or call them.`, 'NO_EMAIL');
      await limits.consume(REMINDERS_PER_BOOKING, id);
      await limits.consume(REMINDERS_PER_FACILITY, owner.facilityId);

      const facility = await findFacility(db, owner.facilityId);
      const amount = formatMoney(booking.outstanding, owner.currency);
      const when = `${dayAndClock(booking.startAt)} - ${formatClock(clockOf(booking.endAt))}`;
      try {
        await mailer.send(customer.email, paymentReminder({ facility, amount, reference: booking.reference, what: `${booking.courtName}, ${when}` }));
      } catch {
        throw new AppError(503, 'MAIL_UNAVAILABLE', 'The reminder could not be sent. Try again in a moment.');
      }
      await inTransaction(db, (tx) => repository.addEvent(tx, owner, id, 'REMINDER', `Payment reminder sent for ${amount}`));
    },
  };
}
