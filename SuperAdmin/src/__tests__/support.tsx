import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';

import type { Dashboard, Owner, OwnerRow, Page, Plan } from '@/api/types';
import { Providers, SignedIn } from '@/session/Session';

export type Call = { method: string; path: string; query: Record<string, string>; body: unknown };
type Answer = unknown | ((call: Call) => unknown);

/** An answer that is not 200 or 204. */
export class Refusal {
  constructor(
    readonly status: number,
    readonly body: object = {},
  ) {}
}

export const ME = { email: 'root@sportvenue.example', passwordChangedAt: '2026-12-01T18:30:00.000Z' };
export const DASHBOARD: Dashboard = {
  owners: { total: 12, pending: 2, approved: 9, active: 8, suspended: 1, rejected: 1 },
  subscriptions: { trial: 3, active: 4, grace: 1, expired: 0, trialEnded: 0, cancelled: 1, none: 0 },
  waiting: { planRequests: 1, unapprovedPlans: 0 },
};
export const OWNER_ID = '11111111-1111-4111-8111-111111111111';
export const CLUB: Plan = { id: 'club', name: 'Club', price: 120, currency: 'USD', interval: 'MONTH', intervalCount: 1, trialDays: 14, graceDays: 7, courtsLimit: 6, active: true, approved: true, forSignUps: true, facilities: 3 };
export const ROW: OwnerRow = {
  id: OWNER_ID,
  name: 'Maria Lopez',
  email: 'maria@riverside.example',
  status: 'PENDING',
  emailConfirmed: true,
  registeredAt: '2026-12-10T15:00:00.000Z',
  facilityName: 'Riverside Padel',
  city: 'Austin',
  phase: 'NONE',
  ended: false,
  plan: null,
  renewsOn: null,
  lastDay: null,
  requestedAt: null,
  requestedPlan: null,
};
export const OWNER: Owner = {
  ...{ id: OWNER_ID, name: 'Maria Lopez', email: 'maria@riverside.example', status: 'ACTIVE', emailConfirmed: true, registeredAt: '2026-12-10T15:00:00.000Z', phone: '+15125550142' },
  facility: { name: 'Riverside Padel', sports: ['Padel'], address: '', city: 'Austin', state: 'TX', postalCode: null, country: 'US', phone: '', email: '', website: null, timezone: 'America/Chicago', signupCourts: '3-5', signupNote: null },
  courtsUsed: 2,
  subscription: {
    ...{ phase: 'ACTIVE', ended: false, plan: 'Club', planId: 'club', price: 120, currency: 'USD', interval: 'MONTH', intervalCount: 1, graceDays: 7, courtsLimit: 6 },
    ...{ renewsOn: '2027-01-10', lastDay: '2027-01-17', startedAt: '2026-12-10T15:00:00.000Z', version: '2026-12-10T15:00:00.123Z' },
  },
  request: null,
};
export const pageOf = <T,>(items: T[], total = items.length): Page<T> => ({ items, total, nextCursor: null });

/** Answers requests from a list such as { 'GET /plans': [...] }, and remembers what was asked. Anything else fails. */
export function fakeApi(answers: Record<string, Answer>) {
  const all: Record<string, Answer> = { 'GET /me': ME, 'GET /dashboard': DASHBOARD, ...answers };
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const { origin, pathname, searchParams } = new URL(url);
    expect([origin, pathname.startsWith('/api/admin/'), init.credentials]).toEqual(['http://api.test', true, 'include']);
    const call: Call = { method: init.method!, path: pathname.replace('/api/admin', ''), query: Object.fromEntries(searchParams), body: init.body ? JSON.parse(init.body as string) : undefined };
    calls.push(call);
    const key = `${call.method} ${call.path}`;
    if (!(key in all)) throw new Error(`Nothing answers ${key}`);
    const answer = typeof all[key] === 'function' ? (all[key] as (call: Call) => unknown)(call) : all[key];
    if (answer instanceof Error) throw answer;
    if (answer instanceof Refusal) return Response.json(answer.body, { status: answer.status });
    return answer === undefined ? new Response(null, { status: 204 }) : Response.json(answer);
  });
  return {
    calls,
    set: (key: string, answer: Answer) => void (all[key] = answer),
    /** Requests that change something. */
    changes: () => calls.filter((c) => c.method !== 'GET'),
    last: (path: string) => calls.filter((c) => c.path === path).at(-1),
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A page of the panel, signed in. */
export function show(page: ReactNode, address = '/') {
  window.history.replaceState(null, '', address);
  render(
    <Providers>
      <SignedIn>{page}</SignedIn>
    </Providers>,
  );
  return userEvent.setup();
}

export const button = (name: string | RegExp) => screen.findByRole('button', { name });
export const dialog = async () => within(await screen.findByRole('dialog'));
export const gone = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
export const toast = (text: string) => waitFor(() => expect(screen.getAllByRole('status').map((s) => s.textContent).join('\n')).toContain(text));
