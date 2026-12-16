/**
 * DEVELOPMENT MOCK SERVER. In-memory data, seeded deterministically.
 * Sample data only; resets when the app reloads.
 */

import { REGION } from '@/config/region';
import { addDays, todayIn } from '@/lib/datetime';
import type {
  BookingAdjustment,
  PlanOffer,
  AppNotification,
  BookingEvent,
  BookingStatus,
  Court,
  Customer,
  CustomerNote,
  Discount,
  Facility,
  NotificationPreferences,
  Opportunity,
  Payment,
  PaymentMethod,
  PricingHistoryEntry,
  PricingRule,
  Subscription,
  UserProfile,
  Weekday,
} from '@/domain/types';

import { quote } from './pricing';
import { dateOf, minutesOf, naive, nowNaive, rng, toEpoch, weekdayOf } from './util';

export type StoredCustomer = Omit<Customer, 'totalBookings' | 'totalSpent' | 'outstanding' | 'lastBookingAt' | 'regularSlot'> & {
  regularSlot?: { courtId: string; weekday: Weekday; startTime: string; durationMinutes: number };
  notes: CustomerNote[];
};

export type StoredBooking = {
  id: string;
  reference: string;
  courtId: string;
  customerId: string;
  startAt: string;
  endAt: string;
  status: BookingStatus;
  price: number;
  discountAmount: number;
  discountId?: string;
  discountName?: string;
  notes?: string;
  cancelReason?: string;
  /** How much of what was paid was given back. */
  refunded?: number;
  /** How much of it became credit. */
  credited?: number;
  /** What the facility keeps of a cancelled booking. Missing: the whole price. */
  cancelCharge?: number;
  adjustments?: BookingAdjustment[];
  createdAt: string;
  history: BookingEvent[];
};

export type StoredPayment = Omit<Payment, 'bookingReference' | 'customerName' | 'bookingRefunded' | 'bookingCredited' | 'bookingRefundDue' | 'creditFrom'>;

export type StoredCredit = { id: string; customerId: string; bookingId: string; amount: number; at: string; recordedBy: string; uses: { paymentId: string; amount: number; at: string }[] };

/** Sample plans. The real ones are in the backend's database. */
export const DEMO_PLANS: PlanOffer[] = [
  { id: 'plan_starter', name: 'Starter', price: 79, currency: 'USD', interval: 'MONTH', intervalCount: 1, courtsLimit: 4 },
  { id: 'plan_growth', name: 'Growth', price: 149, currency: 'USD', interval: 'MONTH', intervalCount: 1, courtsLimit: 8 },
];

export const DEMO_PASSWORD = 'sportvenue123';

type Db = {
  facility: Facility;
  courts: Court[];
  customers: StoredCustomer[];
  bookings: StoredBooking[];
  payments: StoredPayment[];
  credits: StoredCredit[];
  rules: PricingRule[];
  discounts: Discount[];
  pricingHistory: PricingHistoryEntry[];
  opportunities: Opportunity[];
  notifications: AppNotification[];
  users: UserProfile[];
  preferences: NotificationPreferences;
  subscription: Subscription & { courtsLimit: number };
  sessions: Map<string, string>;
  bookingSeq: number;
};

/** The sample club is in Austin, Texas. */
const TZ = 'America/Chicago';
const ALL_DAYS: Weekday[] = [0, 1, 2, 3, 4, 5, 6];
const WEEKDAYS: Weekday[] = [1, 2, 3, 4, 5];

