/**
 * SportVenue sports-facility domain types (API contract).
 *
 * Conventions:
 * - Money is in major units of the facility currency (45.5 = $45.50), at most two decimals.
 * - Timestamps without an offset ("2026-09-29T20:00:00") are facility-local wall time.
 * - Every derived figure (totals, balances, utilization, analytics) is computed by the server.
 */

import type { CalendarDate } from '@/lib/datetime';

export type ID = string;
export type LocalDateTime = string;
/** "HH:MM", 24-hour, facility-local. */
export type ClockTime = string;
/** 0 = Sunday ... 6 = Saturday. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export type Page<T> = { items: T[]; nextCursor: string | null; total: number };

/* ---------- Facility ---------- */

export type BusinessHoursDay = { weekday: Weekday; closed: boolean; open: ClockTime; close: ClockTime };

export type FacilitySettings = {
  defaultSlotMinutes: 30 | 60 | 90;
  bufferMinutes: number;
  cancellationWindowHours: number;
  bookingLeadDays: number;
};

export type Facility = {
  id: ID;
  name: string;
  description?: string;
  sports: string[];
  /** Street address. */
  address: string;
  city: string;
  /** State, province or region ("TX"). Optional so backends without it still work. */
  state?: string;
  /** ZIP or postal code. */
  postalCode?: string;
  /** ISO 3166-1 country code ("US"). */
  country?: string;
  phone: string;
  email: string;
  website?: string;
  timezone: string;
  currency: string;
  businessHours: BusinessHoursDay[];
  settings: FacilitySettings;
};

/* ---------- Courts ---------- */

export type CourtStatus = 'ACTIVE' | 'MAINTENANCE' | 'INACTIVE';

export type Court = {
  id: ID;
  name: string;
  sport: string;
  surface?: string;
  indoor: boolean;
  status: CourtStatus;
  /** Base price per hour before time-based rules and discounts. */
  hourlyRate: number;
  slotMinutes: 30 | 60 | 90;
  notes?: string;
  createdAt: LocalDateTime;
};

export type CourtSummary = Court & {
  todayUtilization: number;
  todayBookedSlots: number;
  todayTotalSlots: number;
  upcomingBookings: number;
  revenue30d: number;
};

export type SlotStatus = 'FREE' | 'BOOKED' | 'CLOSED' | 'PAST';

export type AvailabilitySlot = {
  startAt: LocalDateTime;
  endAt: LocalDateTime;
  status: SlotStatus;
  bookingId?: ID;
  customerName?: string;
  /** Server-resolved hourly price for this slot, when FREE. */
  rate?: number;
};

export type CourtAvailability = { courtId: ID; date: CalendarDate; slotMinutes: number; slots: AvailabilitySlot[] };

/* ---------- Customers ---------- */

export type CustomerStatus = 'ACTIVE' | 'INACTIVE';

export type RegularSlot = { courtId: ID; courtName: string; weekday: Weekday; startTime: ClockTime; durationMinutes: number };

export type CustomerNote = { id: ID; body: string; createdAt: LocalDateTime; author: string };

export type Customer = {
  id: ID;
  name: string;
  phone: string;
  email?: string;
  status: CustomerStatus;
  isRegular: boolean;
  regularSlot?: RegularSlot;
  createdAt: LocalDateTime;
  /** Server-computed. */
  totalBookings: number;
  totalSpent: number;
  outstanding: number;
  lastBookingAt?: LocalDateTime;
};

export type CustomerDetail = Customer & { notes: CustomerNote[]; cancellations: number; noShows: number; credit: number };

export type CustomerInput = {
  name: string;
  phone: string;
  email?: string;
  isRegular: boolean;
  regularSlot?: Omit<RegularSlot, 'courtName'>;
};

/* ---------- Bookings ---------- */

export type BookingStatus = 'CONFIRMED' | 'PENDING' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';
/**
 * REFUND_DUE: paid more than it costs now, and neither given back nor kept as
 * credit yet. CREDITED: everything that was paid became credit.
 */
