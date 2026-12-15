/** The "Get started" form against the live API, with fetch standing in for the server. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_USE_MOCKS = '0';
  process.env.NEXT_PUBLIC_API_URL = 'http://api.test';
});
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }), usePathname: () => '/request-demo', useSearchParams: () => new URLSearchParams() }));

import { ThemeProvider } from '@/theme/ThemeProvider';
import { ToastProvider } from '@/ui/Toast';

import { RequestDemoForm } from '../screens/RequestDemoScreen';

const requests: { path: string; body: Record<string, unknown> }[] = [];
beforeEach(() => {
  requests.length = 0;
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    requests.push({ path: new URL(url).pathname, body: JSON.parse(String(init.body)) as Record<string, unknown> });
    return Promise.resolve(new Response('{}', { status: 202 }));
  });
});

async function fillIn(intent: 'start' | 'quote', submit: string) {
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ThemeProvider scheme="light">
        <ToastProvider>
          <RequestDemoForm intent={intent} />
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  );
  await user.type(screen.getByLabelText('Your name'), 'Maria Lopez');
  await user.type(screen.getByLabelText('Phone'), '+1 (512) 555-0142');
  await user.type(screen.getByLabelText('Email'), 'maria@riverside.example');
  await user.type(screen.getByLabelText('Facility name'), 'Riverside Padel');
  await user.type(screen.getByLabelText('City'), 'Austin');
  await user.click(screen.getByRole('button', { name: submit }));
  return user;
}

test('signing up creates the account and says what happens next', async () => {
  const user = await fillIn('start', 'Send details');
  expect((await screen.findAllByRole('heading', { name: 'Check your email' })).length).toBeGreaterThan(0);
  // The test runs in Los Angeles, one of the zones offered for facilities.
  expect(requests).toEqual([
    { path: '/api/auth/register', body: { name: 'Maria Lopez', facilityName: 'Riverside Padel', city: 'Austin', phone: '+1 (512) 555-0142', email: 'maria@riverside.example', courts: '3-5', timezone: 'America/Los_Angeles', currency: 'USD' } },
  ]);
  await user.click(screen.getByRole('button', { name: 'Send again' }));
  expect(await screen.findByText('We sent it again. Check your spam folder too.')).toBeInTheDocument();
  expect(requests.at(-1)).toEqual({ path: '/api/auth/resend-verification', body: { email: 'maria@riverside.example' } });
});

test('a quote request stays a request, without an account', async () => {
  await fillIn('quote', 'Request quote');
  expect(await screen.findByText('Thanks, Maria.')).toBeInTheDocument();
  expect(requests).toMatchObject([{ path: '/api/leads', body: { intent: 'quote' } }]);
  expect(requests[0].body).not.toHaveProperty('timezone');
});