function seed(): Db {
  const random = rng(20260929);
  const pick = <T,>(arr: readonly T[]) => arr[Math.floor(random() * arr.length)];
  const today = todayIn(TZ);
  const now = nowNaive(TZ);
  const at = (dayOffset: number, clock: string) => `${addDays(today, dayOffset)}T${clock}:00`;

  const facility: Facility = {
    id: 'facility_baseline',
    name: 'Baseline Padel Club',
    description: 'Three glass-walled padel courts, a floodlit futsal pitch and a squash court in East Austin.',
    sports: ['Padel', 'Futsal', 'Squash'],
    // Sample contact details: 555-01xx numbers and the reserved .example domain are never real.
    address: '2401 E 6th St',
    city: 'Austin',
    state: 'TX',
    postalCode: '78702',
    country: 'US',
    phone: '+1 (512) 555-0147',
    email: 'desk@baselinepadel.example',
    website: 'baselinepadel.example',
    timezone: TZ,
    currency: 'USD',
    businessHours: ALL_DAYS.map((weekday) => ({
      weekday,
      closed: false,
      open: weekday === 0 ? '08:00' : '07:00',
      close: weekday === 0 ? '22:00' : '23:00',
    })),
    settings: { defaultSlotMinutes: 60, bufferMinutes: 0, cancellationWindowHours: 12, bookingLeadDays: 30 },
  };

  const courts: Court[] = [
    { id: 'court_1', name: 'Court 1', sport: 'Padel', surface: 'Panoramic glass, artificial turf', indoor: true, status: 'ACTIVE', hourlyRate: 48, slotMinutes: 60, createdAt: at(-400, '10:00') },
    { id: 'court_2', name: 'Court 2', sport: 'Padel', surface: 'Artificial turf', indoor: false, status: 'ACTIVE', hourlyRate: 42, slotMinutes: 60, createdAt: at(-400, '10:00') },
    { id: 'court_3', name: 'Court 3', sport: 'Padel', surface: 'Artificial turf', indoor: true, status: 'ACTIVE', hourlyRate: 48, slotMinutes: 60, createdAt: at(-200, '10:00') },
    { id: 'court_4', name: 'Futsal Pitch', sport: 'Futsal', surface: '3G turf, floodlit', indoor: false, status: 'ACTIVE', hourlyRate: 120, slotMinutes: 60, createdAt: at(-380, '10:00') },
    { id: 'court_5', name: 'Squash Court', sport: 'Squash', surface: 'Maple wood', indoor: true, status: 'MAINTENANCE', hourlyRate: 25, slotMinutes: 60, notes: 'Floor refinishing. Back next week.', createdAt: at(-380, '10:00') },
  ];

  const rules: PricingRule[] = [
    { id: 'rule_1', name: 'Evening peak', courtId: 'court_1', weekdays: WEEKDAYS, startTime: '18:00', endTime: '23:00', hourlyRate: 64, active: true, updatedAt: at(-60, '11:20') },
    { id: 'rule_2', name: 'Evening peak', courtId: 'court_2', weekdays: WEEKDAYS, startTime: '18:00', endTime: '23:00', hourlyRate: 54, active: true, updatedAt: at(-60, '11:22') },
    { id: 'rule_3', name: 'Weekend', courtId: 'court_1', weekdays: [0, 6], startTime: '07:00', endTime: '23:00', hourlyRate: 64, active: true, updatedAt: at(-45, '09:05') },
    { id: 'rule_4', name: 'Morning off-peak', courtId: 'court_2', weekdays: WEEKDAYS, startTime: '07:00', endTime: '12:00', hourlyRate: 32, active: true, updatedAt: at(-30, '16:40') },
    { id: 'rule_5', name: 'Floodlit evenings', courtId: 'court_4', weekdays: ALL_DAYS, startTime: '18:00', endTime: '23:00', hourlyRate: 150, active: true, updatedAt: at(-90, '12:00') },
  ];

  const discounts: Discount[] = [
    { id: 'disc_1', name: 'Weekday afternoons', kind: 'PERCENT', value: 15, courtIds: ['court_2'], validFrom: addDays(today, -20), weekdays: WEEKDAYS, startTime: '13:00', endTime: '17:00', usageCount: 11, active: true, updatedAt: at(-20, '10:00') },
    { id: 'disc_2', name: 'Student rate', code: 'STUDENT10', kind: 'PERCENT', value: 10, courtIds: [], validFrom: addDays(today, -120), weekdays: [], usageCount: 37, active: true, updatedAt: at(-120, '10:00') },
    { id: 'disc_3', name: 'League night', code: 'LEAGUE20', kind: 'AMOUNT', value: 20, courtIds: ['court_4'], validFrom: addDays(today, -90), validTo: addDays(today, -10), weekdays: [3], usageCount: 9, maxUses: 40, active: false, updatedAt: at(-10, '18:00') },
  ];

  const customerNames = [
    'James Carter', 'Olivia Brown', 'Michael Turner', 'Sophia Bennett', 'David Wilson', 'Emily Parker', 'Daniel Hughes', 'Grace Mitchell',
    'Ryan Cooper', 'Chloe Adams', 'Thomas Reed', 'Lucy Morgan', 'Nathan Brooks', 'Hannah Scott', 'Adam Foster', 'Megan Price',
    'Chris Walker', 'Amelia Ward', 'Lucas Gray', 'Isabella Fitzgerald', 'Ethan Collins', 'Ava Robinson', 'Alexander James Montgomery-Whitfield',
    'Mia Harrison', 'Samuel Lewis', 'Ella Richardson', 'Oliver Hayes', 'Zoe Campbell',
  ];
  const customers: StoredCustomer[] = customerNames.map((name, i) => {
    const slug = name.toLowerCase().replace(/[^a-z]+/g, '.').replace(/\.$/, '');
    return {
      id: `cust_${i + 1}`,
      name,
      // Fictional 555-0100 to 555-0199 numbers, spread over Austin's area codes.
      phone: `+1 (${['512', '737'][i % 2]}) 555-01${String(10 + i).padStart(2, '0')}`,
      email: i % 3 === 2 ? undefined : `${slug}@gmail.com`,
      status: i === 26 ? 'INACTIVE' : 'ACTIVE',
      isRegular: i < 6,
      createdAt: at(-290 + i * 10, '12:00'),
      notes: [],
    };
  });
  customers[0].regularSlot = { courtId: 'court_1', weekday: 2, startTime: '20:00', durationMinutes: 60 };
  customers[1].regularSlot = { courtId: 'court_2', weekday: 4, startTime: '18:30', durationMinutes: 90 };
  customers[2].regularSlot = { courtId: 'court_1', weekday: 5, startTime: '19:00', durationMinutes: 60 };
  customers[5].regularSlot = { courtId: 'court_1', weekday: 4, startTime: '19:00', durationMinutes: 60 };
  customers[6].regularSlot = { courtId: 'court_4', weekday: 6, startTime: '21:00', durationMinutes: 90 };
  customers[0].notes.push({ id: 'note_1', body: 'Prefers Court 1. Pays by card at the end of each month.', createdAt: at(-40, '14:10'), author: 'John Miller' });
  customers[6].notes.push({ id: 'note_2', body: 'Captain of the Saturday futsal league team (10 players).', createdAt: at(-75, '21:40'), author: 'John Miller' });
  customers[4].notes.push({ id: 'note_3', body: 'Two late cancellations in August. Ask for advance payment on weekend slots.', createdAt: at(-25, '11:00'), author: 'John Miller' });

  /* ----- bookings and payments ----- */
  const bookings: StoredBooking[] = [];
  const payments: StoredPayment[] = [];
  const activeCourts = courts.filter((c) => c.id !== 'court_5');
  const weighted = customers.filter((c) => c.status === 'ACTIVE').flatMap((c, i) => (i < 6 ? [c, c, c, c] : [c]));
  // Mostly cards, as at US clubs, then mobile wallets, cash and the odd bank transfer.
  const methods: PaymentMethod[] = ['CARD', 'CARD', 'CARD', 'WALLET', 'CASH', 'BANK_TRANSFER'];
  const cancelReasons = ['Weather', 'Player unavailable', 'Rescheduled by customer', 'Double booking', 'Illness'];
  let seq = 1040;

  // Twenty-seven weeks of history (back past the start of the last quarter) and
  // twelve days ahead.
  const HISTORY_DAYS = 190;

  /** How sought-after a court is at an hour on a weekday, at the club's current size. */
  const demand = (court: Court, weekday: number, hour: number) => {
    const peak = hour >= 18 && hour < 23;
    const weekend = weekday === 0 || weekday === 6;
    let p = peak ? 0.78 : hour < 12 ? 0.3 : 0.18;
    if (weekend) p += 0.15;
    if (court.id === 'court_2' && hour >= 13 && hour < 17 && !weekend) p = 0.06;
    if (court.id === 'court_4' && !peak) p *= 0.5;
    return p;
  };

  // Each weekday's slots fill in a fixed order: sought-after ones first, with
  // some chance in the order. A slot once taken stays taken in later weeks
  // (regulars keep their slot), and the club gains one more regular slot per
  // weekday each week over the last eight weeks, more slowly before that. So
  // today, this week, month or quarter so far always beats the same stretch
  // before it, by a believable margin, whichever day the demo runs.
  type Slot = { court: Court; start: number; minutes: number; rank: number };
  const weekdays = ALL_DAYS.map((weekday) => {
    const open = minutesOf(facility.businessHours[weekday].open);
    const close = minutesOf(facility.businessHours[weekday].close);
    const slots: Slot[] = [];
    let full = 0;
    for (const court of activeCourts) {
      // Futsal plays 90-minute sessions; padel books by the hour.
      const minutes = court.id === 'court_4' ? 90 : 60;
      for (let start = open; start + minutes <= close; start += minutes) {
        const p = demand(court, weekday, Math.floor(start / 60));
        full += p;
        slots.push({ court, start, minutes, rank: -Math.log(1 - random()) / p });
      }
    }
    slots.sort((a, b) => a.rank - b.rank);
    return { slots, full: Math.round(full) };
  });
  /** Regular slots on a weekday n weeks ago: one fewer per week for eight weeks, then one fewer every four. */
  const takenWeeksAgo = (full: number, n: number) => Math.max(0, full - (n <= 8 ? n : 8 + Math.floor((n - 8) / 4)));

  for (let offset = -HISTORY_DAYS; offset <= 12; offset++) {
    const date = addDays(today, offset);
    const { slots, full } = weekdays[weekdayOf(date)];
    // Days ahead hold only what is booked in advance so far.
    const taken = offset > 0 ? Math.round(full * Math.max(0.25, 1 - offset * 0.07)) : takenWeeksAgo(full, Math.floor(-offset / 7));
    // The next slots in line were sometimes booked and then cancelled, so they stayed free.
    const day = slots.slice(0, taken).map((s) => ({ ...s, cancelled: false }));
    for (const s of slots.slice(taken, taken + 2)) if (random() < 0.7) day.push({ ...s, cancelled: true });
    day.sort((a, b) => a.court.id.localeCompare(b.court.id) || a.start - b.start);
    for (const { court, start: cursor, minutes: duration, cancelled } of day) {
      {
        const startAt = naive(date, cursor);
        const endAt = naive(date, cursor + duration);
        // Only customers who had joined by then.
        const customer = pick(weighted.filter((c) => dateOf(c.createdAt) <= date));
        const q = quote(court, rules, startAt, endAt);
        const past = toEpoch(endAt) <= toEpoch(now);
        let status: BookingStatus = past ? 'COMPLETED' : random() < 0.1 ? 'PENDING' : 'CONFIRMED';
        if (cancelled) status = 'CANCELLED';
        else if (past && random() < 0.02) status = 'NO_SHOW';
        const id = `bk_${seq}`;
        const createdAt = naive(addDays(date, -Math.floor(random() * 6) - 1), 600 + Math.floor(random() * 600));
        const booking: StoredBooking = {
          id,
          reference: `BPC-${seq}`,
          courtId: court.id,
          customerId: customer.id,
          startAt,
          endAt,
          status,
          price: q.price,
          discountAmount: 0,
          createdAt,
          history: [{ id: `${id}_h1`, at: createdAt, type: 'CREATED', description: `Booked ${court.name}`, actor: pick(['John Miller', 'Online booking', 'Online booking']) }],
        };
        if (status === 'CANCELLED') {
          booking.cancelReason = pick(cancelReasons);
          booking.history.push({ id: `${id}_h2`, at: naive(date, Math.max(cursor - 240, 0)), type: 'CANCELLED', description: `Cancelled: ${booking.cancelReason}`, actor: 'John Miller' });
        }
        seq += 1;
        bookings.push(booking);

        if (status !== 'CANCELLED') {
          const payRoll = random();
          // Balances older than six weeks have long been settled.
          const fraction = past ? (offset < -42 || payRoll < 0.93 ? 1 : payRoll < 0.97 ? 0.5 : 0) : payRoll < 0.4 ? 1 : payRoll < 0.6 ? 0.4 : 0;
          const amount = Math.round(q.price * fraction);
          if (amount > 0) {
            const receivedAt = past ? naive(date, cursor + duration) : createdAt;
            payments.push({
              id: `pay_${payments.length + 1}`,
              bookingId: id,
              customerId: customer.id,
              amount,
              method: pick(methods),
              receivedAt,
              recordedBy: 'John Miller',
            });
            booking.history.push({ id: `${id}_h3`, at: receivedAt, type: 'PAYMENT', description: `Payment received`, actor: 'John Miller' });
          }
        }
      }
    }
  }

  const bookingRef = (id: string) => bookings.find((b) => b.id === id);
  const paidSoFar = new Map<string, number>();
  for (const p of payments) paidSoFar.set(p.bookingId, (paidSoFar.get(p.bookingId) ?? 0) + p.amount);
  const outstandingOf = (b: StoredBooking) => (b.status === 'CANCELLED' ? 0 : Math.max(0, b.price - b.discountAmount - (paidSoFar.get(b.id) ?? 0)));
  const biggestDebt = [...bookings].filter((b) => toEpoch(b.startAt) < toEpoch(now)).sort((a, b) => outstandingOf(b) - outstandingOf(a))[0];
  const upcomingFriday = bookings.find((b) => b.courtId === 'court_1' && weekdayOf(dateOf(b.startAt)) === 5 && toEpoch(b.startAt) > toEpoch(now));
  const riskBooking = bookings.find((b) => b.customerId === 'cust_5' && toEpoch(b.startAt) > toEpoch(now) && b.status !== 'CANCELLED');
  const nextTuesday = (() => {
    let d = today;
    for (let i = 1; i <= 7; i++) {
      d = addDays(today, i);
      if (weekdayOf(d) === 2) break;
    }
    return d;
  })();

  const opportunities: Opportunity[] = [
    {
      id: 'opp_1',
      type: 'LOW_UTILIZATION',
      status: 'OPEN',
      title: 'Court 2 is quiet on weekday afternoons',
      description: 'Court 2 averaged 6% utilization between 1 PM and 5 PM on weekdays over the last 4 weeks.',
      courtId: 'court_2',
      courtName: 'Court 2',
      startAt: `${nextTuesday}T13:00:00`,
      endAt: `${nextTuesday}T17:00:00`,
      recommendedAction: { type: 'DISCOUNT', value: 15, unit: 'PERCENT', window: { weekdays: WEEKDAYS, startTime: '13:00', endTime: '17:00' } },
      potentialRevenue: 640,
      createdAt: at(-2, '06:00'),
    },
    ...(biggestDebt
      ? [
          {
            id: 'opp_2',
            type: 'OUTSTANDING_PAYMENT',
            status: 'OPEN',
            title: `${customers.find((c) => c.id === biggestDebt.customerId)!.name} has an unpaid balance`,
            description: `The ${courts.find((c) => c.id === biggestDebt.courtId)!.name} booking on ${dateOf(biggestDebt.startAt)} has not been fully paid.`,
            courtId: biggestDebt.courtId,
            courtName: courts.find((c) => c.id === biggestDebt.courtId)!.name,
            bookingId: biggestDebt.id,
            bookingReference: biggestDebt.reference,
            customerId: biggestDebt.customerId,
            customerName: customers.find((c) => c.id === biggestDebt.customerId)!.name,
            recommendedAction: { type: 'REMIND' },
            potentialRevenue: outstandingOf(biggestDebt),
            createdAt: at(-1, '06:00'),
          } satisfies Opportunity,
        ]
      : []),
    {
      id: 'opp_3',
      type: 'REPEAT_CUSTOMER',
      status: 'OPEN',
      title: 'Emily Parker has not booked in 3 weeks',
      description: 'She played Court 1 every Thursday at 7 PM until early September.',
      customerId: 'cust_6',
      customerName: 'Emily Parker',
      courtId: 'court_1',
      courtName: 'Court 1',
      recommendedAction: { type: 'CONTACT' },
      potentialRevenue: 260,
      createdAt: at(-3, '06:00'),
    },
    {
      id: 'opp_4',
      type: 'PRICE_OPPORTUNITY',
      status: 'IN_PROGRESS',
      title: 'Friday evenings on Court 1 sell out',
      description: 'Every Friday slot from 6 PM to 11 PM was booked for 6 weeks running, usually 4 or more days ahead.',
      courtId: 'court_1',
      courtName: 'Court 1',
      startAt: upcomingFriday?.startAt,
      endAt: upcomingFriday?.endAt,
      recommendedAction: { type: 'PRICE_INCREASE', value: 10, unit: 'PERCENT', window: { weekdays: [5], startTime: '18:00', endTime: '23:00' } },
      potentialRevenue: 320,
      createdAt: at(-6, '06:00'),
    },
    ...(riskBooking
      ? [
          {
            id: 'opp_5',
            type: 'CANCELLATION_RISK',
            status: 'OPEN',
            title: 'David Wilson may cancel',
            description: 'David cancelled 2 of his last 5 bookings less than 12 hours before start.',
            bookingId: riskBooking.id,
            bookingReference: riskBooking.reference,
            customerId: 'cust_5',
            customerName: 'David Wilson',
            courtId: riskBooking.courtId,
            courtName: courts.find((c) => c.id === riskBooking.courtId)!.name,
            startAt: riskBooking.startAt,
            endAt: riskBooking.endAt,
            recommendedAction: { type: 'CONTACT' },
            potentialRevenue: riskBooking.price,
            createdAt: at(-1, '06:00'),
          } satisfies Opportunity,
        ]
      : []),
    {
      id: 'opp_6',
      type: 'FULLY_BOOKED_PERIOD',
      status: 'RESOLVED',
      title: 'Saturday nights on the Futsal Pitch were full',
      description: 'Demand exceeded capacity for 5 straight Saturdays.',
      courtId: 'court_4',
      courtName: 'Futsal Pitch',
      recommendedAction: { type: 'PRICE_INCREASE', value: 10, unit: 'PERCENT' },
      potentialRevenue: 180,
      createdAt: at(-30, '06:00'),
      resolution: { outcome: 'ACTIONED', note: 'Added the Floodlit evenings rate.', at: at(-28, '10:15'), by: 'John Miller' },
    },
    {
      id: 'opp_7',
      type: 'LOW_UTILIZATION',
      status: 'DISMISSED',
      title: 'Squash Court bookings are down',
      description: 'Squash utilization fell below 10% in August.',
      courtId: 'court_5',
      courtName: 'Squash Court',
      createdAt: at(-40, '06:00'),
      resolution: { outcome: 'DISMISSED', note: 'Court closed for the season.', at: at(-38, '09:00'), by: 'John Miller' },
    },
  ];

  const recentPaid = [...payments].sort((a, b) => toEpoch(b.receivedAt) - toEpoch(a.receivedAt))[0];
  const nextBooking = [...bookings].filter((b) => toEpoch(b.startAt) > toEpoch(now) && b.status !== 'CANCELLED').sort((a, b) => toEpoch(a.startAt) - toEpoch(b.startAt))[0];
  const lastCancelled = [...bookings].filter((b) => b.status === 'CANCELLED').sort((a, b) => toEpoch(b.startAt) - toEpoch(a.startAt))[0];
  const nameOf = (id: string) => customers.find((c) => c.id === id)!.name;
  const courtOf = (id: string) => courts.find((c) => c.id === id)!.name;
  const minutesAgo = (m: number) => {
    const t = new Date(toEpoch(now) - m * 60000).toISOString().slice(0, 19);
    return t;
  };

  const notifications: AppNotification[] = [
    ...(nextBooking
      ? [{ id: 'ntf_1', type: 'BOOKING_REMINDER' as const, title: `Upcoming: ${courtOf(nextBooking.courtId)}`, body: `${nameOf(nextBooking.customerId)} is booked for ${nextBooking.startAt.slice(11, 16)}. The court should be ready 10 minutes before.`, createdAt: minutesAgo(12), read: false, link: { kind: 'booking' as const, id: nextBooking.id } }]
      : []),
    ...(recentPaid
      ? [{ id: 'ntf_2', type: 'PAYMENT_RECEIVED' as const, title: 'Payment received', body: `${nameOf(recentPaid.customerId)} paid for booking ${bookingRef(recentPaid.bookingId)?.reference}.`, createdAt: minutesAgo(48), read: false, link: { kind: 'payment' as const, id: recentPaid.id } }]
      : []),
    ...(biggestDebt
      ? [{ id: 'ntf_3', type: 'PAYMENT_REMINDER' as const, title: 'Balance still unpaid', body: `${nameOf(biggestDebt.customerId)} has not paid for ${biggestDebt.reference}. Send a reminder or record a payment.`, createdAt: minutesAgo(180), read: false, link: { kind: 'booking' as const, id: biggestDebt.id } }]
      : []),
    { id: 'ntf_4', type: 'SYSTEM', title: 'Squash Court is in maintenance', body: 'Bookings on the Squash Court are paused until you set it back to active.', createdAt: minutesAgo(60 * 20), read: true, link: { kind: 'court', id: 'court_5' } },
    ...(lastCancelled
      ? [{ id: 'ntf_5', type: 'BOOKING_CANCELLED' as const, title: 'Booking cancelled', body: `${nameOf(lastCancelled.customerId)} cancelled ${lastCancelled.reference} (${lastCancelled.cancelReason}).`, createdAt: minutesAgo(60 * 26), read: true, link: { kind: 'booking' as const, id: lastCancelled.id } }]
      : []),
    { id: 'ntf_6', type: 'SYSTEM', title: 'New revenue opportunity', body: 'Court 2 is quiet on weekday afternoons. See the suggested action.', createdAt: minutesAgo(60 * 40), read: true, link: { kind: 'opportunity', id: 'opp_1' } },
    { id: 'ntf_7', type: 'BOOKING_CREATED', title: 'New booking', body: 'Daniel Hughes booked the Futsal Pitch for Saturday at 9:00 PM.', createdAt: minutesAgo(60 * 50), read: true, link: { kind: 'customer', id: 'cust_7' } },
    { id: 'ntf_8', type: 'SYSTEM', title: 'Your invoice is ready', body: 'The September invoice for the Growth plan has been paid.', createdAt: minutesAgo(60 * 24 * 6), read: true },
  ];

  const users: UserProfile[] = [
    { id: 'user_john', firstName: 'John', lastName: 'Miller', email: 'john@baselinepadel.example', phone: '+1 (512) 555-0163', role: 'OWNER' },
  ];

  const pricingHistory: PricingHistoryEntry[] = [
    { id: 'ph_1', at: at(-10, '18:00'), actor: 'John Miller', subject: 'DISCOUNT', subjectName: 'League night', change: 'Deactivated' },
    { id: 'ph_2', at: at(-20, '10:00'), actor: 'John Miller', subject: 'DISCOUNT', subjectName: 'Weekday afternoons', change: 'Created: 15% off on Court 2, weekdays 1:00 PM - 5:00 PM' },
    { id: 'ph_3', at: at(-30, '16:40'), actor: 'John Miller', subject: 'RULE', subjectName: 'Morning off-peak', change: 'Court 2 rate changed from $36 to $32 per hour' },
    { id: 'ph_4', at: at(-45, '09:05'), actor: 'John Miller', subject: 'RULE', subjectName: 'Weekend', change: 'Created: Court 1, Sat and Sun, $64 per hour' },
    { id: 'ph_5', at: at(-60, '11:22'), actor: 'John Miller', subject: 'RULE', subjectName: 'Evening peak', change: 'Court 2 rate changed from $49 to $54 per hour' },
    { id: 'ph_6', at: at(-90, '12:00'), actor: 'John Miller', subject: 'COURT_RATE', subjectName: 'Futsal Pitch', change: 'Base rate changed from $105 to $120 per hour' },
  ];

  return {
    facility,
    courts,
    customers,
    bookings,    payments,

    credits: [],
    rules,
    discounts,
    pricingHistory,
    opportunities,
    notifications,
    users,
    preferences: {
      push: true,
      email: true,
      bookingReminders: true,
      reminderLeadMinutes: 60,
      newBookings: true,
      cancellations: true,
      paymentReminders: true,
      paymentsReceived: false,
      dailySummary: true,
    },
    subscription: {
      plan: 'Growth',
      status: 'ACTIVE',
      ended: false,
      renewalDaysLeft: 17,
      worksUntil: addDays(today, 24),
      price: 149,
      currency: 'USD',
      interval: 'MONTH',
      intervalCount: 1,
      renewsOn: addDays(today, 17),
      courtsLimit: 8,
      courtsUsed: courts.length,
      paymentMethod: { brand: 'Visa', last4: '4417', expires: '08/28' },
      invoices: [0, 1, 2, 3].map((i) => ({ id: `inv_${i}`, date: addDays(today, -13 - i * 30), amount: 149, status: 'PAID' as const })),
    },
    sessions: new Map(),
    bookingSeq: seq,
  };
}

