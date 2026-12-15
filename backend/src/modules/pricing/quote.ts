import { clockOf, dateOf, minutesBetween, minutesOf, weekdayOf } from '../../lib/localTime.ts';
import { round2 } from '../../lib/money.ts';

/**
 * What a slot costs. Only calculates: it reads no database and changes nothing.
 * The same rules as the web app's demo (WebApp/src/dev/mockServer/pricing.ts).
 */

export type Rate = { name: string; courtId: string | null; weekdays: number[]; startTime: string; endTime: string; hourlyRate: number; active: boolean };

export type DiscountTerms = {
  name: string;
  kind: 'PERCENT' | 'AMOUNT';
  value: number;
  courtIds: string[];
  validFrom: string;
  validTo: string | null;
  weekdays: number[];
  startTime: string | null;
  endTime: string | null;
  maxUses: number | null;
  usageCount: number;
  active: boolean;
};

type PricedCourt = { id: string; hourlyRate: number };

export type Quote = { price: number; discountAmount: number; discountName?: string; total: number; breakdown: { label: string; amount: number }[] };

/** A game that crosses into another rate pays each rate for its own part, in steps of this many minutes. */
const STEP = 30;

/** A rate for this court goes before a rate for all courts, then the older one first. `rates` must be in that age order. */
function rateAt(court: PricedCourt, rates: Rate[], weekday: number, minute: number) {
  const matches = rates.filter(
    (r) => r.active && (r.courtId === court.id || r.courtId === null) && r.weekdays.includes(weekday) && minutesOf(r.startTime) <= minute && minute < minutesOf(r.endTime),
  );
  return matches.find((r) => r.courtId === court.id) ?? matches[0];
}

export function discountApplies(d: DiscountTerms, courtId: string, startAt: string): boolean {
  const date = dateOf(startAt);
  const minute = minutesOf(clockOf(startAt));
  if (!d.active) return false;
  if (date < d.validFrom || (d.validTo && date > d.validTo)) return false;
  if (d.courtIds.length > 0 && !d.courtIds.includes(courtId)) return false;
  if (d.weekdays.length > 0 && !d.weekdays.includes(weekdayOf(date))) return false;
  if (d.startTime && d.endTime && (minute < minutesOf(d.startTime) || minute >= minutesOf(d.endTime))) return false;
  return d.maxUses === null || d.usageCount < d.maxUses;
}

export function quote(court: PricedCourt, rates: Rate[], startAt: string, endAt: string, discount?: DiscountTerms | null): Quote {
  const weekday = weekdayOf(dateOf(startAt));
  const startMinute = minutesOf(clockOf(startAt));
  const totalMinutes = minutesBetween(startAt, endAt);

  const lines = new Map<string, { minutes: number; rate: number }>();
  let price = 0;
  for (let m = 0; m < totalMinutes; m += STEP) {
    const rate = rateAt(court, rates, weekday, startMinute + m);
    const hourly = rate?.hourlyRate ?? court.hourlyRate;
    const label = rate?.name ?? 'Standard rate';
    const minutes = Math.min(STEP, totalMinutes - m);
    price += (hourly * minutes) / 60;
    const line = lines.get(label) ?? { minutes: 0, rate: hourly };
    line.minutes += minutes;
    lines.set(label, line);
  }
  price = round2(price);

  const breakdown = [...lines].map(([label, l]) => ({
    label: `${label}, ${l.minutes % 60 === 0 ? `${l.minutes / 60} h` : `${l.minutes} min`}`,
    amount: round2((l.rate * l.minutes) / 60),
  }));

  let discountAmount = 0;
  if (discount && discountApplies(discount, court.id, startAt)) {
    discountAmount = discount.kind === 'PERCENT' ? round2((price * discount.value) / 100) : Math.min(discount.value, price);
    breakdown.push({ label: discount.name, amount: -discountAmount });
  }

  return { price, discountAmount, discountName: discountAmount > 0 ? discount?.name : undefined, total: round2(price - discountAmount), breakdown };
}
