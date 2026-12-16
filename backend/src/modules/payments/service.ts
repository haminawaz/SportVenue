import type { z } from 'zod';

import { inTransaction, type Database } from '../../db/client.ts';
import { conflict, invalid, notFound } from '../../http/errors.ts';
import type { Owner } from '../../http/owner.ts';
import { toPage, type PageRequest } from '../../http/paging.ts';
import { formatMoney, round2 } from '../../lib/money.ts';
import { addEvent, addPaid, lockBooking, owedOn } from '../bookings/repository.ts';
import { findSources } from '../credits/repository.ts';
import { addNotification } from '../notifications/repository.ts';
import type { NotificationService } from '../notifications/service.ts';
import { closeForBooking } from '../opportunities/repository.ts';
import * as repository from './repository.ts';
import type { paymentInput } from './schemas.ts';

export type PaymentService = ReturnType<typeof createPaymentService>;

/** Payments the owner received and records here. SportVenue does not charge anybody. */
export function createPaymentService({ db, notifications }: { db: Database; notifications: NotificationService }) {
  return {
    /** With a date filter, also the sum of every payment that matches, not only of this page. */
    async list(owner: Owner, filters: repository.PaymentFilters, page: PageRequest) {
      const [items, { total, amount }] = await Promise.all([repository.findPayments(db, owner, filters, page), repository.totalPayments(db, owner, filters)]);
      return { ...toPage(items, total, page), ...((filters.from || filters.to) && { totalAmount: amount }) };
    },

    async outstanding(owner: Owner, query: { sort: 'amount' | 'oldest'; customerId?: string }, page: PageRequest) {
      const { items, total, totalAmount } = await repository.findOutstanding(db, owner, query, page);
      return { ...toPage(items, total, page), totalAmount };
    },

    async get(owner: Owner, id: string) {
      const payment = await repository.findPayment(db, owner, id);
      if (!payment) throw notFound('Payment');
      return payment.method === 'CREDIT' ? { ...payment, creditFrom: await findSources(db, owner, id) } : payment;
    },

    async record(owner: Owner, { bookingId, amount, method, note }: z.output<typeof paymentInput>) {
      const money = (value: number) => formatMoney(value, owner.currency);
      const { payment, news } = await inTransaction(db, async (tx) => {
        // Locked, so two payments at once cannot both be checked against the same balance.
        const booking = await lockBooking(tx, owner, bookingId);
        if (!booking) throw notFound('Booking');
        if (booking.status === 'CANCELLED') throw conflict('Payments cannot be recorded on a cancelled booking.');
        const owed = owedOn(booking);
        if (amount > owed) throw invalid({ amount: `The balance is ${money(owed)}. Enter that amount or less.` });

        const id = await repository.insertPayment(tx, owner, { bookingId, customerId: booking.customerId, amount, method, note });
        await addPaid(tx, owner, bookingId, amount);
        const remaining = round2(owed - amount);
        await addEvent(tx, owner, bookingId, 'PAYMENT', `${money(amount)} received${remaining > 0 ? `, ${money(remaining)} still due` : ', paid in full'}`);
        if (remaining <= 0) await closeForBooking(tx, owner, bookingId, 'Balance paid in full.', ['OUTSTANDING_PAYMENT']);

        const saved = (await repository.findPayment(tx, owner, id))!;
        const text = { title: 'Payment received', body: `${saved.customerName} paid ${money(amount)} for booking ${saved.bookingReference}.` };
        await addNotification(tx, owner.facilityId, { type: 'PAYMENT_RECEIVED', ...text, link: { kind: 'payment', id } });
        return { payment: saved, news: text };
      });
      notifications.emailLater(owner.facilityId, 'paymentsReceived', { ...news, path: `/payments/${payment.id}` });
      return payment;
    },
  };
}
