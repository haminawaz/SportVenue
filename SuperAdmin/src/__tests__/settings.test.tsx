import { screen, waitFor, within } from '@testing-library/react';

import { Account } from '@/features/Account';
import { AuditLog } from '@/features/AuditLog';
import { Rules } from '@/features/Rules';
import { changesOf } from '@/lib/changes';
import { dayBefore, formatDay, formatPrice, startOfDay } from '@/lib/format';

import { button, fakeApi, ME, OWNER_ID, pageOf, Refusal, show, toast } from './support';

describe('opportunity settings', () => {
  const QUIET = {
    ...{ kind: 'quietCourt', enabled: true, approved: false, mostAtOnce: 3, raiseAgainAfterDays: 28 },
    settings: { weeks: 4, belowPercent: 10, periods: { morning: { from: '08:00', to: '12:00' } }, discountPercent: 15, expectedGainPercent: 20 },
  };
  const EVENINGS = {
    ...{ kind: 'fullEvenings', enabled: false, approved: true, mostAtOnce: 3, raiseAgainAfterDays: 28 },
    settings: { hours: { from: '18:00', to: '23:00' }, weekdaysInARow: 6, weekendsInARow: 5, priceIncreasePercent: 10 },
  };
  const form = async (name: string) => within(await screen.findByRole('form', { name }));

  test('are sent whole, with a part of the day that was added', async () => {
    const { changes } = fakeApi({ 'GET /opportunity-rules': [QUIET, EVENINGS, { ...QUIET, kind: 'fromTheFuture' }], 'PUT /opportunity-rules/quietCourt': QUIET });
    const user = show(<Rules />);
    const quiet = await form('Quiet courts');
    expect(screen.getAllByRole('form')).toHaveLength(2);
    await user.clear(quiet.getByLabelText('Suggested discount'));
    await user.type(quiet.getByLabelText('Suggested discount'), '12.5');
    await user.click(quiet.getByRole('button', { name: 'Add a part' }));
    await user.type(quiet.getAllByLabelText('Name')[1]!, 'Afternoon');
    await user.type(quiet.getAllByLabelText('From')[1]!, '13:00');
    await user.type(quiet.getAllByLabelText('To')[1]!, '17:00');
    await user.click(quiet.getByRole('button', { name: /Save and approve/ }));
    await toast('Quiet courts: saved.');
    const periods = { morning: { from: '08:00', to: '12:00' }, afternoon: { from: '13:00', to: '17:00' } };
    expect(changes()).toEqual([
      { method: 'PUT', path: '/opportunity-rules/quietCourt', query: {}, body: { enabled: true, mostAtOnce: 3, raiseAgainAfterDays: 28, settings: { weeks: 4, belowPercent: 10, discountPercent: 12.5, expectedGainPercent: 20, periods } } },
    ]);
  });

  test('show a problem at its field', async () => {
    const late = (field: string) => new Refusal(422, { message: 'x', fieldErrors: { [field]: 'must be later than the start' } });
    fakeApi({ 'GET /opportunity-rules': [QUIET, EVENINGS], 'PUT /opportunity-rules/quietCourt': late('periods.morning.to'), 'PUT /opportunity-rules/fullEvenings': late('hours.to') });
    const user = show(<Rules />);
    const quiet = await form('Quiet courts');
    await user.click(quiet.getByRole('button', { name: /Save/ }));
    expect(await quiet.findByRole('alert')).toHaveTextContent('This must be later than the start.');
    expect(quiet.getByLabelText('To')).toHaveAccessibleDescription('This must be later than the start.');
    const evenings = await form('Full evenings');
    expect(evenings.getByLabelText('Suggest this to owners')).not.toBeChecked();
    await user.click(evenings.getByRole('button', { name: /Save/ }));
    await evenings.findByRole('alert');
    expect(evenings.getByLabelText('The evening ends at')).toBeInvalid();
  });

  test('refuse two parts with the same name before anything is lost', async () => {
    const { changes } = fakeApi({ 'GET /opportunity-rules': [QUIET] });
    const user = show(<Rules />);
    await user.click(await button('Add a part'));
    await user.type(screen.getAllByLabelText('Name')[1]!, 'Morning');
    await user.type(screen.getAllByLabelText('From')[1]!, '13:00');
    await user.type(screen.getAllByLabelText('To')[1]!, '17:00');
    await user.click(await button(/Save/));
    await toast('the same name');
    expect(changes()).toEqual([]);
  });
});

