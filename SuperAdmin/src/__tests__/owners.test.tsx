import { cleanup, screen, waitFor, within } from '@testing-library/react';

import { NetworkError } from '@/api/client';
import { Dashboard } from '@/features/Dashboard';
import { OwnerDetails } from '@/features/OwnerDetails';
import { Approvals, Owners } from '@/features/Owners';

import { button, CLUB, dialog, fakeApi, gone, OWNER, OWNER_ID, pageOf, Refusal, ROW, show, toast } from './support';

test('the dashboard shows the numbers of the server, each with the list behind it', async () => {
  fakeApi({});
  show(<Dashboard />);
  const owners = within(await screen.findByRole('region', { name: 'Owners' }));
  expect(owners.getAllByRole('link').map((l) => [l.children[0]!.textContent, l.children[1]!.textContent, l.getAttribute('href')])).toEqual([
    ['All owners', '12', '/owners'],
    ['Pending', '2', '/approvals'],
    ['Approved', '9', '/owners?approval=APPROVED'],
    ['Active', '8', '/owners?status=ACTIVE'],
    ['Suspended', '1', '/owners?status=DISABLED'],
    ['Rejected', '1', '/owners?status=REJECTED'],
  ]);
  expect(screen.getByRole('link', { name: /In grace period/ })).toHaveAttribute('href', '/subscriptions?phase=GRACE');
  expect(screen.getByRole('link', { name: '1 request to renew or change plan' })).toHaveAttribute('href', '/renewal-requests');
  // What "inactive" is called here, and that it is about the account.
  expect(owners.getByRole('link', { name: /Suspended/ })).toHaveTextContent('Inactive: cannot sign in');
  expect(screen.queryByText(/not approved, so nobody/)).not.toBeInTheDocument();
});

describe('the list of owners', () => {
  test('asks for what the address says, and keeps filters in it', async () => {
    const api = fakeApi({ 'GET /owners': pageOf([ROW]) });
    const user = show(<Owners />, '/owners?status=ACTIVE&from=2026-12-01&to=2026-12-02');
    expect(await screen.findByRole('link', { name: 'Maria Lopez' })).toHaveAttribute('href', `/owners/${OWNER_ID}`);
    // Whole days where the reader is (here Los Angeles), also the last one.
    expect(api.last('/owners')!.query).toEqual({ status: 'ACTIVE', from: '2026-12-01T08:00:00.000Z', to: '2026-12-03T08:00:00.000Z', limit: '25', cursor: '0' });

    await user.type(screen.getByLabelText(/Search/), 'river');
    await waitFor(() => expect(api.last('/owners')!.query.q).toBe('river'));
    expect(window.location.search).toContain('q=river');
    await user.selectOptions(screen.getByLabelText('Approval'), 'Rejected');
    await waitFor(() => expect(api.last('/owners')!.query).toMatchObject({ q: 'river', approval: 'REJECTED', status: 'ACTIVE' }));

    expect(within(screen.getByLabelText('Account status')).getAllByRole('option').map((o) => o.textContent)).toEqual(['All', 'Waiting for approval', 'Active', 'Suspended (inactive)', 'Rejected']);

    await user.click(await button('Clear filters'));
    await waitFor(() => expect(api.last('/owners')!.query).toEqual({ limit: '25', cursor: '0' }));
    expect(screen.getByLabelText(/Search/)).toHaveValue('');
    expect(screen.getByLabelText('Account status')).toHaveValue('');
  });

  test('keeps the cursor in the search field when the text is deleted', async () => {
    const api = fakeApi({ 'GET /owners': pageOf([ROW]) });
    const user = show(<Owners />, '/owners?q=r');
    await screen.findByText('Maria Lopez');
    await user.type(screen.getByLabelText(/Search/), '{Backspace}');
    await waitFor(() => expect(window.location.search).toBe(''));
    await waitFor(() => expect(api.last('/owners')!.query.q).toBeUndefined());
    expect(screen.getByLabelText(/Search/)).toHaveFocus();
  });

  test('goes through the pages, and back to the first when a filter changes', async () => {
    const api = fakeApi({ 'GET /owners': pageOf([ROW], 60) });
    const user = show(<Owners />, '/owners');
    expect(await screen.findByText('1–25 of 60 results')).toBeInTheDocument();
    expect(await button('Previous')).toBeDisabled();
    await user.click(await button('Next'));
    await waitFor(() => expect(api.last('/owners')!.query.cursor).toBe('25'));
    await waitFor(async () => expect(await button('Next')).toBeEnabled());
    await user.click(await button('Next'));
    expect(await screen.findByText('51–60 of 60 results')).toBeInTheDocument();
    expect(await button('Next')).toBeDisabled();
    await user.selectOptions(screen.getByLabelText('Account status'), 'Suspended (inactive)');
    await waitFor(() => expect(api.last('/owners')!.query).toMatchObject({ status: 'DISABLED', cursor: '0' }));
  });

  test('says when there is nobody, and when it could not be loaded', async () => {
    const api = fakeApi({ 'GET /owners': pageOf([]) });
    const user = show(<Owners />, '/owners?q=nobody');
    expect(await screen.findByText('No owner matches these filters')).toBeInTheDocument();
    cleanup();
    api.set('GET /owners', new Refusal(422, { message: 'Choose a status.' }));
    show(<Owners />, '/owners?status=NOPE');
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose a status.');
    api.set('GET /owners', pageOf([ROW]));
    await user.click(await button('Try again'));
    expect(await screen.findByText('Maria Lopez')).toBeInTheDocument();
  });
});