export type PaymentStatus = 'PAID' | 'PARTIALLY_PAID' | 'UNPAID' | 'REFUNDED' | 'CREDITED' | 'REFUND_DUE';

export type BookingEvent = {
  id: ID;
  at: LocalDateTime;
  type: 'CREATED' | 'UPDATED' | 'RESCHEDULED' | 'CANCELLED' | 'PAYMENT' | 'REMINDER' | 'STATUS' | 'REFUND';
  description: string;
  actor: string;
};

export type Booking = {
  id: ID;
  reference: string;
  courtId: ID;
  courtName: string;
  customerId: ID;
  customerName: string;
  customerPhone: string;
  startAt: LocalDateTime;
  endAt: LocalDateTime;
  status: BookingStatus;
  paymentStatus: PaymentStatus;
  price: number;
  discountAmount: number;
  discountName?: string;
  total: number;
  /** The sum of the payments, which never change. */
  paid: number;
  /** How much of that was given back so far. */
  refunded: number;
  /** How much of it the customer kept as credit instead. */
  credited: number;
  /** What still has to be given back or turned into credit, for example after a move to a cheaper slot. */
  refundDue: number;
  outstanding: number;
  notes?: string;
  cancelReason?: string;
  createdAt: LocalDateTime;
};

/** Why a booking's money is not simply "paid": something became due back, a dearer slot used it, or it was given back, or kept as credit. */
export type BookingAdjustment = {
  id: ID;
  kind: 'REFUND_DUE' | 'USED' | 'REFUNDED' | 'CREDITED';
  amount: number;
  method?: PaymentMethod;
  description: string;
  note?: string;
  at: LocalDateTime;
  recordedBy: string;
};

/** `customerCredit`: what its customer has left at this facility. */
export type BookingDetail = Booking & { history: BookingEvent[]; payments: Payment[]; adjustments: BookingAdjustment[]; customerCredit: number };

export type BookingQuote = {
  price: number;
  discountAmount: number;
  discountName?: string;
  total: number;
  breakdown: { label: string; amount: number }[];
  /** Only for a booking that would move here: what the customer would then be owed, or owe. */
  refundDue?: number;
  outstanding?: number;
};

/* ---------- Payments ---------- */

/** How money changes hands. */
export type PaymentMethod = 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'WALLET';

export type Payment = {
  id: ID;
  bookingId: ID;
  bookingReference: string;
  customerId: ID;
  customerName: string;
  amount: number;
  /** CREDIT: paid with the customer's own credit, so no new money came in. */
  method: PaymentMethod | 'CREDIT';
  receivedAt: LocalDateTime;
  note?: string;
  recordedBy: string;
  /** What has happened to the money of its booking since. The payment itself never changes. */
  bookingRefunded: number;
  bookingCredited: number;
  bookingRefundDue: number;
  /** For one payment with credit: the bookings its money was first paid for. */
  creditFrom?: { bookingId: ID; bookingReference: string; amount: number }[];
};

/** Refunds a customer kept as credit, each with the booking it came from and what it has paid for. */
export type CustomerCredits = {
  balance: number;
  credits: {
    id: ID;
    amount: number;
    used: number;
    remaining: number;
    bookingId: ID;
    bookingReference: string;
    at: LocalDateTime;
    recordedBy: string;
    uses: { paymentId: ID; bookingId: ID; bookingReference: string; amount: number; at: LocalDateTime }[];
  }[];
};

export type OutstandingBalance = Pick<
  Booking,
  'id' | 'reference' | 'customerId' | 'customerName' | 'courtName' | 'startAt' | 'endAt' | 'total' | 'paid' | 'outstanding' | 'paymentStatus'
> & { daysOverdue: number };

/* ---------- Opportunities ---------- */

export type OpportunityStatus = 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'DISMISSED';

export type OpportunityType =
  | 'LOW_UTILIZATION'
  | 'OUTSTANDING_PAYMENT'
  | 'CANCELLATION_RISK'
  | 'REPEAT_CUSTOMER'
  | 'PRICE_OPPORTUNITY'
  | 'FULLY_BOOKED_PERIOD';

