import { and, asc, eq, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';

import type { Database } from '../../db/client.ts';
import { bookingAdjustments, bookingEvents, bookings, courts, creditUses, customerCredits, customerNotes, customers, discounts, facilityHours, payments, pricingHistory, pricingRules } from '../../db/schema/index.ts';
import { hhmm, localText, momentText } from '../../db/sql.ts';
import type { Owner } from '../../http/owner.ts';
import { BOM, csvLine } from '../../lib/csv.ts';
import { WEEKDAYS } from '../../lib/localTime.ts';
import { owedOn } from '../bookings/repository.ts';
import { findFacility } from '../facility/repository.ts';

/**
 * What an owner can take with them: one table for each kind of record. Every
 * query here starts from the facility of the session, like everywhere else.
 * Long tables are read in pieces, so a big facility needs no more memory.
 */

const PIECE = 2_000;

type Cells = Parameters<typeof csvLine>[0];
type Row = { id: string; sortedBy: string };

/** Reads a table from start to end in the order of `by`. A row that is added meanwhile is never read twice. */
async function* pieces<R extends Row>(by: PgColumn, id: PgColumn, load: (after: SQL | undefined) => Promise<R[]>) {
  let after: SQL | undefined;
  for (;;) {
    const rows = await load(after);
    yield* rows;
    const last = rows.at(-1);
    if (!last || rows.length < PIECE) return;
    after = sql`(${by}, ${id}) > (${last.sortedBy}::${sql.raw(by.getSQLType())}, ${last.id}::uuid)`;
  }
}

const sortedBy = (column: PgColumn) => sql<string>`${column}::text`;
/** "2026-12-17T10:00:00" as a spreadsheet reads it. */
const when = (local: string | null) => local && local.slice(0, 16).replace('T', ' ');
const days = (weekdays: number[]) => (weekdays.length === 0 ? 'Every day' : weekdays.map((day) => WEEKDAYS[day]).join(' '));
const words = (code: string | null) => code && (code.charAt(0) + code.slice(1).toLowerCase()).replaceAll('_', ' ');

async function* csv(header: string[], rows: AsyncIterable<Cells> | Iterable<Cells>) {
  yield BOM + csvLine(header);
  for await (const row of rows) yield csvLine(row);
}

async function* mapped<R>(rows: AsyncIterable<R>, toCells: (row: R) => Cells) {
  for await (const row of rows) yield toCells(row);
}

export function datasets(db: Database, owner: Owner): { name: string; content: AsyncIterable<string> }[] {
  const { facilityId, timezone } = owner;

  async function* facility(): AsyncGenerator<Cells> {
    const f = await findFacility(db, facilityId);
    const hours = await db.select().from(facilityHours).where(eq(facilityHours.facilityId, facilityId)).orderBy(asc(facilityHours.weekday));
    yield* [
      ...(
        [
          ['Name', f.name],
          ['Description', f.description],
          ['Sports', f.sports.join(', ')],
          ['Address', f.address],
          ['City', f.city],
          ['State', f.state],
          ['Postal code', f.postalCode],
          ['Country', f.country],
          ['Phone', f.phone],
          ['Email', f.email],
          ['Website', f.website],
          ['Time zone', f.timezone],
          ['Currency', f.currency],
          ['Slot length in minutes', f.defaultSlotMinutes],
          ['Cancellation window in hours', f.cancellationWindowHours],
          ['Bookings open this many days ahead', f.bookingLeadDays],
        ] as Cells[]
      ),
      ...hours.map((h): Cells => [`Open on ${WEEKDAYS[h.weekday]}`, h.closed ? 'Closed' : `${hhmm(h.opens)} - ${hhmm(h.closes)}`]),
    ];
  }

  const courtRows = async function* (): AsyncGenerator<Cells> {
    for (const c of await db.select().from(courts).where(eq(courts.facilityId, facilityId)).orderBy(asc(courts.createdAt), asc(courts.id))) yield [c.name, c.sport, c.surface, c.indoor, words(c.status), c.hourlyRate, c.slotMinutes, c.notes];
  };

  const rateRows = async function* (): AsyncGenerator<Cells> {
    const rows = await db.select({ rate: pricingRules, court: courts.name }).from(pricingRules).leftJoin(courts, eq(courts.id, pricingRules.courtId)).where(eq(pricingRules.facilityId, facilityId)).orderBy(asc(pricingRules.createdAt), asc(pricingRules.id));
    for (const { rate, court } of rows) yield [rate.name, court ?? 'Every court', days(rate.weekdays), hhmm(rate.startTime), hhmm(rate.endTime), rate.hourlyRate, rate.active];
  };

  const discountRows = async function* (): AsyncGenerator<Cells> {
    const names = new Map((await db.select({ id: courts.id, name: courts.name }).from(courts).where(eq(courts.facilityId, facilityId))).map((c) => [c.id, c.name]));
    for (const d of await db.select().from(discounts).where(eq(discounts.facilityId, facilityId)).orderBy(asc(discounts.createdAt), asc(discounts.id))) {
      const courtList = d.courtIds.length === 0 ? 'Every court' : d.courtIds.map((id) => names.get(id) ?? 'Deleted court').join(', ');
      yield [d.name, d.code, d.kind === 'PERCENT' ? 'Percent' : 'Amount', d.value, courtList, d.validFrom, d.validTo, days(d.weekdays), d.startTime && hhmm(d.startTime), d.endTime && hhmm(d.endTime), d.maxUses, d.usageCount, d.active];
    }
  };

  const priceRows = mapped(
    pieces(pricingHistory.at, pricingHistory.id, (after) =>
      db
        .select({ id: pricingHistory.id, sortedBy: sortedBy(pricingHistory.at), at: momentText(pricingHistory.at, timezone), subject: pricingHistory.subjectName, change: pricingHistory.change, actor: pricingHistory.actor })
        .from(pricingHistory)
        .where(and(eq(pricingHistory.facilityId, facilityId), after))
        .orderBy(asc(pricingHistory.at), asc(pricingHistory.id))
        .limit(PIECE),
    ),
    (p) => [when(p.at), p.subject, p.change, p.actor],
  );

  const customerRows = mapped(
    pieces(customers.createdAt, customers.id, (after) =>
      db
        .select({
          ...{ id: customers.id, sortedBy: sortedBy(customers.createdAt), name: customers.name, phone: customers.phone, email: customers.email, status: customers.status, isRegular: customers.isRegular, court: courts.name },
          ...{ weekday: customers.regularWeekday, start: customers.regularStartTime, minutes: customers.regularDurationMinutes, since: momentText(customers.createdAt, timezone) },
          credit: sql<number>`(select coalesce(sum(${customerCredits.remaining}), 0)::float8 from ${customerCredits} where ${customerCredits.facilityId} = ${customers.facilityId} and ${customerCredits.customerId} = ${customers.id})`,
        })
        .from(customers)
        .leftJoin(courts, eq(courts.id, customers.regularCourtId))
        .where(and(eq(customers.facilityId, facilityId), after))
        .orderBy(asc(customers.createdAt), asc(customers.id))
        .limit(PIECE),
    ),
    (c) => [c.name, c.phone, c.email, words(c.status), c.isRegular, c.court, c.weekday === null ? null : WEEKDAYS[c.weekday], c.start && hhmm(c.start), c.minutes, c.credit, when(c.since)],
  );

  const noteRows = mapped(
    pieces(customerNotes.createdAt, customerNotes.id, (after) =>
      db
        .select({ id: customerNotes.id, sortedBy: sortedBy(customerNotes.createdAt), customer: customers.name, phone: customers.phone, body: customerNotes.body, at: momentText(customerNotes.createdAt, timezone), author: customerNotes.author })
        .from(customerNotes)
        .innerJoin(customers, eq(customers.id, customerNotes.customerId))
        .where(and(eq(customers.facilityId, facilityId), after))
        .orderBy(asc(customerNotes.createdAt), asc(customerNotes.id))
        .limit(PIECE),
    ),
    (n) => [n.customer, n.phone, n.body, when(n.at), n.author],
  );

  const bookingRows = mapped(
    pieces(bookings.startAt, bookings.id, (after) =>
      db
        .select({
          ...{ id: bookings.id, sortedBy: sortedBy(bookings.startAt), reference: bookings.reference, customer: customers.name, phone: customers.phone, court: courts.name, startAt: localText(bookings.startAt), endAt: localText(bookings.endAt), status: bookings.status },
          ...{ price: bookings.price, discount: bookings.discountAmount, discountName: bookings.discountName, total: bookings.total, paid: bookings.amountPaid, refunded: bookings.amountRefunded, credited: bookings.amountCredited, refundDue: bookings.refundDue },
          ...{ notes: bookings.notes, cancelReason: bookings.cancelReason, createdAt: momentText(bookings.createdAt, timezone) },
        })
        .from(bookings)
        .innerJoin(customers, eq(customers.id, bookings.customerId))
        .innerJoin(courts, eq(courts.id, bookings.courtId))
        .where(and(eq(bookings.facilityId, facilityId), after))
        .orderBy(asc(bookings.startAt), asc(bookings.id))
        .limit(PIECE),
    ),
    (b) => [b.reference, b.customer, b.phone, b.court, when(b.startAt), when(b.endAt), words(b.status), b.price, b.discount, b.discountName, b.total, b.paid, b.refunded, b.credited, b.refundDue, owedOn(b), b.notes, b.cancelReason, when(b.createdAt)],
  );

  const eventRows = mapped(
    pieces(bookingEvents.at, bookingEvents.id, (after) =>
      db
        .select({ id: bookingEvents.id, sortedBy: sortedBy(bookingEvents.at), reference: bookings.reference, at: momentText(bookingEvents.at, timezone), description: bookingEvents.description, actor: bookingEvents.actor })
        .from(bookingEvents)
        .innerJoin(bookings, eq(bookings.id, bookingEvents.bookingId))
        .where(and(eq(bookings.facilityId, facilityId), after))
        .orderBy(asc(bookingEvents.at), asc(bookingEvents.id))
        .limit(PIECE),
    ),
    (e) => [e.reference, when(e.at), e.description, e.actor],
  );

  const paymentRows = mapped(
    pieces(payments.receivedAt, payments.id, (after) =>
      db
        .select({ id: payments.id, sortedBy: sortedBy(payments.receivedAt), reference: bookings.reference, customer: customers.name, amount: payments.amount, method: payments.method, at: momentText(payments.receivedAt, timezone), note: payments.note, by: payments.recordedBy })
        .from(payments)
        .innerJoin(bookings, eq(bookings.id, payments.bookingId))
        .innerJoin(customers, eq(customers.id, payments.customerId))
        .where(and(eq(payments.facilityId, facilityId), after))
        .orderBy(asc(payments.receivedAt), asc(payments.id))
        .limit(PIECE),
    ),
    (p) => [p.reference, p.customer, p.amount, p.method === 'CREDIT' ? 'Customer credit' : words(p.method), when(p.at), p.note, p.by],
  );

  const KIND = { REFUND_DUE: 'Due back', USED: 'Used for a dearer slot', REFUNDED: 'Given back', CREDITED: 'Kept as credit' } as const;
  const adjustmentRows = mapped(
    pieces(bookingAdjustments.at, bookingAdjustments.id, (after) =>
      db
        .select({ id: bookingAdjustments.id, sortedBy: sortedBy(bookingAdjustments.at), reference: bookings.reference, customer: customers.name, kind: bookingAdjustments.kind, amount: bookingAdjustments.amount, method: bookingAdjustments.method, description: bookingAdjustments.description, note: bookingAdjustments.note, at: momentText(bookingAdjustments.at, timezone), by: bookingAdjustments.recordedBy })
        .from(bookingAdjustments)
        .innerJoin(bookings, eq(bookings.id, bookingAdjustments.bookingId))
        .innerJoin(customers, eq(customers.id, bookings.customerId))
        .where(and(eq(bookingAdjustments.facilityId, facilityId), after))
        .orderBy(asc(bookingAdjustments.at), asc(bookingAdjustments.id))
        .limit(PIECE),
    ),
    (a) => [a.reference, a.customer, KIND[a.kind], a.amount, words(a.method), a.description, a.note, when(a.at), a.by],
  );

  const creditRows = mapped(
    pieces(customerCredits.at, customerCredits.id, (after) =>
      db
        .select({
          ...{ id: customerCredits.id, sortedBy: sortedBy(customerCredits.at), customer: customers.name, from: bookings.reference, amount: customerCredits.amount, used: customerCredits.used, remaining: customerCredits.remaining, at: momentText(customerCredits.at, timezone), by: customerCredits.recordedBy },
          usedFor: sql<string | null>`(select string_agg(distinct b.reference, ', ') from ${creditUses} u join ${payments} p on p.id = u.payment_id join ${bookings} b on b.id = p.booking_id where u.credit_id = ${customerCredits.id})`,
        })
        .from(customerCredits)
        .innerJoin(customers, eq(customers.id, customerCredits.customerId))
        .innerJoin(bookings, eq(bookings.id, customerCredits.bookingId))
        .where(and(eq(customerCredits.facilityId, facilityId), after))
        .orderBy(asc(customerCredits.at), asc(customerCredits.id))
        .limit(PIECE),
    ),
    (c) => [c.customer, c.from, c.amount, c.used, c.remaining, c.usedFor, when(c.at), c.by],
  );

  return [
    { name: 'facility.csv', content: csv(['Detail', 'Value'], facility()) },
    { name: 'courts.csv', content: csv(['Court', 'Sport', 'Surface', 'Indoor', 'Status', 'Hourly rate', 'Slot minutes', 'Notes'], courtRows()) },
    { name: 'special-rates.csv', content: csv(['Rate', 'Court', 'Days', 'From', 'To', 'Hourly rate', 'Active'], rateRows()) },
    { name: 'discounts.csv', content: csv(['Discount', 'Code', 'Kind', 'Value', 'Courts', 'Valid from', 'Valid to', 'Days', 'From', 'To', 'Most uses', 'Used', 'Active'], discountRows()) },
    { name: 'price-history.csv', content: csv(['When', 'What', 'Change', 'By'], priceRows) },
    { name: 'customers.csv', content: csv(['Name', 'Phone', 'Email', 'Status', 'Regular', 'Usual court', 'Usual day', 'Usual time', 'Usual minutes', 'Credit left', 'Added'], customerRows) },
    { name: 'customer-notes.csv', content: csv(['Customer', 'Phone', 'Note', 'Written', 'By'], noteRows) },
    {
      name: 'bookings.csv',
      content: csv(['Booking', 'Customer', 'Phone', 'Court', 'Start', 'End', 'Status', 'Price', 'Discount', 'Discount name', 'Total', 'Paid', 'Given back', 'Kept as credit', 'Due back', 'Still to pay', 'Notes', 'Cancellation reason', 'Booked'], bookingRows),
    },
    { name: 'booking-history.csv', content: csv(['Booking', 'When', 'What', 'By'], eventRows) },
    { name: 'payments.csv', content: csv(['Booking', 'Customer', 'Amount', 'Method', 'Received', 'Note', 'Recorded by'], paymentRows) },
    { name: 'refunds-and-credits.csv', content: csv(['Booking', 'Customer', 'Kind', 'Amount', 'Method', 'What happened', 'Note', 'When', 'Recorded by'], adjustmentRows) },
    { name: 'customer-credit.csv', content: csv(['Customer', 'From booking', 'Amount', 'Used', 'Left', 'Used for bookings', 'When', 'Recorded by'], creditRows) },
  ];
}
