import { addDays, formatMonthDay, startOfWeek, type CalendarDate } from '@/lib/datetime';
import { routes, type Href } from '@/navigation/routes';

/**
 * The questions the help assistant answers from live data. Each one runs a
 * real API call (see HelpResult.tsx); the ones with `dates` first ask which
 * days to look at.
 */
export type DataTopic = {
  id: string;
  question: string;
  /** Asks for dates first; `future` also offers days ahead (bookings can be upcoming). */
  dates: false | { future: boolean };
  link: { label: string; href: Href };
};

export const DATA_TOPICS: DataTopic[] = [
  { id: 'payments', question: 'Show payment records', dates: { future: false }, link: { label: 'Open Payments', href: routes.payments('history') } },
  { id: 'revenue', question: 'How much did we make?', dates: { future: false }, link: { label: 'Open the dashboard', href: routes.home } },
  { id: 'bookings', question: 'Show bookings', dates: { future: true }, link: { label: 'Open Bookings', href: routes.bookings } },
  { id: 'owed', question: 'Who owes me money right now?', dates: false, link: { label: 'Open Payments', href: routes.payments('outstanding') } },
  { id: 'busy', question: 'How busy were the courts?', dates: { future: false }, link: { label: 'Open the dashboard', href: routes.home } },
  { id: 'cancellations', question: 'Cancellations and no-shows', dates: { future: false }, link: { label: 'Open Bookings', href: routes.bookings } },
  { id: 'top-customers', question: 'Who are my best customers?', dates: { future: false }, link: { label: 'Open Customers', href: routes.customers } },
  { id: 'courts', question: 'Show my courts', dates: false, link: { label: 'Open Courts', href: routes.courts } },
  { id: 'rates', question: 'Show my rates and discounts', dates: false, link: { label: 'Open Pricing', href: routes.pricing() } },
  { id: 'regulars', question: 'Show my regulars', dates: false, link: { label: 'Open Customers', href: routes.customers } },
  { id: 'customer-balances', question: 'Which customers owe money?', dates: false, link: { label: 'Open Customers', href: routes.customers } },
];

/**
 * "Questions About:" — the areas of the app, each with its questions: records
 * to look up (data questions) first, then how to do things (how-to answers).
 * Every question belongs to at least one area.
 */
export type HelpModule = { id: string; label: string; questions: string[] };

export const HELP_MODULES: HelpModule[] = [
  { id: 'payments', label: 'Payments', questions: ['payments', 'owed', 'revenue', 'record-payment', 'who-owes', 'dashboard'] },
  { id: 'bookings', label: 'Bookings', questions: ['bookings', 'cancellations', 'add-booking', 'reschedule-cancel'] },
  { id: 'courts', label: 'Courts', questions: ['courts', 'busy', 'maintenance'] },
  { id: 'pricing', label: 'Pricing', questions: ['rates', 'peak-prices', 'discount'] },
  { id: 'customers', label: 'Customers', questions: ['regulars', 'customer-balances', 'top-customers', 'add-customer'] },
];

export const dataTopic = (id: string) => DATA_TOPICS.find((t) => t.id === id);

/** Whether a question's date picker also offers days ahead. */
export const allowsFuture = (id: string) => {
  const d = dataTopic(id)?.dates;
  return !!d && d.future;
};

export type DayRange = { startDate: CalendarDate; endDate: CalendarDate; label: string };

/** "Nov 3" or "Nov 3 - Nov 9". */
export const spanLabel = (startDate: CalendarDate, endDate: CalendarDate) =>
  startDate === endDate ? formatMonthDay(startDate) : `${formatMonthDay(startDate)} - ${formatMonthDay(endDate)}`;

const range = (name: string, startDate: CalendarDate, endDate: CalendarDate): DayRange => ({ startDate, endDate, label: `${name} · ${spanLabel(startDate, endDate)}` });

/** The quick picks, in the facility's calendar (weeks start on Monday). */
export function datePresets(today: CalendarDate, future: boolean): DayRange[] {
  const monday = startOfWeek(today);
  const firstOfMonth = `${today.slice(0, 8)}01`;
  const lastMonthEnd = addDays(firstOfMonth, -1);
  const past = [
    range('Today', today, today),
    range('Yesterday', addDays(today, -1), addDays(today, -1)),
    range('This week', monday, today),
    range('Last week', addDays(monday, -7), addDays(monday, -1)),
    range('This month', firstOfMonth, today),
    range('Last month', `${lastMonthEnd.slice(0, 8)}01`, lastMonthEnd),
  ];
  if (!future) return past;
  return [range('Today', today, today), range('Tomorrow', addDays(today, 1), addDays(today, 1)), range('Next 7 days', today, addDays(today, 6)), ...past.slice(1)];
}
