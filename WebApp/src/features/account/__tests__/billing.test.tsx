/** The plan page and the notice above every page: with a plan, near the end of a trial, after it, and without a plan. */
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { ApiError } from '@/api/client';
import { toUserFacingError } from '@/api/errors';
import { createQueryClient } from '@/api/queryClient';
import type { PlanOffer, Subscription } from '@/domain/types';
import { ToastProvider } from '@/ui/Toast';

import { PlanBanner } from '../components/PlanBanner';
import { BillingScreen } from '../screens/BillingScreen';

const { apiRequest, apiDownload, nav } = vi.hoisted(() => ({ apiRequest: vi.fn(), apiDownload: vi.fn(), nav: { path: '/bookings' } }));
vi.mock('@/api/client', async (original) => ({ ...(await original<object>()), apiRequest, apiDownload }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }), usePathname: () => nav.path, useSearchParams: () => new URLSearchParams() }));
vi.mock('@/session/SessionProvider', () => {
  const session = { facility: { name: 'Riverside Padel', timezone: 'America/Chicago', currency: 'USD' } };
  return { useAuth: () => ({ session }), useSession: () => ({ session }) };
});
vi.mock('../components/SettingsLayout', () => ({ SettingsLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

const trial: Subscription = { plan: 'Club', status: 'TRIALING', ended: false, price: 120, currency: 'USD', interval: 'MONTH', renewsOn: '2027-01-14', trialDaysLeft: 30, courtsLimit: 6, courtsUsed: 2, invoices: [] };
const paid: Subscription = { ...trial, status: 'ACTIVE', trialDaysLeft: undefined, worksUntil: '2027-01-21' };
const offers: PlanOffer[] = [
  { id: 'p1', name: 'Club', price: 120, currency: 'USD', interval: 'MONTH', intervalCount: 1, courtsLimit: 6 },
  { id: 'p2', name: 'Pro', price: 2500, currency: 'USD', interval: 'YEAR', intervalCount: 1, courtsLimit: 20 },
];

/** Answers like the server, which remembers what was asked for. */
function serve(subscription: Subscription, plans = offers) {
  let request = subscription.request;
  apiRequest.mockReset();
  apiRequest.mockImplementation((path: string, options?: { body: { planId?: string } }) => {
    if (path === '/api/billing/plans') return Promise.resolve(plans);
    if (path === '/api/billing/requests') {
      request = { plan: plans.find((p) => p.id === options?.body.planId)?.name, at: '2026-12-16T10:00:00' };
      return Promise.resolve({ plan: request.plan ?? null });
    }
    return Promise.resolve({ ...subscription, request });
  });
}
const show = (ui: React.ReactNode) =>
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  );

describe('billing', () => {
  test('shows the plan, price, limit and end of the trial the API sends', async () => {
    serve(trial);
    show(<BillingScreen />);
    expect(await screen.findByRole('heading', { name: 'Club' })).toBeInTheDocument();
    expect(screen.getByText(/\$120 per month · trial ends/)).toBeInTheDocument();
    expect(screen.getByText('2 of 6')).toBeInTheDocument();
  });

  test('without a plan: no price, no limit, and it says nothing is charged', async () => {
    serve({ status: 'NONE', ended: false, courtsUsed: 2, invoices: [] }, []);
    show(<BillingScreen />);
    expect(await screen.findByRole('heading', { name: 'No plan yet' })).toBeInTheDocument();
    expect(screen.getByText(/nothing is limited, and you are not being charged/)).toBeInTheDocument();
    expect(await screen.findByText('No plans are on offer yet.')).toBeInTheDocument();
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument();
  });

  test('after the trial the owner can ask for a plan, once', async () => {
    serve({ ...trial, ended: true, trialDaysLeft: 0 });
    const user = userEvent.setup();
    show(<BillingScreen />);
    expect(await screen.findByText('Your trial has ended')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Ask to renew Club' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Ask for Pro' }));
    expect(apiRequest).toHaveBeenCalledWith('/api/billing/requests', { method: 'POST', body: { planId: 'p2' } });
    expect(await screen.findByText(/You asked for Pro on .*Nothing has been charged/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'You asked for Pro' })).toBeDisabled();
  });

  test('a price for a quarter, and a plan in its days of grace', async () => {
    serve({ ...paid, price: 300, intervalCount: 3, renewalDaysLeft: -3 });
    show(<BillingScreen />);
    expect(await screen.findByText(/\$300 per 3 months · was due/)).toBeInTheDocument();
    expect(screen.getByText(/Everything works until .*Nothing is charged automatically/)).toBeInTheDocument();
  });

  test('after the end, the data can be downloaded, and a failure says so', async () => {
    serve({ ...paid, ended: true });
    const saved: string[] = [];
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      saved.push(this.download);
    });
    const user = userEvent.setup();
    show(<BillingScreen />);
    apiDownload.mockRejectedValueOnce(new ApiError(429, 'x'));
    await user.click(await screen.findByRole('button', { name: 'Download your data' }));
    expect(await screen.findByText(/Too many requests/)).toBeInTheDocument();
    expect(saved).toEqual([]);
    apiDownload.mockResolvedValueOnce(new Blob(['zip']));
    await user.click(screen.getByRole('button', { name: 'Download your data' }));
    expect(await screen.findByText('Your data is saved')).toBeInTheDocument();
    expect(apiDownload).toHaveBeenCalledWith('/api/export');
    expect(saved).toEqual([expect.stringMatching(/^sportvenue-riverside-padel-\d{4}-\d\d-\d\d\.zip$/)]);
    click.mockRestore();
  });

  test('a plan that is no longer on offer can still be renewed', async () => {
    serve({ ...trial, plan: 'Old club', ended: true });
    const user = userEvent.setup();
    show(<BillingScreen />);
    await user.click(await screen.findByRole('button', { name: 'Ask to renew' }));
    expect(apiRequest).toHaveBeenCalledWith('/api/billing/requests', { method: 'POST', body: {} });
  });
});

