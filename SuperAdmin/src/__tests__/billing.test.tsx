import { screen, waitFor, within } from '@testing-library/react';

import { Plans } from '@/features/Plans';
import { RenewalRequests } from '@/features/RenewalRequests';
import { SubscriptionDetails, Subscriptions } from '@/features/Subscriptions';

import { button, CLUB, dialog, fakeApi, gone, OWNER, OWNER_ID, pageOf, Refusal, ROW, show, toast } from './support';

const BASE = `/owners/${OWNER_ID}/subscription`;
const PRO = { ...CLUB, id: 'pro', name: 'Pro', price: 300, intervalCount: 3, courtsLimit: 1, trialDays: 10, forSignUps: false };
const version = OWNER.subscription!.version;

describe('subscriptions', () => {
  const ALL = [CLUB, PRO, { ...PRO, id: 'off', name: 'Off', active: false }, { ...PRO, id: 'demo', name: 'Demo', approved: false }];
  const api = (owner: object = {}, plans: object[] = ALL) =>
    fakeApi({
      [`GET /owners/${OWNER_ID}`]: { ...OWNER, ...owner },
      'GET /plans': plans,
      [`GET ${BASE}/history`]: pageOf([]),
      [`POST ${BASE}/renew`]: { emailSent: true },
      [`POST ${BASE}/cancel`]: { emailSent: true },
      [`POST ${BASE}/assign`]: { emailSent: true },
    });

  test('are listed for approved owners, the next to end first, with the requests', async () => {
    const { last } = fakeApi({ 'GET /plans': [CLUB], 'GET /owners': pageOf([{ ...ROW, status: 'DISABLED', phase: 'GRACE', plan: 'Club', lastDay: '2026-12-20', requestedAt: '2026-12-15T18:00:00Z', requestedPlan: 'Pro' }]) });
    show(<Subscriptions />, '/subscriptions?phase=GRACE');
    const row = (await screen.findAllByRole('row'))[1]!;
    for (const text of ['Riverside Padel', 'Club', 'In grace period', 'Owner suspended', 'Dec 20, 2026', 'Wants Pro, Dec 15, 2026']) expect(row).toHaveTextContent(text);
    expect(last('/owners')!.query).toEqual({ approval: 'APPROVED', phase: 'GRACE', sort: 'ends', limit: '25', cursor: '0' });
  });

  test('are renewed with the version that was on the screen', async () => {
    const { changes } = api();
    const user = show(<SubscriptionDetails id={OWNER_ID} />);
    await user.click(await button('Renew'));
    const box = await dialog();
    expect(box.getByText(/Adds one period/)).toHaveTextContent('$120 per month. The new period starts on Jan 10, 2027');
    await user.click(box.getByRole('button', { name: 'Renew' }));
    await toast('Riverside Padel is renewed.');
    expect(changes()).toEqual([{ method: 'POST', path: `${BASE}/renew`, query: {}, body: { version, requestedAt: null } }]);
  });

  test('are cancelled with a reason, after saying until when everything works', async () => {
    const { changes } = api();
    const user = show(<SubscriptionDetails id={OWNER_ID} />);
    await user.click(await button('Cancel subscription'));
    const box = await dialog();
    expect(box.getByText(/keeps working through Jan 9, 2027/)).toBeInTheDocument();
    await user.type(box.getByLabelText(/Reason/), 'Closing');
    await user.click(box.getByRole('button', { name: 'Cancel subscription' }));
    await gone();
    expect(changes()).toMatchObject([{ path: `${BASE}/cancel`, body: { version, reason: 'Closing' } }]);
  });

  test('change to a plan that is on offer, starting with the one that was asked for', async () => {
    const { changes } = api({ request: { plan: 'Pro', planId: 'pro', at: '2026-12-15T18:00:00Z', by: 'Maria Lopez' } });
    const user = show(<SubscriptionDetails id={OWNER_ID} />);
    expect(await screen.findByRole('region', { name: 'Open request' })).toHaveTextContent('Wants to change to Pro');
    await user.click(await button('Change plan'));
    const box = await dialog();
    expect(within(box.getByLabelText('Plan')).getAllByRole('option').map((o) => o.textContent)).toEqual(['Club, $120 per month, up to 6 courts', 'Pro, $300 per 3 months, up to 1 court']);
    expect(box.getByLabelText('Plan')).toHaveValue('pro');
    expect(box.getByText(/more than this plan allows/)).toBeInTheDocument();
    await user.selectOptions(box.getByLabelText('Start as'), 'Trial, 10 days');
    await user.click(box.getByRole('button', { name: 'Change plan' }));
    await gone();
    expect(changes()).toMatchObject([{ path: `${BASE}/assign`, body: { planId: 'pro', as: 'TRIALING', version, requestedAt: '2026-12-15T18:00:00Z' } }]);
  });

  test('say when something changed in the meantime', async () => {
    api().set(`POST ${BASE}/renew`, new Refusal(409, { code: 'CHANGED', message: 'This subscription has changed in the meantime. Reload and check it again.' }));
    const user = show(<SubscriptionDetails id={OWNER_ID} />);
    await user.click(await button('Renew'));
    const box = await dialog();
    await user.click(box.getByRole('button', { name: 'Renew' }));
    expect(await box.findByRole('alert')).toHaveTextContent('changed in the meantime');
  });

  test('need an approved and active plan', async () => {
    api({ subscription: null }, [{ ...CLUB, approved: false }]);
    const user = show(<SubscriptionDetails id={OWNER_ID} />);
    await user.click(await button('Give a plan'));
    expect((await dialog()).getByRole('link', { name: 'Go to plans' })).toBeInTheDocument();
  });

  test('need an approved owner', async () => {
    api({ subscription: null, status: 'PENDING' });
    show(<SubscriptionDetails id={OWNER_ID} />);
    expect(await screen.findByText(/Approve the owner first/)).toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toEqual([]);
  });
});

