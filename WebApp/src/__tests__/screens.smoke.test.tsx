/**
 * Renders every screen against the development mock server, signed in as the
 * seeded owner, to prove each one loads its data and reaches a ready state.
 */
import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_USE_MOCKS = '1';
});

const nav = vi.hoisted(() => {
  const router = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() };
  return { router, params: {} as Record<string, string>, search: new URLSearchParams(), pathname: '/' };
});
vi.mock('next/navigation', () => ({
  useRouter: () => nav.router,
  useParams: () => nav.params,
  useSearchParams: () => nav.search,
  usePathname: () => nav.pathname,
}));

import { AppShell } from '@/app-shell/AppShell';
import { BillingScreen } from '@/features/account/screens/BillingScreen';
import { MoreScreen } from '@/features/account/screens/MoreScreen';
import { NotificationPreferencesScreen, ProfileScreen, SettingsScreen } from '@/features/account/screens/SettingsScreens';
import { BookingDetailScreen } from '@/features/bookings/screens/BookingDetailScreen';
import { BookingEditScreen } from '@/features/bookings/screens/BookingEditScreen';
import { BookingFormScreen } from '@/features/bookings/screens/BookingFormScreen';
import { BookingsScreen } from '@/features/bookings/screens/BookingsScreen';
import { RescheduleScreen } from '@/features/bookings/screens/RescheduleScreen';
import { CourtCalendarScreen } from '@/features/courts/screens/CourtCalendarScreen';
import { CourtDetailScreen } from '@/features/courts/screens/CourtDetailScreen';
import { CourtFormScreen } from '@/features/courts/screens/CourtFormScreen';
import { CourtsScreen } from '@/features/courts/screens/CourtsScreen';
import { CustomerDetailScreen } from '@/features/customers/screens/CustomerDetailScreen';
import { CustomerFormScreen } from '@/features/customers/screens/CustomerFormScreen';
import { CustomerBookingsScreen, CustomerPaymentsScreen } from '@/features/customers/screens/CustomerHistoryScreens';
import { CustomersScreen } from '@/features/customers/screens/CustomersScreen';
import { FacilityDashboardScreen } from '@/features/dashboard/FacilityDashboardScreen';
import { BusinessHoursScreen, FacilityEditScreen, FacilityScreen, FacilitySettingsScreen } from '@/features/facility/screens/FacilityScreens';
import { LandingScreen } from '@/features/marketing/screens/LandingScreen';
import { ForgotPasswordScreen } from '@/features/marketing/screens/ForgotPasswordScreen';
import { RequestDemoScreen } from '@/features/marketing/screens/RequestDemoScreen';
import { ResetPasswordScreen } from '@/features/marketing/screens/ResetPasswordScreen';
import { SignInScreen } from '@/features/marketing/screens/SignInScreen';
import { VerifyEmailScreen } from '@/features/marketing/screens/VerifyEmailScreen';
import { NotificationDetailScreen, NotificationsScreen } from '@/features/notifications/screens/NotificationScreens';
import { OpportunitiesScreen } from '@/features/opportunities/screens/OpportunitiesScreen';
import { OpportunityDetailScreen } from '@/features/opportunities/screens/OpportunityDetailScreen';
import { PaymentDetailScreen } from '@/features/payments/screens/PaymentDetailScreen';
import { PaymentsScreen } from '@/features/payments/screens/PaymentsScreen';
import { RecordPaymentScreen } from '@/features/payments/screens/RecordPaymentScreen';
import { DiscountDetailScreen, DiscountFormScreen, PricingHistoryScreen } from '@/features/pricing/screens/DiscountScreens';
import { PricingRuleScreen } from '@/features/pricing/screens/PricingRuleScreen';
import { PricingScreen } from '@/features/pricing/screens/PricingScreen';
import { CookieConsentProvider } from '@/features/legal/CookieConsent';
import { addDays, daysBetween, startOfWeek, todayIn } from '@/lib/datetime';
import { useAuth } from '@/session/SessionProvider';
import { SessionProvider } from '@/session/SessionProvider';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { ToastProvider } from '@/ui/Toast';
import { handleMockRequest } from '@/dev/mockServer';
import { resetAuthStore } from '@/dev/mockServer/authStore';
import type { BookingDetail, Page, Booking, OutstandingBalance, Payment } from '@/domain/types';