/**
 * A brand-new owner: facility profile and account only. No courts, bookings,
 * customers, payments, pricing, opportunities or notifications, so every
 * empty state in the app can be exercised.
 */
function emptyFacility(): FacilityData {
  const today = todayIn(TZ);
  return {
    facility: {
      id: 'facility_greenline',
      name: 'Greenline Sports Arena',
      sports: [],
      address: '',
      city: 'Denver',
      state: 'CO',
      postalCode: '80205',
      country: REGION.country,
      phone: '+1 (720) 555-0118',
      email: 'emma@greenlinearena.example',
      timezone: 'America/Denver',
      // A new owner starts on the region's defaults.
      currency: REGION.currency,
      businessHours: ALL_DAYS.map((weekday) => ({ weekday, closed: false, open: '08:00', close: '22:00' })),
      settings: { defaultSlotMinutes: 60, bufferMinutes: 0, cancellationWindowHours: 12, bookingLeadDays: 30 },
    },
    courts: [],
    customers: [],
    bookings: [],
    payments: [],

    credits: [],
    rules: [],
    discounts: [],
    pricingHistory: [],
    opportunities: [],
    notifications: [],
    preferences: {
      push: true,
      email: true,
      bookingReminders: true,
      reminderLeadMinutes: 60,
      newBookings: true,
      cancellations: true,
      paymentReminders: true,
      paymentsReceived: false,
      dailySummary: true,
    },
    subscription: {
      plan: 'Starter',
      status: 'TRIALING',
      ended: false,
      trialDaysLeft: 14,
      price: 79,
      currency: 'USD',
      interval: 'MONTH',
      intervalCount: 1,
      renewsOn: addDays(today, 14),
      courtsLimit: 4,
      courtsUsed: 0,
      invoices: [],
    },
    bookingSeq: 1001,
  };
}