describe('renewal requests', () => {
  const REQUEST = {
    ...{ id: 'r1', owner: { id: OWNER_ID, name: 'Maria Lopez', email: 'maria@riverside.example', status: 'ACTIVE' }, facilityName: 'Riverside Padel', phase: 'GRACE', ended: false, plan: 'Club' },
    ...{ renewsOn: '2026-12-10', lastDay: '2026-12-17', requestedPlan: null, requestedBy: 'Maria Lopez', requestedAt: '2026-12-15T18:00:00Z', answeredAt: null },
  };

  test('show who asks for what, what they have, until when, since when and whether it is answered', async () => {
    const { last } = fakeApi({ 'GET /renewal-requests': pageOf([REQUEST, { ...REQUEST, id: 'r2', requestedPlan: 'Pro' }]) });
    const user = show(<RenewalRequests />, '/renewal-requests');
    const [, first, second] = await screen.findAllByRole('row');
    for (const text of ['Maria Lopez', 'maria@riverside.example', 'Riverside Padel', 'Renewal', 'Club', 'In grace period', 'Dec 10, 2026', 'Works through Dec 17, 2026', 'Dec 15, 2026', 'Waiting']) expect(first).toHaveTextContent(text);
    expect(second).toHaveTextContent('Plan Pro');
    expect(within(first!).getByRole('link', { name: 'Review Riverside Padel' })).toHaveAttribute('href', `/subscriptions/${OWNER_ID}`);
    expect(last('/renewal-requests')!.query).toEqual({ status: 'OPEN', limit: '25', cursor: '0' });

    await user.selectOptions(screen.getByLabelText('Request status'), 'Answered');
    await waitFor(() => expect(last('/renewal-requests')!.query).toMatchObject({ status: 'ANSWERED' }));
  });

  test('say so when none is waiting', async () => {
    fakeApi({ 'GET /renewal-requests': pageOf([]) });
    show(<RenewalRequests />, '/renewal-requests');
    expect(await screen.findByText('No request is waiting')).toBeInTheDocument();
  });

  const request = { plan: null, planId: null, at: '2026-12-15T18:00:00Z', by: 'Maria Lopez' };
  const details = (plan: object) => fakeApi({ [`GET /owners/${OWNER_ID}`]: { ...OWNER, request }, 'GET /plans': [plan], [`GET ${BASE}/history`]: pageOf([]), [`POST ${BASE}/renew`]: { emailSent: true } });

  test('are answered by renewing, and the answer says which request it is for', async () => {
    const { changes } = details(CLUB);
    const user = show(<SubscriptionDetails id={OWNER_ID} />);
    const box = within(await screen.findByRole('region', { name: 'Open request' }));
    expect(box.getByRole('heading')).toHaveTextContent('Wants to renew');
    expect(box.queryByText(/that is what the owner saw/)).not.toBeInTheDocument();
    await user.click(await button('Renew'));
    await user.click((await dialog()).getByRole('button', { name: 'Renew' }));
    await gone();
    expect(changes()).toMatchObject([{ path: `${BASE}/renew`, body: { version, requestedAt: request.at } }]);
  });

  test('warn when the plan costs something else today than what was agreed', async () => {
    details({ ...CLUB, price: 150 });
    show(<SubscriptionDetails id={OWNER_ID} />);
    expect(await screen.findByText(/that is what the owner saw/)).toHaveTextContent('Club is $150 per month for up to 6 courts now');
  });
});