const TOKEN = 'mock.user_john.1';
const SLOW = { timeout: 15_000 };

function Ready({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  return status === 'signedIn' ? <>{children}</> : <span>auth:{status}</span>;
}

function Providers({ children, signedIn = true }: { children: ReactNode; signedIn?: boolean }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  return (
    <QueryClientProvider client={client}>
      <ThemeProvider scheme="light">
        <ToastProvider>
          <SessionProvider>
            <CookieConsentProvider>{signedIn ? <Ready>{children}</Ready> : children}</CookieConsentProvider>
          </SessionProvider>
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

function show(ui: ReactNode, { params = {}, search = '', signedIn = true }: { params?: Record<string, string>; search?: string; signedIn?: boolean } = {}) {
  nav.params = params;
  nav.search = new URLSearchParams(search);
  if (signedIn) window.sessionStorage.setItem('sportvenue.accessToken', TOKEN);
  else window.sessionStorage.clear();
  return render(<Providers signedIn={signedIn}>{ui}</Providers>);
}

const api = <T,>(path: string, query: Record<string, unknown> = {}) => handleMockRequest({ method: 'GET', path, query, body: undefined, token: TOKEN }) as Promise<T>;

/** No screen may end in an error state. */
function expectNoErrors() {
  expect(screen.queryByText(/^Couldn't load|^Unable to load|^Not found$|^Something went wrong$/)).not.toBeInTheDocument();
}

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
});

describe('signed-out screens', () => {
  test('landing page', () => {
    show(<LandingScreen />, { signedIn: false });
    expect(screen.getByRole('heading', { level: 1, name: /The back office for your sports facility/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'One app for the courts, the counter and the books.' })).toBeInTheDocument();
  });

  test('log in with the seeded owner signs in', async () => {
    const user = userEvent.setup();
    show(<SignInScreen />, { signedIn: false });
    await user.click(screen.getByRole('button', { name: 'Seeded facility: fill in the owner account with sample data' }));
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    await waitFor(() => expect(window.sessionStorage.getItem('sportvenue.accessToken')).toMatch(/^mock\.user_john\./), SLOW);
  });

  test('log in welcomes the owner on the login screen before the dashboard opens', async () => {
    const user = userEvent.setup();
    show(<SignInScreen />, { signedIn: false });
    await user.click(screen.getByRole('button', { name: 'Seeded facility: fill in the owner account with sample data' }));
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('Welcome back, John!', undefined, SLOW)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Taking you to your dashboard');
    expect(screen.getByRole('button', { name: 'Log in' })).toBeDisabled();
  });

  test('log in shows the server message for a wrong password', async () => {
    const user = userEvent.setup();
    show(<SignInScreen />, { signedIn: false });
    await user.type(screen.getByLabelText('Email'), 'john@baselinepadel.example');
    await user.type(screen.getByLabelText('Password'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('Email or password is incorrect.', undefined, SLOW)).toBeInTheDocument();
  });

  test('request demo validates, then sends', async () => {
    const user = userEvent.setup();
    show(<RequestDemoScreen />, { signedIn: false, search: 'intent=demo' });
    expect(screen.getAllByRole('heading', { name: 'Book a demo' }).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Request demo' }));
    expect(await screen.findByText('Enter your name.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Your name'), 'Mark Stevens');
    await user.type(screen.getByLabelText('Phone'), '+1 (512) 555-0199');
    await user.type(screen.getByLabelText('Email'), 'mark@smashclub.example');
    await user.type(screen.getByLabelText('Facility name'), 'Smash Club');
    await user.type(screen.getByLabelText('City'), 'Austin');
    await user.click(screen.getByRole('button', { name: 'Request demo' }));
    expect(await screen.findByText('Thanks, Mark.', undefined, SLOW)).toBeInTheDocument();
  });

  test('forgot password sends the link, then the reset sets a new password that logs in', async () => {
    const user = userEvent.setup();
    const r = show(<ForgotPasswordScreen />, { signedIn: false, search: 'email=john@baselinepadel.example' });
    expect(screen.getByLabelText('Email')).toHaveValue('john@baselinepadel.example');
    await user.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect((await screen.findAllByRole('heading', { name: 'Check your email' }, SLOW)).length).toBeGreaterThan(0);
    const demoLink = screen.getByRole('link', { name: 'Open the reset link' });
    const token = new URL(demoLink.getAttribute('href')!, 'http://x').searchParams.get('token')!;
    r.unmount();

    show(<ResetPasswordScreen />, { signedIn: false, search: `token=${token}` });
    expect((await screen.findAllByText(/For the account j\*\*\*@baselinepadel\.example/, undefined, SLOW)).length).toBeGreaterThan(0);
    await user.type(screen.getByLabelText('New password'), 'short');
    await user.click(screen.getByRole('button', { name: 'Set new password' }));
    expect(await screen.findByText('Use at least 8 characters.')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('New password'));
    await user.type(screen.getByLabelText('New password'), 'newcourts42');
    await user.type(screen.getByLabelText('Confirm new password'), 'newcourts42');
    await user.click(screen.getByRole('button', { name: 'Set new password' }));
    expect((await screen.findAllByRole('heading', { name: 'Password updated' }, SLOW)).length).toBeGreaterThan(0);

    const ok = (await handleMockRequest({ method: 'POST', path: '/api/auth/sign-in', query: {}, body: { email: 'john@baselinepadel.example', password: 'newcourts42' }, token: null })) as { accessToken: string };
    expect(ok.accessToken).toMatch(/^mock\.user_john\./);
    resetAuthStore();
  });

  test('a reset link that is not valid offers a new one', async () => {
    show(<ResetPasswordScreen />, { signedIn: false, search: 'token=made-up' });
    expect((await screen.findAllByRole('heading', { name: 'This link is not valid' }, SLOW)).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'Request a new link' })).toHaveAttribute('href', '/forgot-password');
  });

  test('a reset page without a token explains instead of showing the form', () => {
    show(<ResetPasswordScreen />, { signedIn: false });
    expect(screen.getAllByRole('heading', { name: 'This link is not valid' }).length).toBeGreaterThan(0);
    expect(screen.queryByLabelText('New password')).not.toBeInTheDocument();
  });

  test('confirming an email waits for a press, then explains a link that is not valid', async () => {
    const user = userEvent.setup();
    show(<VerifyEmailScreen />, { signedIn: false, search: 'token=made-up' });
    expect(screen.getAllByRole('heading', { name: 'Confirm your email' }).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Confirm my email' }));
    expect((await screen.findAllByRole('heading', { name: 'This link is not valid' }, SLOW)).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/sign-in');
  });
});

describe('app shell', () => {
  test('the navigation moves to the top bar and back, and the choice is remembered', async () => {
    const user = userEvent.setup();
    window.localStorage.removeItem('sportvenue.navLayout');
    show(
      <AppShell>
        <p>Page</p>
      </AppShell>,
    );
    await user.click(await screen.findByRole('button', { name: 'Move navigation to the top' }, SLOW));
    expect(window.localStorage.getItem('sportvenue.navLayout')).toBe('top');
    // The sidebar is gone; the main links now sit in the top bar.
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(nav.closest('header')).not.toBeNull();
    expect(within(nav).getByRole('link', { name: 'Bookings' })).toHaveAttribute('href', '/bookings');
    expect(within(nav).getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page');

    await user.click(screen.getByRole('button', { name: 'Move navigation to the side' }));
    expect(window.localStorage.getItem('sportvenue.navLayout')).toBe('side');
    expect(screen.getByRole('navigation', { name: 'Main' }).closest('header')).toBeNull();
  });
});

describe('tab screens', () => {
  test('home dashboard', async () => {
    show(<FacilityDashboardScreen />);
    expect(await screen.findByRole('heading', { name: 'Peak and off-peak hours' }, SLOW)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Revenue by court' })).toBeInTheDocument();
    expect(screen.getByText('Baseline Padel Club')).toBeInTheDocument();
    // Opens on this week, charted Monday to Sunday: one booked-ahead bar per day still to come.
    const today = todayIn('America/Chicago');
    const sunday = addDays(startOfWeek(today), 6);
    expect(screen.queryAllByRole('button', { name: /booked ahead$|: Nothing booked yet$/ })).toHaveLength(daysBetween(today, sunday));
    if (sunday > today) expect(screen.getByText(/^Total so far/)).toBeInTheDocument();
    expectNoErrors();
  });

  test('bookings list and day schedule', async () => {
    const user = userEvent.setup();
    show(<BookingsScreen />);
    expect(await screen.findByText(/^Showing \d+ of \d+/, undefined, SLOW)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Day schedule' }));
    expect(await screen.findByRole('list', { name: 'Court 1 schedule' }, SLOW)).toBeInTheDocument();
    expectNoErrors();
  });

  test('payments: outstanding and received', async () => {
    const user = userEvent.setup();
    show(<PaymentsScreen />);
    expect(await screen.findByText('Owed to you', undefined, SLOW)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Received' }));
    expect(await screen.findByText(/^Showing \d+ of \d+/, undefined, SLOW)).toBeInTheDocument();
    expectNoErrors();
  });

  test('customers', async () => {
    show(<CustomersScreen />);
    expect(await screen.findByText('James Carter', undefined, SLOW)).toBeInTheDocument();
    expectNoErrors();
  });

  test('more', async () => {
    show(<MoreScreen />);
    expect(await screen.findByText(/John Miller · Owner, Baseline Padel Club/, undefined, SLOW)).toBeInTheDocument();
  });
});

describe('bookings', () => {
  let booking: Booking;
  beforeAll(async () => {
    const page = await api<Page<Booking>>('/api/bookings', { status: 'CONFIRMED', order: 'asc', from: '2000-01-01' });
    booking = page.items.find((b) => b.paymentStatus !== 'PAID') ?? page.items[0];
  });

  test('detail', async () => {
    show(<BookingDetailScreen />, { params: { id: booking.id } });
    expect(await screen.findByText('History', undefined, SLOW)).toBeInTheDocument();
    expect(screen.getAllByText(booking.customerName).length).toBeGreaterThan(0);
    expectNoErrors();
  });

  test('edit', async () => {
    show(<BookingEditScreen />, { params: { id: booking.id } });
    expect(await screen.findByRole('button', { name: 'Save changes' }, SLOW)).toBeDisabled();
    expectNoErrors();
  });

  test('reschedule', async () => {
    show(<RescheduleScreen />, { params: { id: booking.id } });
    expect(await screen.findByText('Currently', undefined, SLOW)).toBeInTheDocument();
    expectNoErrors();
  });

  test('new booking with a prefilled slot prices it on the server', async () => {
    const tomorrow = new Date(Date.now() + 86_400_000);
    const date = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
    const availability = await api<{ slots: { startAt: string; status: string }[] }>('/api/courts/court_2/availability', { date });
    const free = availability.slots.find((s) => s.status === 'FREE');
    show(<BookingFormScreen />, { search: free ? `courtId=court_2&date=${date}&startAt=${free.startAt}` : '' });
    expect(await screen.findByText('Court and time', undefined, SLOW)).toBeInTheDocument();
    if (free) expect(await screen.findByText('Total', undefined, SLOW)).toBeInTheDocument();
    expectNoErrors();
  });
});

describe('courts', () => {
  test('list', async () => {
    show(<CourtsScreen />);
    expect(await screen.findByRole('link', { name: /^Court 1, Padel/ }, SLOW)).toBeInTheDocument();
    expectNoErrors();
  });

  test('detail', async () => {
    show(<CourtDetailScreen />, { params: { id: 'court_1' } });
    expect(await screen.findByText('Revenue, last 30 days', undefined, SLOW)).toBeInTheDocument();
    expectNoErrors();
  });

  test('calendar', async () => {
    show(<CourtCalendarScreen />, { params: { id: 'court_1' } });
    expect(await screen.findByText(/open slots? on this day|Fully booked on this day/, undefined, SLOW)).toBeInTheDocument();
    expectNoErrors();
  });

  test('add and edit forms', async () => {
    const { unmount } = show(<CourtFormScreen />);
    expect(await screen.findByRole('button', { name: 'Add court' }, SLOW)).toBeInTheDocument();
    unmount();
    show(<CourtFormScreen />, { params: { id: 'court_1' } });
    expect(await screen.findByDisplayValue('Court 1', undefined, SLOW)).toBeInTheDocument();
  });
});

describe('customers', () => {
  test('detail, with adding a note', async () => {
    const user = userEvent.setup();
    show(<CustomerDetailScreen />, { params: { id: 'cust_1' } });
    expect(await screen.findByRole('heading', { name: 'James Carter' }, SLOW)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Add a note'), 'Smoke test note');
    await user.click(screen.getByRole('button', { name: 'Save note' }));
    expect(await screen.findByText('Smoke test note', undefined, SLOW)).toBeInTheDocument();
    expectNoErrors();
  });

  test('edit form', async () => {
    show(<CustomerFormScreen />, { params: { id: 'cust_1' } });
    expect(await screen.findByDisplayValue('James Carter', undefined, SLOW)).toBeInTheDocument();
  });

  test('bookings and payments history', async () => {
    const { unmount } = show(<CustomerBookingsScreen />, { params: { id: 'cust_1' } });
    expect(await screen.findByText(/^Showing \d+ of \d+/, undefined, SLOW)).toBeInTheDocument();
    unmount();
    show(<CustomerPaymentsScreen />, { params: { id: 'cust_1' } });
    expect(await screen.findByText('Total paid', undefined, SLOW)).toBeInTheDocument();
    expectNoErrors();
  });
});

describe('payments', () => {
  test('detail', async () => {
    const page = await api<Page<Payment>>('/api/payments');
    show(<PaymentDetailScreen />, { params: { id: page.items[0].id } });
    expect(await screen.findByText(`Booking ${page.items[0].bookingReference}`, undefined, SLOW)).toBeInTheDocument();
    expectNoErrors();
  });

  test('record a part payment', async () => {
    const user = userEvent.setup();
    const owed = await api<Page<OutstandingBalance>>('/api/payments/outstanding');
    const target = owed.items[0];
    show(<RecordPaymentScreen />, { search: `bookingId=${target.id}` });
    const amount = await screen.findByLabelText('Amount received', undefined, SLOW);
    await user.clear(amount);
    await user.type(amount, '1');
    await user.click(screen.getByRole('button', { name: 'Record payment' }));
    // Opened straight on this screen, so Back has no in-app history and returns to the booking.
    await waitFor(() => expect(nav.router.replace).toHaveBeenCalledWith(`/booking/${target.id}`), SLOW);
    const after = await api<BookingDetail>(`/api/bookings/${target.id}`);
    expect(after.paid).toBe(target.paid + 1);
  });
});

describe('pricing', () => {
  test('overview', async () => {
    show(<PricingScreen />);
    expect((await screen.findAllByText('Evening peak', undefined, SLOW)).length).toBe(2);
    expect(await screen.findByText('Student rate', undefined, SLOW)).toBeInTheDocument();
    expectNoErrors();
  });

  test('rule, discount, discount form and history', async () => {
    let r = show(<PricingRuleScreen />, { params: { id: 'rule_1' } });
    expect(await screen.findByDisplayValue('Evening peak', undefined, SLOW)).toBeInTheDocument();
    r.unmount();
    r = show(<DiscountDetailScreen />, { params: { id: 'disc_2' } });
    expect(await screen.findByText('Code STUDENT10', undefined, SLOW)).toBeInTheDocument();
    r.unmount();
    r = show(<DiscountFormScreen />, { search: 'courtId=court_2&value=15&kind=PERCENT&weekdays=1,2,3,4,5&startTime=13:00&endTime=17:00&name=Court 2 off-peak&opportunityId=opp_1' });
    expect(await screen.findByDisplayValue('Court 2 off-peak', undefined, SLOW)).toBeInTheDocument();
    expect(screen.getByText(/Pre-filled from a revenue opportunity/)).toBeInTheDocument();
    r.unmount();
    show(<PricingHistoryScreen />);
    expect(await screen.findByText('League night', undefined, SLOW)).toBeInTheDocument();
    expectNoErrors();
  });
});

describe('facility and account', () => {
  test('facility profile, edit, hours and settings', async () => {
    let r = show(<FacilityScreen />);
    expect(await screen.findByRole('heading', { name: 'Business hours' }, SLOW)).toBeInTheDocument();
    r.unmount();
    r = show(<FacilityEditScreen />);
    expect(await screen.findByDisplayValue('Baseline Padel Club', undefined, SLOW)).toBeInTheDocument();
    r.unmount();
    r = show(<BusinessHoursScreen />);
    expect(await screen.findByRole('button', { name: 'Copy Monday to weekdays' }, SLOW)).toBeInTheDocument();
    r.unmount();
    show(<FacilitySettingsScreen />);
    expect(await screen.findByText('Default slot length', undefined, SLOW)).toBeInTheDocument();
    expectNoErrors();
  });

  test('settings, profile, notification preferences and billing', async () => {
    const user = userEvent.setup();
    let r = show(<SettingsScreen />);
    await user.click(await screen.findByRole('radio', { name: 'Dark' }, SLOW));
    expect(window.localStorage.getItem('sportvenue.appearance')).toBe('dark');
    r.unmount();
    r = show(<ProfileScreen />);
    expect(await screen.findByDisplayValue('John', undefined, SLOW)).toBeInTheDocument();
    r.unmount();
    r = show(<NotificationPreferencesScreen />);
    const push = await screen.findByRole('switch', { name: 'Push notifications' }, SLOW);
    expect(push).toHaveAttribute('aria-checked', 'true');
    await user.click(push);
    expect(await screen.findByText('Saved', undefined, SLOW)).toBeInTheDocument();
    r.unmount();
    show(<BillingScreen />);
    expect(await screen.findByRole('heading', { name: 'Growth' }, SLOW)).toBeInTheDocument();
    expectNoErrors();
  });
});

describe('insights', () => {
  test('notifications list and detail', async () => {
    const r = show(<NotificationsScreen />);
    expect(await screen.findByText('Squash Court is in maintenance', undefined, SLOW)).toBeInTheDocument();
    r.unmount();
    show(<NotificationDetailScreen />, { params: { id: 'ntf_4' } });
    expect(await screen.findByRole('button', { name: 'Open court' }, SLOW)).toBeInTheDocument();
    expectNoErrors();
  });

  test('opportunities list and detail', async () => {
    const r = show(<OpportunitiesScreen />);
    expect(await screen.findByText('Court 2 is quiet on weekday afternoons', undefined, SLOW)).toBeInTheDocument();
    r.unmount();
    show(<OpportunityDetailScreen />, { params: { id: 'opp_1' } });
    expect(await screen.findByRole('button', { name: 'Create this discount' }, SLOW)).toBeInTheDocument();
    expectNoErrors();
  });

});
