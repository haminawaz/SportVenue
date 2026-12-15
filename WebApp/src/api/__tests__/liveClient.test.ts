/** What the client really sends to the live API. */
vi.hoisted(() => {
  process.env.NEXT_PUBLIC_USE_MOCKS = '0';
  process.env.NEXT_PUBLIC_API_URL = 'http://api.test';
});

import { courtsService } from '@/features/courts/api';

const fetchMock = vi.fn((url: string, init: RequestInit) => {
  void url;
  void init;
  return Promise.resolve(new Response('{}', { status: 200 }));
});
const sentBody = () => JSON.parse(String(fetchMock.mock.calls.at(-1)![1].body)) as unknown;

beforeEach(() => vi.stubGlobal('fetch', fetchMock));

const court = { name: 'Court 1', sport: 'Padel', surface: undefined, indoor: true, status: 'ACTIVE', hourlyRate: 48, slotMinutes: 60, notes: 'New net' } as const;

test('a field cleared in an edit form reaches the server as null, so it is really cleared', async () => {
  await courtsService.update('c1', court);
  expect(sentBody()).toEqual({ ...court, surface: null });
});

test('a field left empty when creating is simply not sent', async () => {
  await courtsService.create(court);
  expect(sentBody()).not.toHaveProperty('surface');
});
