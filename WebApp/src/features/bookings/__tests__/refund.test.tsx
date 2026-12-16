/** A booking that costs less than was paid for it: what the owner sees, and recording that the money was given back. */
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { createQueryClient } from '@/api/queryClient';
import type { BookingDetail } from '@/domain/types';
import { ToastProvider } from '@/ui/Toast';

import { BookingDetailScreen } from '../screens/BookingDetailScreen';

const { apiRequest } = vi.hoisted(() => ({ apiRequest: vi.fn() }));
vi.mock('@/api/client', async (original) => ({ ...(await original<object>()), apiRequest }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }), usePathname: () => '/booking/b1', useParams: () => ({ id: 'b1' }), useSearchParams: () => new URLSearchParams() }));
vi.mock('@/session/SessionProvider', () => ({ useAuth: () => ({ session: { user: { firstName: 'Maria', lastName: 'Lopez' }, facility: { timezone: 'America/Chicago', currency: 'USD' } } }) }));

const moved: BookingDetail = {
  ...{ id: 'b1', reference: 'RP-1001', courtId: 'c1', courtName: 'Court 2', customerId: 'u1', customerName: 'James Carter', customerPhone: '+1 512 555 0110' },
  ...{ startAt: '2030-01-10T10:00:00', endAt: '2030-01-10T11:00:00', status: 'CONFIRMED', createdAt: '2029-12-01T10:00:00', price: 80, discountAmount: 0, total: 80 },
  ...{ paid: 100, refunded: 0, credited: 0, refundDue: 20, outstanding: 0, paymentStatus: 'REFUND_DUE', customerCredit: 0 },
  history: [],
  payments: [{ id: 'p1', bookingId: 'b1', bookingReference: 'RP-1001', customerId: 'u1', customerName: 'James Carter', amount: 100, method: 'CARD', receivedAt: '2029-12-02T10:00:00', recordedBy: 'Maria Lopez', bookingRefunded: 0, bookingCredited: 0, bookingRefundDue: 20 }],
  adjustments: [{ id: 'a1', kind: 'REFUND_DUE', amount: 20, description: 'Moved to a cheaper slot, from $100 to $80', at: '2029-12-03T10:00:00', recordedBy: 'Maria Lopez' }],
};
const done: BookingDetail = { ...moved, refunded: 20, refundDue: 0, paymentStatus: 'PAID', adjustments: [{ ...moved.adjustments[0], id: 'a2', kind: 'REFUNDED', method: 'CASH', description: 'Given back to the customer' }, ...moved.adjustments] };