describe('the notice above every page', () => {
  test.each([
    ['30 days left', trial, null],
    ['7 days left', { ...trial, trialDaysLeft: 7 }, 'Your trial ends in 7 days'],
    ['1 day left', { ...trial, trialDaysLeft: 1 }, 'Your trial ends in 1 day'],
    ['over', { ...trial, trialDaysLeft: 0, ended: true }, 'Your trial has ended'],
    ['a paid plan', { ...paid, renewalDaysLeft: 20 }, null],
    ['a paid plan, 7 days before', { ...paid, renewalDaysLeft: 7 }, 'Your plan is due for renewal in 7 days'],
    ['a paid plan, on the day', { ...paid, renewalDaysLeft: 0 }, 'Your plan is due for renewal today'],
    ['a paid plan, in the days of grace', { ...paid, renewalDaysLeft: -3 }, /^Your plan was due for renewal on/],
    ['a paid plan that is over', { ...paid, renewalDaysLeft: -8, ended: true }, 'Your plan has ended'],
    ['a cancelled plan that is over', { ...trial, status: 'CANCELLED' as const, trialDaysLeft: undefined, ended: true }, 'Your plan has ended'],
  ])('%s', async (_name, subscription, title) => {
    serve(subscription);
    show(
      <>
        <PlanBanner />
        <BillingScreen />
      </>,
    );
    await screen.findByRole('heading', { name: 'Club' });
    const links = screen.queryAllByRole('link', { name: 'Renew' });
    expect(links).toHaveLength(title ? 1 : 0);
    if (title) expect(screen.getAllByText(title).length).toBeGreaterThan(0);
  });
});

test('a refusal after the trial says why, instead of "no access"', () => {
  const message = 'Your trial has ended, so you cannot add or change this. Your data is safe.';
  expect(toUserFacingError(new ApiError(403, message, 'PLAN_ENDED'), "Couldn't create booking")).toMatchObject({ title: "Couldn't create booking", message });
  expect(toUserFacingError(new ApiError(403, 'x', 'FORBIDDEN'))).toMatchObject({ title: 'No access' });
});