describe('the audit log', () => {
  const ENTRY = {
    ...{ id: '1', at: '2026-12-16T22:30:00Z', adminEmail: ME.email, action: 'OWNER_SUSPENDED', targetType: 'owner', targetId: OWNER_ID, target: 'maria@riverside.example' },
    ...{ before: { status: 'ACTIVE' }, after: { status: 'DISABLED' }, details: { reason: 'Asked us to' } },
  };

  test('says what was done, to whom, when, by whom and what changed, and offers nothing to change it', async () => {
    const { last } = fakeApi({ 'GET /audit': pageOf([ENTRY]) });
    show(<AuditLog />, '/audit-log?action=OWNER_SUSPENDED');
    const row = (await screen.findAllByRole('row'))[1]!;
    // Some versions of Intl put a narrow space before "PM".
    const text = row.textContent!.replace(/\s+/g, ' ');
    for (const part of ['Suspended an owner', 'maria@riverside.example', 'Dec 16, 2026, 2:30 PM', ME.email, 'Reason: Asked us to', '1 change', 'was Active', 'Suspended']) expect(text).toContain(part);
    expect(within(row).getByRole('link')).toHaveAttribute('href', `/owners/${OWNER_ID}`);
    expect(last('/audit')!.query).toEqual({ action: 'OWNER_SUSPENDED', limit: '30', cursor: '0' });
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Clear filters']);
  });

  test('names the request that was answered', async () => {
    fakeApi({ 'GET /audit': pageOf([{ ...ENTRY, action: 'SUBSCRIPTION_RENEWED', targetType: 'subscription', before: null, after: null, details: { request: { plan: null, by: 'Maria Lopez', at: '2026-12-15T18:00:00Z' } } }]) });
    show(<AuditLog />, '/audit-log');
    expect(await screen.findByText('Answers the request to renew of Dec 15, 2026')).toBeInTheDocument();
  });

  test('compares only what is different', () => {
    const before = { enabled: true, settings: { weeks: 4, periods: { morning: { from: '08:00' } } }, renewsOn: '2026-12-31' };
    const after = { enabled: false, settings: { weeks: 4, periods: { morning: { from: '09:00' } } }, renewsOn: '2027-01-31' };
    expect(changesOf({ before, after, targetType: 'opportunity_rule' })).toEqual([
      { label: 'Enabled', before: 'yes', after: 'no' },
      { label: 'Periods, morning, from', before: '08:00', after: '09:00' },
      { label: 'Renews on', before: 'Dec 31, 2026', after: 'Jan 31, 2027' },
    ]);
    expect(changesOf({ before: null, after: { plan: 'Club', status: 'TRIALING' }, targetType: 'subscription' })).toEqual([{ label: 'Plan', after: 'Club' }, { label: 'Status', after: 'Trial' }]);
  });
});

describe('the password', () => {
  const fill = async (user: ReturnType<typeof show>) => {
    await user.type(await screen.findByLabelText('Current password'), 'old-secret-1234');
    await user.type(screen.getByLabelText('New password'), 'new-secret-5678');
    await user.type(screen.getByLabelText('New password again'), 'new-secret-5678');
    await user.click(await button('Change password'));
  };

  test('is changed, and the fields are emptied', async () => {
    const { changes, calls } = fakeApi({ 'POST /me/password': undefined });
    await fill(show(<Account />));
    await toast('Your password is changed.');
    expect(changes()).toEqual([{ method: 'POST', path: '/me/password', query: {}, body: { currentPassword: 'old-secret-1234', newPassword: 'new-secret-5678', confirmPassword: 'new-secret-5678' } }]);
    for (const label of ['Current password', 'New password', 'New password again']) expect(screen.getByLabelText(label)).toHaveValue('');
    // The date on the page is read again.
    await waitFor(() => expect(calls.filter((c) => c.path === '/me')).toHaveLength(2));
  });

  test('shows a problem at its field', async () => {
    const message = 'This is not your current password.';
    fakeApi({ 'POST /me/password': new Refusal(422, { message, fieldErrors: { currentPassword: message } }) });
    await fill(show(<Account />));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByLabelText('Current password')).toBeInvalid();
  });
});

test('days stay the same day everywhere, and prices read like prices', () => {
  expect(formatDay('2026-12-31')).toBe('Dec 31, 2026');
  expect(formatDay(null)).toBe('–');
  expect([dayBefore('2027-01-01'), dayBefore('2028-03-01')]).toEqual(['2026-12-31', '2028-02-29']);
  expect([startOfDay('2026-12-31'), startOfDay('2026-12-31', 1), startOfDay(''), startOfDay('nonsense')]).toEqual(['2026-12-31T08:00:00.000Z', '2027-01-01T08:00:00.000Z', undefined, undefined]);
  expect(formatPrice({ price: 120, currency: 'USD', interval: 'MONTH', intervalCount: 1 })).toBe('$120 per month');
  expect(formatPrice({ price: 99.5, currency: 'USD', interval: 'YEAR', intervalCount: 2 })).toBe('$99.50 per 2 years');
});