/** Shows the booking, and answers a change to it with what it then is. */
function show(before: BookingDetail, after: BookingDetail) {
  let current = before;
  apiRequest.mockReset();
  apiRequest.mockImplementation((_path: string, options?: { method: string }) => {
    if (options?.method === 'POST') current = after;
    return Promise.resolve(current);
  });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <BookingDetailScreen />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

test('$100 paid and $80 to pay is never just "paid", and the refund is recorded only as far as it is due', async () => {
  const user = show(moved, done);

  expect((await screen.findAllByText('Refund due')).length).toBeGreaterThan(0);
  expect(screen.queryByText('Nothing to pay')).not.toBeInTheDocument();
  expect(screen.getByText('Moved to a cheaper slot, from $100 to $80')).toBeInTheDocument();
  expect(screen.getByText(/SportVenue does not send money/)).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Record refund' }));
  const dialog = within(screen.getByRole('alertdialog'));
  const amount = dialog.getByLabelText('Amount given back');
  expect(amount).toHaveValue('20');
  await user.clear(amount);
  await user.type(amount, '25');
  await user.click(dialog.getByRole('button', { name: 'Record refund' }));
  expect(await dialog.findByText('$20 is due back. Enter that amount or less.')).toBeInTheDocument();
  expect(apiRequest).not.toHaveBeenCalledWith('/api/bookings/b1/refunds', expect.anything());

  await user.clear(amount);
  await user.type(amount, '20');
  await user.click(dialog.getByRole('button', { name: 'Record refund' }));
  expect(await screen.findByText('Given back to the customer')).toBeInTheDocument();
  expect(apiRequest).toHaveBeenCalledWith('/api/bookings/b1/refunds', { method: 'POST', body: { amount: 20, method: 'CASH', note: undefined } });
  expect(screen.queryByText('Refund due')).not.toBeInTheDocument();
});

test('credit instead of money needs the agreement of the customer', async () => {
  const kept: BookingDetail = { ...moved, credited: 20, refundDue: 0, paymentStatus: 'PAID', customerCredit: 20, adjustments: [{ ...moved.adjustments[0], id: 'a3', kind: 'CREDITED', description: 'Kept as credit, as the customer agreed' }, ...moved.adjustments] };
  const user = show(moved, kept);
  await user.click(await screen.findByRole('button', { name: 'Keep as credit' }));
  const dialog = within(screen.getByRole('alertdialog'));
  await user.click(dialog.getByRole('button', { name: 'Keep as credit' }));
  expect(dialog.getByRole('alert')).toHaveTextContent('Confirm that the customer agrees.');
  expect(apiRequest).not.toHaveBeenCalledWith('/api/bookings/b1/credits', expect.anything());

  await user.click(dialog.getByRole('switch', { name: 'James Carter agrees' }));
  await user.click(dialog.getByRole('button', { name: 'Keep as credit' }));
  expect(await screen.findByText('Kept as credit, as the customer agreed')).toBeInTheDocument();
  expect(apiRequest).toHaveBeenCalledWith('/api/bookings/b1/credits', { method: 'POST', body: { amount: 20, note: undefined, agreed: true } });
  expect(screen.queryByText('Refund due')).not.toBeInTheDocument();
});

test('a booking can be paid with credit, no more than there is of either', async () => {
  const open: BookingDetail = { ...moved, paid: 0, refundDue: 0, outstanding: 80, paymentStatus: 'UNPAID', payments: [], adjustments: [], customerCredit: 20 };
  const user = show(open, { ...open, paid: 20, outstanding: 60, paymentStatus: 'PARTIALLY_PAID', customerCredit: 0 });
  await user.click(await screen.findByRole('button', { name: 'Use credit ($20)' }));
  const amount = within(screen.getByRole('alertdialog')).getByLabelText('Amount of credit to use');
  expect(amount).toHaveValue('20');
  await user.clear(amount);
  await user.type(amount, '21');
  await user.click(screen.getByRole('button', { name: 'Use credit' }));
  expect(await screen.findByText('Enter $20 or less.')).toBeInTheDocument();
  await user.clear(amount);
  await user.type(amount, '20');
  await user.click(screen.getByRole('button', { name: 'Use credit' }));
  expect((await screen.findAllByText('$60')).length).toBeGreaterThan(0);
  expect(apiRequest).toHaveBeenCalledWith('/api/bookings/b1/credit-payments', { method: 'POST', body: { amount: 20 } });
  expect(screen.queryByRole('button', { name: /Use credit/ })).not.toBeInTheDocument();
});

test('cancelling a paid booking asks what happens to the money', async () => {
  const user = show(moved, { ...moved, status: 'CANCELLED', cancelReason: 'Weather', refundDue: 100 });
  await user.click(await screen.findByRole('button', { name: 'More booking actions' }));
  await user.click(screen.getByRole('menuitem', { name: 'Cancel booking' }));
  const dialog = within(screen.getByRole('alertdialog'));
  await user.selectOptions(dialog.getByLabelText('Reason'), 'Weather');
  const choice = dialog.getByLabelText('What happens to the $100 paid?');
  expect(within(choice).getByRole('option', { name: 'Keep $80; $20 stays due back' })).toBeInTheDocument();
  await user.selectOptions(choice, 'DUE');
  await user.click(dialog.getByRole('button', { name: 'Cancel booking' }));
  expect(apiRequest).toHaveBeenCalledWith('/api/bookings/b1/cancel', { method: 'POST', body: { reason: 'Weather', payment: 'DUE' } });
});
