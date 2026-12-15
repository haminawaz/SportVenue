/** The session layer against the live API: cookie sessions, with fetch standing in for the server. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_USE_MOCKS = '0';
  process.env.NEXT_PUBLIC_API_URL = 'http://api.test';
});

import { SessionProvider, useAuth } from '../SessionProvider';

const ME = {
  user: { id: 'u1', firstName: 'Maria', lastName: 'Lopez', email: 'maria@riverside.example', role: 'OWNER' },
  facility: { id: 'f1', name: 'Riverside Padel', timezone: 'America/Chicago', currency: 'USD' },
};

const MARKER = 'sportvenue.session';

/** Answers by path; a missing path is a network failure. */
let answers: Record<string, () => Response>;
const fetchMock = vi.fn((url: string, init: RequestInit): Promise<Response> => {
  void init;
  const answer = answers[new URL(url).pathname];
  return answer ? Promise.resolve(answer()) : Promise.reject(new TypeError('Failed to fetch'));
});
const calls = () => fetchMock.mock.calls.map(([url, init]) => `${init.method} ${new URL(url).pathname}`);

const ok = () => new Response(null, { status: 204 });
const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status });

let auth: ReturnType<typeof useAuth>;
function Probe() {
  // eslint-disable-next-line react-hooks/globals -- hands the context to the test
  auth = useAuth();
  return <p>{auth.status}</p>;
}
const open = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SessionProvider>
        <Probe />
      </SessionProvider>
    </QueryClientProvider>,
  );

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  window.localStorage.clear();
  window.sessionStorage.clear();
  answers = {};
});

test('a visitor who never signed in does not call the API', async () => {
  open();
  expect(await screen.findByText('signedOut')).toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalled();
});

test('signing in sends the cookie along, and leaves no token where scripts can read it', async () => {
  answers = { '/api/auth/sign-in': ok, '/api/me': json(200, ME) };
  open();
  await screen.findByText('signedOut');
  await act(() => auth.signIn(' maria@riverside.example ', 'courts4ever'));
  expect(screen.getByText('signedIn')).toBeInTheDocument();
  expect(auth.session?.facility.name).toBe('Riverside Padel');
  for (const [, init] of fetchMock.mock.calls) {
    expect(init.credentials).toBe('include');
    expect(init.headers).not.toHaveProperty('Authorization');
  }
  expect({ ...window.localStorage }).toEqual({ [MARKER]: 'signedIn' });
  expect({ ...window.sessionStorage }).toEqual({});
});

test('if the browser refuses the cookie, signing in fails instead of pretending', async () => {
  answers = { '/api/auth/sign-in': ok, '/api/me': json(401, { code: 'UNAUTHENTICATED', message: 'Sign in to continue.' }) };
  open();
  await screen.findByText('signedOut');
  await act(() => expect(auth.signIn('maria@riverside.example', 'courts4ever')).rejects.toMatchObject({ status: 401 }));
  expect(screen.getByText('signedOut')).toBeInTheDocument();
  expect(window.localStorage.getItem(MARKER)).toBeNull();
});

test('a reload restores the session; an expired one signs out', async () => {
  window.localStorage.setItem(MARKER, 'signedIn');
  answers = { '/api/me': json(200, ME) };
  const first = open();
  expect(await screen.findByText('signedIn')).toBeInTheDocument();
  first.unmount();

  answers = { '/api/me': json(401, { code: 'UNAUTHENTICATED', message: 'Sign in to continue.' }) };
  open();
  expect(await screen.findByText('signedOut')).toBeInTheDocument();
  await waitFor(() => expect(window.localStorage.getItem(MARKER)).toBeNull());
});

test('a reload while offline keeps the session for later', async () => {
  window.localStorage.setItem(MARKER, 'signedIn');
  open();
  expect(await screen.findByText('signedOut')).toBeInTheDocument();
  expect(window.localStorage.getItem(MARKER)).toBe('signedIn');
});

