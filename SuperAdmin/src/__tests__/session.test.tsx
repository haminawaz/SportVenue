import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { Providers, safeNext } from '@/session/Session';
import { Shell } from '@/session/Shell';
import { SignInForm } from '@/session/SignInForm';

import { button, fakeApi, ME, Refusal, show } from './support';

const SIGNED_OUT = new Refusal(401, { code: 'UNAUTHENTICATED', message: 'Sign in to continue.' });
const address = () => window.location.pathname + window.location.search;

describe('pages of the panel', () => {
  test('show nothing and go to the sign-in page when nobody is signed in, and remember where to return', async () => {
    fakeApi({ 'GET /me': SIGNED_OUT });
    show(<p>Secret</p>, '/owners?status=ACTIVE');
    await waitFor(() => expect(address()).toBe('/sign-in?next=%2Fowners%3Fstatus%3DACTIVE'));
    expect(screen.queryByText('Secret')).not.toBeInTheDocument();
  });

  test('do the same when the session ends while working', async () => {
    fakeApi({ 'GET /dashboard': SIGNED_OUT });
    show(<Shell>Content</Shell>, '/plans');
    await waitFor(() => expect(address()).toBe('/sign-in?next=%2Fplans'));
    expect(screen.queryByText('Content')).not.toBeInTheDocument();
  });

  test('say so when it is not known who is there, and try again', async () => {
    const api = fakeApi({ 'GET /me': new Refusal(404, { message: 'Not found.' }) });
    const user = show(<p>Content</p>);
    expect(await screen.findByRole('alert')).toHaveTextContent('This could not be loaded');
    api.set('GET /me', ME);
    await user.click(await button('Try again'));
    expect(await screen.findByText('Content')).toBeInTheDocument();
  });

  test('link to every area, mark the current one and show what is waiting', async () => {
    fakeApi({});
    show(<Shell>Content</Shell>, '/owners/some-id');
    expect(await screen.findByRole('link', { name: 'Approvals 2 waiting' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Renewal Requests 1 waiting' })).toBeInTheDocument();
    const names = ['Dashboard', 'Owners', 'Approvals', 'Subscriptions', 'Renewal Requests', 'Plans', 'Opportunity Settings', 'Audit Logs', 'Account Settings'];
    expect(screen.getAllByRole('link').slice(1).map((l, i) => l.textContent!.startsWith(names[i]!))).toEqual(names.map(() => true));
    expect(screen.getByRole('link', { current: 'page' })).toHaveTextContent('Owners');
  });

  test('stay, and say so, when signing out fails', async () => {
    const api = fakeApi({ 'POST /auth/sign-out': new Refusal(500) });
    const user = show(<Shell>Content</Shell>);
    await user.click(await button('Sign out'));
    expect(await screen.findByText(/You are still signed in/)).toBeInTheDocument();
    expect(api.changes()).toMatchObject([{ path: '/auth/sign-out', method: 'POST' }]);
  });
});

describe('signing in', () => {
  const open = (at: string) => {
    window.history.replaceState(null, '', at);
    render(
      <Providers>
        <SignInForm />
      </Providers>,
    );
    return userEvent.setup();
  };
  const fill = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.type(screen.getByLabelText('Email'), ME.email);
    await user.type(screen.getByLabelText('Password'), 'a-secret-1234');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
  };

  test('shows what the server says, keeps the email, and then goes to the page that was asked for', async () => {
    const api = fakeApi({ 'GET /me': SIGNED_OUT, 'POST /auth/sign-in': new Refusal(401, { code: 'BAD_CREDENTIALS', message: 'Email or password is incorrect.' }) });
    const user = open('/sign-in?next=%2Fplans');
    await fill(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is incorrect.');
    expect(screen.getByLabelText('Email')).toHaveValue(ME.email);
    expect(address()).toContain('/sign-in');

    api.set('GET /me', ME);
    api.set('POST /auth/sign-in', undefined);
    await user.click(await button('Sign in'));
    await waitFor(() => expect(address()).toBe('/plans'));
    expect(api.last('/auth/sign-in')!.body).toEqual({ email: ME.email, password: 'a-secret-1234' });
  });

  test('says when there were too many attempts', async () => {
    fakeApi({ 'GET /me': SIGNED_OUT, 'POST /auth/sign-in': new Refusal(429, { code: 'RATE_LIMITED', message: 'Too many attempts. Wait a few minutes, then try again.' }) });
    await fill(open('/sign-in'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many attempts.');
  });

  test('offers no way to register', async () => {
    fakeApi({ 'GET /me': SIGNED_OUT });
    open('/sign-in');
    expect(await button('Sign in')).toBeEnabled();
    expect(screen.queryAllByRole('link')).toEqual([]);
  });

  test('never leaves the panel afterwards', () => {
    for (const bad of [null, '', 'https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '/sign-in', '/sign-in?next=/', '\t//evil.example']) expect([bad, safeNext(bad)]).toEqual([bad, '/']);
    expect(safeNext('/owners?status=ACTIVE')).toBe('/owners?status=ACTIVE');
  });
});
