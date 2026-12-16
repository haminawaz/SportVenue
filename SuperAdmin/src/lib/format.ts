import type { Price } from '@/api/types';

const LOCALE = 'en-US';
const day = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium' });
const moment = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short' });
/** A calendar day has no time zone. Reading and writing it in the same one keeps it the same day. */
const calendar = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeZone: 'UTC' });

/** "Dec 16, 2026", where the person who reads it is. */
export const formatDate = (iso: string) => day.format(new Date(iso));
/** "Dec 16, 2026, 2:30 PM". */
export const formatMoment = (iso: string) => moment.format(new Date(iso));
/** A day such as "2026-12-31", exactly as it is. */
export const formatDay = (date: string | null) => (date ? calendar.format(new Date(`${date}T00:00:00Z`)) : '–');

/** The day before a calendar day. A trial or a cancelled plan works through this day. */
export const dayBefore = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString(LOCALE)} ${n === 1 ? one : many}`;

export function formatMoney(amount: number, currency: string) {
  return new Intl.NumberFormat(LOCALE, { style: 'currency', currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: Number.isInteger(amount) ? 0 : undefined }).format(amount);
}

/** "$120 per month" or "$300 per 3 months". */
export function formatPrice({ price, currency, interval, intervalCount: n }: Price) {
  const unit = interval === 'YEAR' ? 'year' : 'month';
  return `${formatMoney(price, currency)} per ${n === 1 ? unit : `${n} ${unit}s`}`;
}

/** The start of a day from a date field, here, as the server wants it. `after` moves it on by that many days. */
export function startOfDay(date: string | null, after = 0) {
  const [year, month, dayOfMonth] = (date ?? '').split('-').map(Number);
  const start = new Date(year!, month! - 1, dayOfMonth! + after);
  return date && !Number.isNaN(start.getTime()) ? start.toISOString() : undefined;
}