export type RecommendedAction = {
  type: 'DISCOUNT' | 'PRICE_INCREASE' | 'REMIND' | 'CONTACT' | (string & {});
  value?: number;
  unit?: 'PERCENT' | 'AMOUNT' | (string & {});
  /** Server-provided prefill for the discount/price form when the owner applies it. */
  window?: { weekdays: Weekday[]; startTime: ClockTime; endTime: ClockTime };
};

export type Opportunity = {
  id: ID;
  type: OpportunityType | (string & {});
  status: OpportunityStatus;
  title: string;
  description?: string;
  courtId?: ID;
  courtName?: string;
  bookingId?: ID;
  bookingReference?: string;
  customerId?: ID;
  customerName?: string;
  startAt?: LocalDateTime;
  endAt?: LocalDateTime;
  recommendedAction?: RecommendedAction;
  /** Server estimate of revenue at stake. */
  potentialRevenue?: number;
  createdAt: LocalDateTime;
  resolution?: { outcome: 'ACTIONED' | 'DISMISSED'; note?: string; at: LocalDateTime; by: string };
};

/* ---------- Pricing ---------- */

export type PricingRule = {
  id: ID;
  name: string;
  /** null = all courts. */
  courtId: ID | null;
  courtName?: string;
  weekdays: Weekday[];
  startTime: ClockTime;
  endTime: ClockTime;
  hourlyRate: number;
  active: boolean;
  updatedAt: LocalDateTime;
};

export type PricingRuleInput = Omit<PricingRule, 'id' | 'courtName' | 'updatedAt'>;

export type Discount = {
  id: ID;
  name: string;
  code?: string;
  kind: 'PERCENT' | 'AMOUNT';
  value: number;
  /** Empty = all courts. */
  courtIds: ID[];
  validFrom: CalendarDate;
  validTo?: CalendarDate;
  weekdays: Weekday[];
  startTime?: ClockTime;
  endTime?: ClockTime;
  maxUses?: number;
  usageCount: number;
  active: boolean;
  updatedAt: LocalDateTime;
};

export type DiscountInput = Omit<Discount, 'id' | 'usageCount' | 'updatedAt'>;

export type PricingHistoryEntry = {
  id: ID;
  at: LocalDateTime;
  actor: string;
  subject: 'COURT_RATE' | 'RULE' | 'DISCOUNT';
  subjectName: string;
  change: string;
};

/* ---------- Notifications ---------- */

export type NotificationType =
  | 'BOOKING_REMINDER'
  | 'BOOKING_CREATED'
  | 'BOOKING_CANCELLED'
  | 'PAYMENT_REMINDER'
  | 'PAYMENT_RECEIVED'
  | 'SYSTEM';

export type NotificationLink = { kind: 'booking' | 'customer' | 'payment' | 'court' | 'opportunity'; id: ID };

export type AppNotification = {
  id: ID;
  type: NotificationType;
  title: string;
  body: string;
  createdAt: LocalDateTime;
  read: boolean;
  link?: NotificationLink;
};

export type NotificationPreferences = {
  push: boolean;
  email: boolean;
  bookingReminders: boolean;
  reminderLeadMinutes: 30 | 60 | 120 | 1440;
  newBookings: boolean;
  cancellations: boolean;
  paymentReminders: boolean;
  paymentsReceived: boolean;
  dailySummary: boolean;
};

/* ---------- Team & account ---------- */

/** SportVenue is currently owner-only: one account runs the facility. */
export type Role = 'OWNER';


export type UserProfile = { id: ID; firstName: string; lastName: string; email: string; phone?: string; role: Role };