/** Everything that belongs to one facility (one owner). Users and sessions are shared. */
type FacilityData = Omit<Db, 'users' | 'sessions'>;
const FACILITY_KEYS = ['facility', 'courts', 'customers', 'bookings', 'payments', 'rules', 'discounts', 'pricingHistory', 'opportunities', 'notifications', 'preferences', 'subscription', 'bookingSeq'] as const;

const seeded = seed();

/**
 * The live view of the signed-in owner's data. Route handlers read and write
 * `db.<field>` as before; `activateOwner` points it at the right facility for
 * each request and `persistOwner` saves any reassigned fields back.
 */
export const db: Db = seeded;

const stores = new Map<string, FacilityData>([
  ['user_john', pickFacility(seeded)],
  ['user_emma', emptyFacility()],
]);

db.users.push({ id: 'user_emma', firstName: 'Emma', lastName: 'Clarke', email: 'emma@greenlinearena.example', phone: '+1 (720) 555-0129', role: 'OWNER' });

function pickFacility(source: Db | FacilityData): FacilityData {
  const out = {} as Record<string, unknown>;
  for (const k of FACILITY_KEYS) out[k] = source[k];
  return out as FacilityData;
}

export function activateOwner(userId: string) {
  const data = stores.get(userId);
  if (data) Object.assign(db, data);
}

export function persistOwner(userId: string) {
  if (stores.has(userId)) stores.set(userId, pickFacility(db));
}
