import { ApiError } from '@/api/client';
import { HELP_CHAT_LIMIT, type HelpChat, type HelpChatSummary, type Page, type Payment } from '@/domain/types';
import { addDays, todayIn } from '@/lib/datetime';

import { handleMockRequest } from '..';

type Method = 'GET' | 'POST' | 'DELETE';

async function signIn(email: string) {
  const { accessToken } = (await handleMockRequest({ method: 'POST', path: '/api/auth/sign-in', query: {}, body: { email, password: 'sportvenue123' }, token: null })) as {
    accessToken: string;
  };
  return <T,>(method: Method, path: string, body?: unknown, query: Record<string, unknown> = {}) =>
    handleMockRequest({ method, path, query, body, token: accessToken }) as Promise<T>;
}

async function expectStatus(p: Promise<unknown>, status: number) {
  await expect(p).rejects.toBeInstanceOf(ApiError);
  await p.catch((e: ApiError) => expect(e.status).toBe(status));
}

describe('help chats (mock backend)', () => {
  test('refuses an 11th chat instead of deleting one, and allows it again after the owner deletes a chat', async () => {
    const api = await signIn('john@baselinepadel.example');
    const first = await api<HelpChat>('POST', '/api/help/chats', { title: 'Chat 1' });
    for (let i = 2; i <= HELP_CHAT_LIMIT; i++) await api<HelpChat>('POST', '/api/help/chats', { title: `Chat ${i}` });

    const refused = api('POST', '/api/help/chats', { title: 'Chat 11' });
    await expectStatus(refused, 409);
    await refused.catch((e: ApiError) => expect(e.code).toBe('HELP_CHAT_LIMIT'));
    const list = await api<HelpChatSummary[]>('GET', '/api/help/chats');
    expect(list).toHaveLength(HELP_CHAT_LIMIT);
    // nothing was removed on the owner's behalf
    expect((await api<HelpChat>('GET', `/api/help/chats/${first.id}`)).title).toBe('Chat 1');

    await api('DELETE', `/api/help/chats/${first.id}`);
    expect((await api<HelpChat>('POST', '/api/help/chats', { title: 'Chat 11' })).title).toBe('Chat 11');

    // leave the history empty for the tests below
    for (const c of await api<HelpChatSummary[]>('GET', '/api/help/chats')) await api('DELETE', `/api/help/chats/${c.id}`);
  }, 30_000);

  test('stores questions and dates, never figures, and checks what it is given', async () => {
    const api = await signIn('john@baselinepadel.example');
    const chat = await api<HelpChat>('POST', '/api/help/chats', { title: 'Show payment records' });
    const saved = await api<HelpChat>('POST', `/api/help/chats/${chat.id}/messages`, {
      messages: [
        { from: 'owner', kind: 'question', topic: 'payments' },
        { from: 'assistant', kind: 'ask-dates', topic: 'payments' },
        { from: 'owner', kind: 'dates', startDate: '2026-11-01', endDate: '2026-11-07', label: 'Nov 1 - Nov 7' },
        { from: 'assistant', kind: 'answer', topic: 'payments', startDate: '2026-11-01', endDate: '2026-11-07' },
      ],
    });
    expect(saved.messages.map((m) => m.kind)).toEqual(['question', 'ask-dates', 'dates', 'answer']);
    expect(saved.messages.every((m) => m.id && m.at)).toBe(true);
    const list = await api<HelpChatSummary[]>('GET', '/api/help/chats');
    expect(list.find((c) => c.id === chat.id)?.messageCount).toBe(4);

    await expectStatus(api('POST', `/api/help/chats/${chat.id}/messages`, { messages: [{ from: 'owner', kind: 'answer', topic: 'x' }] }), 422);
    await expectStatus(api('POST', `/api/help/chats/${chat.id}/messages`, { messages: [{ from: 'owner', kind: 'dates', startDate: '2026-11-09', endDate: '2026-11-01', label: 'x' }] }), 422);
    await expectStatus(api('POST', `/api/help/chats/${chat.id}/messages`, { messages: [] }), 422);

    await api('DELETE', `/api/help/chats/${chat.id}`);
    await expectStatus(api('GET', `/api/help/chats/${chat.id}`), 404);
  }, 30_000);

  test("an owner never sees another owner's chats", async () => {
    const john = await signIn('john@baselinepadel.example');
    const emma = await signIn('emma@greenlinearena.example');
    const chat = await john<HelpChat>('POST', '/api/help/chats', { title: 'Private' });
    expect((await emma<HelpChatSummary[]>('GET', '/api/help/chats')).some((c) => c.id === chat.id)).toBe(false);
    await expectStatus(emma('GET', `/api/help/chats/${chat.id}`), 404);
  }, 30_000);
});

describe('payments date filter (mock backend)', () => {
  test('lists payments received in the dates and totals all of them', async () => {
    const api = await signIn('john@baselinepadel.example');
    const to = todayIn('America/Chicago');
    const from = addDays(to, -30);
    const page = await api<Page<Payment> & { totalAmount: number }>('GET', '/api/payments', undefined, { from, to, limit: 100 });
    expect(page.total).toBeGreaterThan(0);
    expect(page.items.every((p) => p.receivedAt.slice(0, 10) >= from && p.receivedAt.slice(0, 10) <= to)).toBe(true);
    const sum = Math.round(page.items.reduce((s, p) => s + p.amount, 0) * 100) / 100;
    if (page.total <= 100) expect(page.totalAmount).toBe(sum);
    // a small page still reports the total over every matching payment
    const small = await api<Page<Payment> & { totalAmount: number }>('GET', '/api/payments', undefined, { from, to, limit: 3 });
    expect(small.items).toHaveLength(3);
    expect(small.totalAmount).toBe(page.totalAmount);
    // no dates, no total (the list is unchanged for every other screen)
    expect((await api<Page<Payment> & { totalAmount?: number }>('GET', '/api/payments')).totalAmount).toBeUndefined();
  }, 30_000);
});
