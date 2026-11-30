import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { HELP_TOPICS } from '../helpTopics';

const src = (path: string) => readFileSync(join(process.cwd(), 'src', path), 'utf8');

/**
 * Every button, tab and option an answer names, and the file that shows it.
 * When a label changes in the app this fails, so the help never sends an owner
 * looking for a button that is no longer there.
 */
const NAMED: [string, string][] = [
  ['New booking', 'app-shell/AppShell.tsx'],
  ['New booking', 'features/bookings/screens/BookingsScreen.tsx'],
  ['Day schedule', 'features/bookings/screens/BookingsScreen.tsx'],
  ['Discount and notes', 'features/bookings/screens/BookingFormScreen.tsx'],
  ['Create booking', 'features/bookings/screens/BookingFormScreen.tsx'],
  ['Outstanding', 'features/payments/screens/PaymentsScreen.tsx'],
  ['Record', 'features/payments/screens/PaymentsScreen.tsx'],
  ['Oldest first', 'features/payments/screens/PaymentsScreen.tsx'],
  ['Largest first', 'features/payments/screens/PaymentsScreen.tsx'],
  ['Full balance', 'features/payments/screens/RecordPaymentScreen.tsx'],
  ['Part payment', 'features/payments/screens/RecordPaymentScreen.tsx'],
  ['Record payment', 'features/payments/screens/RecordPaymentScreen.tsx'],
  ["label: 'Cash'", 'domain/labels.ts'],
  ["label: 'Card'", 'domain/labels.ts'],
  ["label: 'Bank transfer'", 'domain/labels.ts'],
  ["label: 'Mobile wallet'", 'domain/labels.ts'],
  ['Owes money', 'features/customers/screens/CustomersScreen.tsx'],
  ['More booking actions', 'features/bookings/screens/BookingDetailScreen.tsx'],
  ['Send payment reminder', 'features/bookings/screens/BookingDetailScreen.tsx'],
  ['Cancel booking', 'features/bookings/screens/BookingDetailScreen.tsx'],
  ['Reschedule', 'features/bookings/screens/BookingDetailScreen.tsx'],
  ['Edit court', 'features/courts/screens/CourtDetailScreen.tsx'],
  ['Base hourly rate', 'features/courts/screens/CourtFormScreen.tsx'],
  ['Add a rate', 'features/pricing/screens/PricingScreen.tsx'],
  ['From', 'features/pricing/screens/PricingRuleScreen.tsx'],
  ['Until', 'features/pricing/screens/PricingRuleScreen.tsx'],
  ['Hourly rate', 'features/pricing/screens/PricingRuleScreen.tsx'],
  ['Create a discount', 'features/pricing/screens/PricingScreen.tsx'],
  ['Discount type', 'features/pricing/screens/DiscountScreens.tsx'],
  ['Percentage', 'features/pricing/screens/DiscountScreens.tsx'],
  ['Fixed amount', 'features/pricing/screens/DiscountScreens.tsx'],
  ['Maximum uses', 'features/pricing/screens/DiscountScreens.tsx'],
  ['Manage', 'features/courts/screens/CourtDetailScreen.tsx'],
  ['Start maintenance', 'features/courts/screens/CourtDetailScreen.tsx'],
  ['Set active', 'features/courts/screens/CourtDetailScreen.tsx'],
  ['Deactivate', 'features/courts/screens/CourtDetailScreen.tsx'],
  ['Add customer', 'features/customers/screens/CustomersScreen.tsx'],
  ['Full name', 'features/customers/screens/CustomerFormScreen.tsx'],
  ['Phone', 'features/customers/screens/CustomerFormScreen.tsx'],
  ['Plays every week', 'features/customers/screens/CustomerFormScreen.tsx'],
  ['Usual court', 'features/customers/screens/CustomerFormScreen.tsx'],
  ['Add customer', 'features/customers/screens/CustomerFormScreen.tsx'],
  ['Custom range', 'features/dashboard/components/DateRangeSelector.tsx'],
  ['Booked share of open hours', 'features/dashboard/components/AnalyticsReport.tsx'],
  ['Booked ahead', 'features/dashboard/components/Charts.tsx'],
];

describe('help topics', () => {
  it('are complete and distinct', () => {
    expect(HELP_TOPICS.length).toBe(9);
    expect(new Set(HELP_TOPICS.map((t) => t.id)).size).toBe(HELP_TOPICS.length);
    for (const t of HELP_TOPICS) {
      expect(t.question).toMatch(/\?$/);
      expect(t.steps.length).toBeGreaterThan(1);
      expect(t.link.href).toMatch(/^\//);
      expect(t.link.label.length).toBeGreaterThan(0);
    }
  });

  it.each(NAMED)('names "%s", which %s still shows', (label, file) => {
    expect(src(file)).toContain(label);
  });
});
