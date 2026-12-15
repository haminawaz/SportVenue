import type { z } from 'zod';

import { inTransaction, type Database, type Transaction } from '../../db/client.ts';
import { isUniqueViolation } from '../../db/errors.ts';
import { conflict, invalid, notFound } from '../../http/errors.ts';
import type { Owner } from '../../http/owner.ts';
import { toPage, type PageRequest } from '../../http/paging.ts';
import { findCourt } from '../courts/repository.ts';
import * as repository from './repository.ts';
import type { CustomerInput, newCustomerInput } from './schemas.ts';

export type CustomerService = ReturnType<typeof createCustomerService>;

export function createCustomerService({ db }: { db: Database }) {
  async function detail(source: Database | Transaction, owner: Owner, id: string) {
    const customer = await repository.findCustomerDetail(source, owner, id);
    if (!customer) throw notFound('Customer');
    return customer;
  }

  /** The columns behind the form. A usual slot only counts for a regular, on a court of this facility. */
  async function toValues(tx: Transaction, owner: Owner, { regularSlot, ...input }: CustomerInput) {
    const slot = input.isRegular ? regularSlot : null;
    if (slot && !(await findCourt(tx, owner, slot.courtId))) throw invalid({ regularCourt: 'Choose a court.' });
    return {
      name: input.name,
      phone: input.phone,
      email: input.email,
      isRegular: input.isRegular,
      regularCourtId: slot?.courtId ?? null,
      regularWeekday: slot?.weekday ?? null,
      regularStartTime: slot?.startTime ?? null,
      regularDurationMinutes: slot?.durationMinutes ?? null,
    };
  }

  const phoneTaken = (error: unknown) => (isUniqueViolation(error, 'customers_phone_key') ? invalid({ phone: 'Another customer already uses this phone number.' }) : error);

  return {
    async list(owner: Owner, query: { q: string; filter: repository.CustomerFilter; sort: repository.CustomerSort }, page: PageRequest) {
      const { items, total } = await repository.findCustomers(db, owner, { ...query, page });
      return toPage(items, total, page);
    },

    get: (owner: Owner, id: string) => detail(db, owner, id),

    create: (owner: Owner, { note, ...input }: z.output<typeof newCustomerInput>) =>
      inTransaction(db, async (tx) => {
        const id = await repository.insertCustomer(tx, owner, await toValues(tx, owner, input));
        if (note) await repository.insertNote(tx, owner, id, note);
        return detail(tx, owner, id);
      }).catch((error: unknown) => {
        throw phoneTaken(error);
      }),

    update: (owner: Owner, id: string, input: CustomerInput) =>
      inTransaction(db, async (tx) => {
        if (!(await repository.updateCustomer(tx, owner, id, await toValues(tx, owner, input)))) throw notFound('Customer');
        return detail(tx, owner, id);
      }).catch((error: unknown) => {
        throw phoneTaken(error);
      }),

    async setStatus(owner: Owner, id: string, status: 'ACTIVE' | 'INACTIVE') {
      if (!(await repository.updateCustomer(db, owner, id, { status }))) throw notFound('Customer');
      return detail(db, owner, id);
    },

    /** Only a customer without bookings. Deactivating keeps the history. */
    remove: (owner: Owner, id: string) =>
      inTransaction(db, async (tx) => {
        const customer = await repository.findCustomer(tx, owner, id);
        if (!customer) throw notFound('Customer');
        const bookings = await repository.countBookings(tx, owner, id);
        if (bookings > 0) throw conflict(`${customer.name} has ${bookings} bookings on record, so they can't be deleted. Deactivate them instead to keep the history.`, 'HAS_BOOKINGS');
        await repository.deleteCustomer(tx, owner, id);
      }),

    async addNote(owner: Owner, id: string, body: string) {
      if (!(await repository.findCustomer(db, owner, id))) throw notFound('Customer');
      await repository.insertNote(db, owner, id, body);
      return detail(db, owner, id);
    },

    async deleteNote(owner: Owner, id: string, noteId: string) {
      if (!(await repository.findCustomer(db, owner, id))) throw notFound('Customer');
      await repository.deleteNote(db, id, noteId);
      return detail(db, owner, id);
    },
  };
}