/** The facility's terms. Plans, prices and limits are set by whoever runs SportVenue and come from the API: never write one in the app. */
export type Subscription = {
  /** NONE: nobody has given the facility a plan yet. It has no limits, and the plan's fields are missing. */
  status: 'NONE' | 'ACTIVE' | 'TRIALING' | 'PAST_DUE' | 'CANCELLED';
  /** The trial or the plan is over: everything can be read, but nothing new can be added. */
  ended: boolean;
  plan?: string;
  price?: number;
  currency?: string;
  interval?: 'MONTH' | 'YEAR';
  /** How many of those the price covers: 3 with MONTH is a quarter. */
  intervalCount?: number;
  /** For a trial, the first day it no longer covers. For a paid plan, the day it is due. */
  renewsOn?: CalendarDate;
  trialDaysLeft?: number;
  /** Paid plans only. Below 0 in the days of grace, which last through `worksUntil`. */
  renewalDaysLeft?: number;
  worksUntil?: CalendarDate;
  courtsLimit?: number;
  courtsUsed: number;
  /** The owner asked to renew, or for another plan, and nobody has decided yet. */
  request?: { plan?: string; at: LocalDateTime };
  paymentMethod?: { brand: string; last4: string; expires: string };
  invoices: { id: ID; date: CalendarDate; amount: number; status: 'PAID' | 'OPEN' | 'FAILED' }[];
};

/** A plan an owner can ask for. */
export type PlanOffer = { id: ID; name: string; price: number; currency: string; interval: 'MONTH' | 'YEAR'; intervalCount: number; courtsLimit: number };

/* ---------- Analytics ---------- */

export type Analytics = {
  period: { startDate: CalendarDate; endDate: CalendarDate };
  currency: string;
  /**
   * The period every changePercent is measured against: the one the request
   * asked for (compareStartDate, compareEndDate), or by default the period of
   * the same length just before. Absent from backends that don't report it.
   */
  comparison?: { startDate: CalendarDate; endDate: CalendarDate };
  revenue: {
    total: number;
    changePercent: number | null;
    byDay: { date: CalendarDate; amount: number }[];
    /**
     * Only when the request sets `aheadUntil`: revenue already booked for each
     * day after the period up to that date (bookings not yet played). It is not
     * part of `total` or the comparison. Absent means unknown, not zero.
     */
    bookedAhead?: { date: CalendarDate; amount: number }[];
  };
  bookings: { total: number; changePercent: number | null; averagePerDay: number; averageValue: number };
  utilization: { overall: number; byCourt: { courtId: ID; courtName: string; utilization: number }[] };
  revenueByCourt: { courtId: ID; courtName: string; amount: number }[];
  customers: { active: number; new: number; returning: number; top: { customerId: ID; name: string; spent: number; bookings: number }[] };
  outstanding: { total: number; bookingCount: number; aging: { label: string; amount: number }[] };
  cancellations: { count: number; rate: number; noShows: number; reasons: { reason: string; count: number }[] };
  /** Booked share (0-100) per weekday x hour. */
  peakHours: { weekday: Weekday; hour: number; utilization: number }[];
};

/* ---------- Help assistant chats ---------- */

/**
 * One message in a help chat. Only the structure is stored (which question,
 * which dates), never the figures: an answer is run again against live data
 * each time it is shown, so a chat never holds customer names or amounts.
 */
export type HelpMessage = { id: ID; at: string } & (
  | { from: 'owner'; kind: 'question'; topic: string }
  | { from: 'owner'; kind: 'dates'; startDate: CalendarDate; endDate: CalendarDate; label: string }
  | { from: 'assistant'; kind: 'ask-dates'; topic: string }
  | { from: 'assistant'; kind: 'answer'; topic: string; startDate?: CalendarDate; endDate?: CalendarDate }
);

/** A message as the client sends it: the server adds the id and the time. */
export type NewHelpMessage = HelpMessage extends infer M ? (M extends HelpMessage ? Omit<M, 'id' | 'at'> : never) : never;

export type HelpChat = { id: ID; title: string; createdAt: string; updatedAt: string; messages: HelpMessage[] };

export type HelpChatSummary = Omit<HelpChat, 'messages'> & { messageCount: number };

/**
 * Each owner keeps at most this many chats. Starting another is refused
 * (409, code HELP_CHAT_LIMIT) until the owner deletes one; nothing is removed
 * on their behalf.
 */
export const HELP_CHAT_LIMIT = 10;
