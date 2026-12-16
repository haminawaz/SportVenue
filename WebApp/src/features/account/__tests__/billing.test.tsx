import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';

import { createQueryClient } from '@/api/queryClient';
import type { Subscription } from '@/domain/types';

import { BillingScreen } from '../screens/BillingScreen';

const { apiRequest } = vi.hoisted(() => ({ apiRequest: vi.fn() }));
vi.mock('@/api/client', async (original) => ({ ...(await original<object>()), apiRequest }));
vi.mock('../components/SettingsLayout', () => ({ SettingsLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

const terms: Subscription = { plan: 'Club', status: 'TRIALING', currency: 'USD', interval: 'MONTH', courtsLimit: 6, courtsUsed: 2, invoices: [] };
const show = () =>
  render(
    <QueryClientProvider client={createQueryClient()}>
      <BillingScreen />
    </QueryClientProvider>,
  );

describe('billing', () => {
  beforeEach(() => apiRequest.mockReset());

  test('shows the plan, price and limit the API sends', async () => {
    apiRequest.mockResolvedValue({ ...terms, price: 120, renewsOn: '2027-01-14' });
    show();
    expect(await screen.findByRole('heading', { name: 'Club' })).toBeInTheDocument();
    expect(screen.getByText(/\$120.* per month · renews/)).toBeInTheDocument();
    expect(screen.getByText('2 of 6')).toBeInTheDocument();
  });

  test('says so when the price is not confirmed, instead of showing one', async () => {
    apiRequest.mockResolvedValue(terms);
    show();
    expect(await screen.findByText('The price of this plan is not confirmed yet. You are not being charged.')).toBeInTheDocument();
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument();
  });
});