/** What the browser tells this tab when another one changes the marker. */
const otherTab = (value: 'signedIn' | 'signingOut' | null) =>
  act(async () => {
    if (value) window.localStorage.setItem(MARKER, value);
    else window.localStorage.removeItem(MARKER);
    window.dispatchEvent(new StorageEvent('storage', { key: MARKER, newValue: value }));
  });

async function openSignedIn() {
  window.localStorage.setItem(MARKER, 'signedIn');
  answers = { '/api/me': json(200, ME) };
  const view = open();
  await screen.findByText('signedIn');
  return view;
}

test('logging out does not wait for a server that never answers, and is not forgotten', async () => {
  await openSignedIn();
  fetchMock.mockImplementationOnce(() => new Promise<Response>(() => {}));
  await act(() => auth.signOut());
  expect(screen.getByText('signedOut')).toBeInTheDocument();
  expect(window.localStorage.getItem(MARKER)).toBe('signingOut');
});

test('logging in waits for a log-out that is still on its way', async () => {
  await openSignedIn();
  let finish: (response: Response) => void = () => {};
  fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => (finish = resolve)));
  await act(() => auth.signOut());
  fetchMock.mockClear();
  answers = { '/api/auth/sign-in': ok, '/api/me': json(200, ME) };
  let signingIn: Promise<void>;
  await act(async () => {
    signingIn = auth.signIn('maria@riverside.example', 'courts4ever');
  });
  expect(calls()).toEqual([]);
  await act(async () => {
    finish(ok());
    await signingIn;
  });
  expect(calls()).toEqual(['POST /api/auth/sign-in', 'GET /api/me']);
  expect(window.localStorage.getItem(MARKER)).toBe('signedIn');
});

test('a wrong password does not cancel a log-out that still has to be finished', async () => {
  await openSignedIn();
  answers = {};
  await act(() => auth.signOut());
  answers = { '/api/auth/sign-in': json(401, { code: 'BAD_CREDENTIALS', message: 'Email or password is incorrect.' }) };
  await act(() => expect(auth.signIn('maria@riverside.example', 'wrong')).rejects.toMatchObject({ status: 401 }));
  expect(window.localStorage.getItem(MARKER)).toBe('signingOut');
});

test('a tab follows another one that logs out, then in as someone else', async () => {
  await openSignedIn();
  await otherTab('signingOut');
  expect(screen.getByText('signedOut')).toBeInTheDocument();
  expect(auth.session).toBeNull();

  answers = { '/api/me': json(200, { user: { ...ME.user, firstName: 'Sam' }, facility: { ...ME.facility, name: 'Hilltop' } }) };
  await otherTab('signedIn');
  expect(await screen.findByText('signedIn')).toBeInTheDocument();
  expect(auth.session?.user.firstName).toBe('Sam');
  expect(auth.session?.facility.name).toBe('Hilltop');
});

test('a token left over from a demo is not sent to the live API', async () => {
  window.sessionStorage.setItem('sportvenue.accessToken', 'mock.user_john.1');
  await openSignedIn();
  for (const [, init] of fetchMock.mock.calls) expect(init.headers).not.toHaveProperty('Authorization');
});

test('logging out offline is finished on the next load', async () => {
  window.localStorage.setItem(MARKER, 'signedIn');
  answers = { '/api/me': json(200, ME) };
  const first = open();
  await screen.findByText('signedIn');
  answers = {};
  await act(() => auth.signOut());
  expect(screen.getByText('signedOut')).toBeInTheDocument();
  expect(window.localStorage.getItem(MARKER)).toBe('signingOut');
  first.unmount();

  fetchMock.mockClear();
  answers = { '/api/auth/sign-out': ok, '/api/me': json(200, ME) };
  open();
  expect(await screen.findByText('signedOut')).toBeInTheDocument();
  await waitFor(() => expect(window.localStorage.getItem(MARKER)).toBeNull());
  expect(calls()).toEqual(['POST /api/auth/sign-out']);
});