describe('plans', () => {
  test('are created with numbers, not text', async () => {
    const { changes } = fakeApi({ 'GET /plans': [], 'POST /plans': { id: 'new' } });
    const user = show(<Plans />);
    await user.click(await button('Create plan'));
    const box = await dialog();
    const values: [string, string][] = [['Name', 'Club'], ['Price', '99.50'], ['Courts allowed', '6'], ['Trial', '14'], ['Grace period', '7']];
    for (const [label, value] of values) await user.type(box.getByLabelText(label), value);
    await user.click(box.getByLabelText('Active from now on'));
    await user.click(box.getByRole('button', { name: 'Create plan' }));
    await toast('Club is created.');
    expect(changes()).toEqual([{ method: 'POST', path: '/plans', query: {}, body: { name: 'Club', price: 99.5, currency: 'USD', interval: 'MONTH', intervalCount: 1, trialDays: 14, graceDays: 7, courtsLimit: 6, active: false } }]);
  });

  test('are edited from their values, and a problem is shown at its field', async () => {
    const { set, changes } = fakeApi({ 'GET /plans': [CLUB], 'PUT /plans/club': new Refusal(422, { message: 'Another plan already has this name.', fieldErrors: { name: 'Another plan already has this name.' } }) });
    const user = show(<Plans />);
    await user.click(await button('Edit Club'));
    const box = await dialog();
    expect(box.getByText(/keep the terms that were agreed/)).toHaveTextContent('The 3 facilities');
    await user.clear(box.getByLabelText('Price'));
    await user.type(box.getByLabelText('Price'), '150');
    await user.click(box.getByRole('button', { name: 'Save plan' }));
    expect(await box.findByRole('alert')).toHaveTextContent('Another plan already has this name.');
    expect(box.getByLabelText('Name')).toBeInvalid();
    expect(box.getByLabelText('Price')).toHaveValue(150);
    set('PUT /plans/club', undefined);
    await user.click(box.getByRole('button', { name: 'Save plan' }));
    await gone();
    expect(changes().at(-1)!.body).toEqual({ name: 'Club', price: 150, currency: 'USD', interval: 'MONTH', intervalCount: 1, trialDays: 14, graceDays: 7, courtsLimit: 6 });
  });

  test('are not sent with values that make no sense', async () => {
    const { changes } = fakeApi({ 'GET /plans': [CLUB] });
    const user = show(<Plans />);
    await user.click(await button('Edit Club'));
    const box = await dialog();
    await user.clear(box.getByLabelText('Courts allowed'));
    await user.type(box.getByLabelText('Courts allowed'), '0');
    await user.click(box.getByRole('button', { name: 'Save plan' }));
    expect(box.getByLabelText('Courts allowed')).toBeInvalid();
    expect(changes()).toEqual([]);
  });

  test('that came with the demo say so, and can be approved', async () => {
    const { changes } = fakeApi({ 'GET /plans': [{ ...CLUB, approved: false }], 'POST /plans/club/approve': undefined });
    const user = show(<Plans />);
    expect(await screen.findByText('Not approved')).toBeInTheDocument();
    expect(screen.getByText('$120 per month (sample value)')).toBeInTheDocument();
    expect(screen.getByText(/new owners get no plan, no trial and no limits/)).toBeInTheDocument();
    await user.click(await button('Approve Club'));
    await user.click((await dialog()).getByRole('button', { name: 'Approve plan' }));
    await gone();
    expect(changes()).toMatchObject([{ path: '/plans/club/approve' }]);
  });

  test('can be switched off, and another one chosen for new owners', async () => {
    const { changes } = fakeApi({ 'GET /plans': [CLUB, PRO], 'POST /plans/pro/deactivate': undefined, 'PUT /plans/for-new-owners': undefined });
    const user = show(<Plans />);
    await user.selectOptions(await screen.findByLabelText('New owners start on'), 'Pro, 10 days of trial');
    await user.click(await button('Save'));
    await waitFor(() => expect(changes()).toMatchObject([{ method: 'PUT', path: '/plans/for-new-owners', body: { planId: 'pro' } }]));
    await user.click(await button('Deactivate Pro'));
    await user.click((await dialog()).getByRole('button', { name: 'Deactivate' }));
    await gone();
    expect(changes().at(-1)).toMatchObject({ path: '/plans/pro/deactivate' });
  });
});
