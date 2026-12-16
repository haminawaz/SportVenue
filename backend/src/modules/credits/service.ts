import { inTransaction, type Database } from '../../db/client.ts';
import { conflict, invalid, notFound } from '../../http/errors.ts';
import type { Owner } from '../../http/owner.ts';
import { formatMoney, round2 } from '../../lib/money.ts';
import { addAdjustment, addEvent, addPaid, lockBooking, owedOn, updateBooking } from '../bookings/repository.ts';
import type { BookingService } from '../bookings/service.ts';
import { findCustomer } from '../customers/repository.ts';
import { closeForBooking } from '../opportunities/repository.ts';
import { insertPayment } from '../payments/repository.ts';
import * as repository from './repository.ts';

export type CreditService = ReturnType<typeof createCreditService>;

/** Refunds that were due and became credit, and bookings paid with it. No money moves in either case. */
export function createCreditService({ db, bookings }: { db: Database; bookings: BookingService }) {
  return {
    async list(owner: Owner, customerId: string) {
      if (!(await findCustomer(db, owner, customerId))) throw notFound('Customer');
      const [balance, credits] = await Promise.all([repository.findBalance(db, owner, customerId), repository.findCredits(db, owner, customerId)]);
      return { balance, credits };
    },

    /**
     * Turns what is due back on a booking into credit. What becomes credit is
     * no longer due, so it cannot be given back as well.
     */
    async convert(owner: Owner, bookingId: string, { amount, note }: { amount: number; note?: string | null }) {
      const money = (value: number) => formatMoney(value, owner.currency);
      await inTransaction(db, async (tx) => {
        // Holding the booking makes this take turns with refunds, moves and other conversions.
        const booking = await lockBooking(tx, owner, bookingId);
        if (!booking) throw notFound('Booking');
        if (booking.refundDue <= 0) throw conflict('Nothing is due back to the customer on this booking.', 'NOTHING_DUE');
        if (amount > booking.refundDue) throw invalid({ amount: `${money(booking.refundDue)} is due back. Enter that amount or less.` });
        await updateBooking(tx, owner, bookingId, { amountCredited: round2(booking.credited + amount) });
        const adjustmentId = await addAdjustment(tx, owner, bookingId, { kind: 'CREDITED', amount, note, description: 'Kept as credit, as the customer agreed' });
        await repository.insertCredit(tx, owner, { customerId: booking.customerId, bookingId, adjustmentId, amount });
        const left = round2(booking.refundDue - amount);
        await addEvent(tx, owner, bookingId, 'REFUND', `${money(amount)} kept as customer credit${left > 0 ? `, ${money(left)} still due back` : ''}`);
      });
      return bookings.get(owner, bookingId);
    },

    /** Pays for a booking with its customer's credit, the oldest first. */
    async pay(owner: Owner, bookingId: string, amount: number) {
      const money = (value: number) => formatMoney(value, owner.currency);
      await inTransaction(db, async (tx) => {
        const booking = await lockBooking(tx, owner, bookingId);
        if (!booking) throw notFound('Booking');
        if (booking.status === 'CANCELLED') throw conflict('Payments cannot be recorded on a cancelled booking.');
        const owed = owedOn(booking);
        if (amount > owed) throw invalid({ amount: `The balance is ${money(owed)}. Enter that amount or less.` });
        const credits = await repository.lockOpenCredits(tx, owner, booking.customerId);
        const balance = round2(credits.reduce((sum, credit) => sum + credit.remaining, 0));
        if (balance <= 0) throw conflict('This customer has no credit left.', 'NO_CREDIT');
        if (amount > balance) throw invalid({ amount: `The customer has ${money(balance)} of credit. Enter that amount or less.` });

        const uses: { creditId: string; amount: number }[] = [];
        for (let left = amount, i = 0; left > 0; i++) {
          const take = Math.min(left, credits[i]!.remaining);
          uses.push({ creditId: credits[i]!.id, amount: take });
          left = round2(left - take);
        }
        const paymentId = await insertPayment(tx, owner, { bookingId, customerId: booking.customerId, amount, method: 'CREDIT' });
        await repository.insertUses(tx, owner, booking.customerId, paymentId, uses);
        await addPaid(tx, owner, bookingId, amount);
        const remaining = round2(owed - amount);
        await addEvent(tx, owner, bookingId, 'PAYMENT', `${money(amount)} paid with customer credit${remaining > 0 ? `, ${money(remaining)} still due` : ', paid in full'}`);
        if (remaining <= 0) await closeForBooking(tx, owner, bookingId, 'Balance paid in full.', ['OUTSTANDING_PAYMENT']);
      });
      return bookings.get(owner, bookingId);
    },
  };
}
