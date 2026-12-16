/**
 * Dates and times on a facility's own clock, as plain text: "2026-09-29" for a
 * day and "2026-09-29T20:00:00" for a time. Arithmetic runs in UTC, so daylight
 * saving can never shift a day. The same rules as WebApp/src/lib/datetime.ts.
 */

const MINUTE = 60_000;

/** What the facility's clock shows right now. */
export function nowIn(timezone: string, at = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const of = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)!.value;
  return `${of('year')}-${of('month')}-${of('day')}T${of('hour')}:${of('minute')}:${of('second')}`;
}

export const todayIn = (timezone: string, at?: Date) => dateOf(nowIn(timezone, at));

/** For comparing and subtracting local times. Not a real moment: the zone is unknown here. */
export const toMs = (local: string) => Date.parse(`${local.slice(0, 19)}Z`);

export const dateOf = (local: string) => local.slice(0, 10);
export const clockOf = (local: string) => local.slice(11, 16);

export const minutesOf = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
export const minutesBetween = (start: string, end: string) => (toMs(end) - toMs(start)) / MINUTE;

/** 0 = Sunday ... 6 = Saturday. */
export const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

export const addDays = (date: string, days: number) => new Date(toMs(`${date}T00:00:00`) + days * 24 * 60 * MINUTE).toISOString().slice(0, 10);

export const daysBetween = (start: string, end: string) => Math.round((toMs(`${end}T00:00:00`) - toMs(`${start}T00:00:00`)) / (24 * 60 * MINUTE));

/** Every day from `start` to `end`, both included. */
export function daysOf(start: string, end: string): string[] {
  return Array.from({ length: Math.max(0, daysBetween(start, end) + 1) }, (_, i) => addDays(start, i));
}

/** The local time `minutes` after midnight on a day. */
export const atMinute = (date: string, minutes: number) => new Date(toMs(`${date}T00:00:00`) + minutes * MINUTE).toISOString().slice(0, 19);

export const overlaps = (aStart: string, aEnd: string, bStart: string, bEnd: string) => aStart < bEnd && bStart < aEnd;

/** "18:30" as "6:30 PM". */
export function formatClock(clock: string): string {
  const hour = Number(clock.slice(0, 2));
  return `${hour % 12 === 0 ? 12 : hour % 12}:${clock.slice(3, 5)} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** "2026-12-30" as "December 30, 2026". */
export const formatDay = (date: string) => new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