describe('approvals', () => {
  const APPROVE = `POST /owners/${OWNER_ID}/approve`;

  test('approves after a confirmation that says what will happen, and reads the list again', async () => {
    const api = fakeApi({ 'GET /owners': pageOf([ROW]), 'GET /plans': [CLUB], [APPROVE]: { emailSent: true } });
    const user = show(<Approvals />, '/approvals');
    await user.click(await button('Approve Maria Lopez'));
    const box = await dialog();
    expect(box.getByText(/link to choose a password/)).toHaveTextContent('It starts a trial of Club for 14 days today.');
    expect(api.changes()).toEqual([]);
    api.set('GET /owners', pageOf([]));
    await user.click(box.getByRole('button', { name: 'Approve' }));
    await gone();
    await toast('Maria Lopez is approved.');
    expect(await screen.findByText('Nobody is waiting for approval')).toBeInTheDocument();
    expect(api.calls.find((c) => c.path === '/owners')!.query).toMatchObject({ approval: 'PENDING', sort: 'oldest' });
  });

  test('says when no trial will start, and when the email address is not confirmed', async () => {
    fakeApi({ 'GET /owners': pageOf([{ ...ROW, emailConfirmed: false }]), 'GET /plans': [{ ...CLUB, approved: false }] });
    const user = show(<Approvals />, '/approvals');
    await user.click(await button('Approve Maria Lopez'));
    const box = await dialog();
    expect(box.getByText(/No plan is set for new owners/)).toBeInTheDocument();
    expect(box.getByText(/has not confirmed their email/)).toBeInTheDocument();
  });

  test('rejects with a reason, and tells when the email could not be sent', async () => {
    const api = fakeApi({ 'GET /owners': pageOf([ROW]), 'GET /plans': [CLUB], [`POST /owners/${OWNER_ID}/reject`]: { emailSent: false } });
    const user = show(<Approvals />, '/approvals');
    await user.click(await button('Reject Maria Lopez'));
    const box = await dialog();
    await user.type(box.getByLabelText(/Reason/), ' Not a venue ');
    await user.click(box.getByRole('button', { name: 'Reject' }));
    await toast('Maria Lopez is rejected. The email to the owner could not be sent');
    expect(api.changes()).toEqual([{ method: 'POST', path: `/owners/${OWNER_ID}/reject`, query: {}, body: { reason: 'Not a venue' } }]);
  });

  test('keeps the dialog open and says why when the server refuses, or cannot be reached', async () => {
    const api = fakeApi({ 'GET /owners': pageOf([ROW]), 'GET /plans': [CLUB], [APPROVE]: new Refusal(409, { code: 'OWNER_STATUS', message: 'This owner is active. Reload to see the latest.' }) });
    const user = show(<Approvals />, '/approvals');
    await user.click(await button('Approve Maria Lopez'));
    const box = await dialog();
    await user.click(box.getByRole('button', { name: 'Approve' }));
    expect(await box.findByRole('alert')).toHaveTextContent('This owner is active.');
    api.set(APPROVE, new NetworkError());
    await user.click(box.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(box.getByRole('alert')).toHaveTextContent('cannot be reached'));
    await user.click(box.getByRole('button', { name: 'Keep as it is' }));
    await gone();
  });
});

describe('one owner', () => {
  const api = (owner: object) => fakeApi({ [`GET /owners/${OWNER_ID}`]: { ...OWNER, ...owner }, 'GET /plans': [CLUB], 'GET /audit': pageOf([]), [`POST /owners/${OWNER_ID}/suspend`]: undefined });

  test('shows the account, the facility and the plan, and can be suspended', async () => {
    const { changes } = api({});
    const user = show(<OwnerDetails id={OWNER_ID} />);
    expect(await screen.findByRole('heading', { name: 'Maria Lopez' })).toBeInTheDocument();
    for (const text of ['$120 per month', 'Jan 10, 2027', '2 of 6']) expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Manage subscription' })).toHaveAttribute('href', `/subscriptions/${OWNER_ID}`);
    await user.click(await button('Suspend Maria Lopez'));
    await user.click((await dialog()).getByRole('button', { name: 'Suspend' }));
    await gone();
    expect(changes()).toEqual([{ method: 'POST', path: `/owners/${OWNER_ID}/suspend`, query: {}, body: {} }]);
  });

  test.each([
    ['PENDING', ['Reject Maria Lopez', 'Approve Maria Lopez'], 0],
    ['ACTIVE', ['Suspend Maria Lopez'], 1],
    ['DISABLED', ['Reactivate Maria Lopez'], 1],
    ['REJECTED', ['Approve after all Maria Lopez'], 0],
  ])('who is %s can get only the decisions that fit', async (status, names, links) => {
    api({ status, subscription: null });
    show(<OwnerDetails id={OWNER_ID} />);
    await screen.findByRole('heading', { name: 'Maria Lopez' });
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(names);
    expect(screen.queryAllByRole('link', { name: 'Manage subscription' })).toHaveLength(links);
  });

  test('says when there is no such owner', async () => {
    fakeApi({ [`GET /owners/${OWNER_ID}`]: new Refusal(404, { message: 'Owner not found.' }), 'GET /plans': [CLUB] });
    show(<OwnerDetails id={OWNER_ID} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Owner not found.');
  });
});
