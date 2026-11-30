import { routes, type Href } from '@/navigation/routes';

/**
 * The questions the help assistant answers. Every step names a real button,
 * tab or screen in this app; keep them in step when those labels change.
 */
export type HelpTopic = {
  id: string;
  question: string;
  intro?: string;
  steps: string[];
  /** The screen the answer is about. */
  link: { label: string; href: Href };
};

export const HELP_TOPICS: HelpTopic[] = [
  {
    id: 'add-booking',
    question: 'How do I add a booking?',
    intro: 'Two ways in, one form.',
    steps: [
      'Click New booking in the top bar or on the Bookings page.',
      'Or open Bookings, switch to Day schedule and click a free slot: the court and time are filled in for you.',
      'Choose the customer, then the court and time. Add a discount or notes if you need to.',
      'The price is worked out for you. Click Create booking.',
    ],
    link: { label: 'New booking', href: routes.bookingNew() },
  },
  {
    id: 'record-payment',
    question: 'How do I record a payment?',
    steps: [
      'Open Payments. The Outstanding tab lists every booking that is still owed.',
      'Click Record on the booking.',
      'Choose Full balance or Part payment, check the amount, and pick how they paid: Cash, Card, Bank transfer or Mobile wallet.',
      'Click Record payment. You can also do this from the booking itself.',
    ],
    link: { label: 'Open Payments', href: routes.payments('outstanding') },
  },
  {
    id: 'who-owes',
    question: 'How do I see who owes me money?',
    steps: [
      'Payments, Outstanding tab: every unpaid booking. Sort it by Oldest first or Largest first.',
      'Customers, Owes money tab: each customer with an open balance.',
      'To nudge someone, open the booking, click More booking actions and choose Send payment reminder.',
    ],
    link: { label: 'Open Payments', href: routes.payments('outstanding') },
  },
  {
    id: 'peak-prices',
    question: 'How do I set peak and off-peak prices?',
    intro: 'Customers pay the base rate unless a time-based rate applies.',
    steps: [
      "Each court has a base hourly rate. Change it with Edit court on the court's page.",
      'For evenings, weekends or quiet mornings, open Pricing and click Add a rate.',
      'Pick the court, the days, the From and Until times, and the hourly rate.',
      'Bookings in that window are priced at this rate instead of the base rate.',
    ],
    link: { label: 'Open Pricing', href: routes.pricing() },
  },
  {
    id: 'discount',
    question: 'How do I create a discount code?',
    steps: [
      'Open Pricing and click Create a discount.',
      'Name it and choose the discount type: Percentage or Fixed amount.',
      'Add a Code if customers should quote one, or leave it empty.',
      'If you like, limit it to some courts, to certain times, or to a maximum number of uses.',
      'When you book, pick it under Discount and notes.',
    ],
    link: { label: 'Create a discount', href: routes.discountNew() },
  },
  {
    id: 'maintenance',
    question: 'How do I put a court into maintenance?',
    steps: [
      'Open Courts and select the court.',
      'Click Manage and choose Start maintenance. New bookings pause on that court.',
      'When it is ready, choose Set active from the same menu.',
      'Deactivate in the same menu hides a court from booking but keeps its history.',
    ],
    link: { label: 'Open Courts', href: routes.courts },
  },
  {
    id: 'reschedule-cancel',
    question: 'How do I reschedule or cancel a booking?',
    steps: [
      'Open the booking from Bookings or the Day schedule.',
      'Click Reschedule and choose where to move it.',
      'To cancel, click More booking actions and choose Cancel booking.',
    ],
    link: { label: 'Open Bookings', href: routes.bookings },
  },
  {
    id: 'add-customer',
    question: 'How do I add a customer?',
    steps: [
      'Open Customers and click Add customer.',
      'Enter their Full name and Phone. Email is optional.',
      'If they play every week, switch on Plays every week and choose their usual court, day, time and length.',
      'Click Add customer to save.',
    ],
    link: { label: 'Add a customer', href: routes.customerNew() },
  },
  {
    id: 'dashboard',
    question: 'What do the dashboard numbers mean?',
    steps: [
      'Revenue, Bookings, Utilization and Average booking cover the period you pick: Today, This week, This month, This quarter, This year or a Custom range.',
      'Utilization is the booked share of your open court hours.',
      'The small percentage under a number compares it with the period before, for example the same days last week.',
      'In the charts, hatched bars are booked ahead and not played yet.',
    ],
    link: { label: 'Open the dashboard', href: routes.home },
  },
];
