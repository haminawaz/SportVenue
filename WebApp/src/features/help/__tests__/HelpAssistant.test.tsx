import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_USE_MOCKS = '1';
});
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));
vi.mock('@/session/SessionProvider', () => {
  const session = { user: { firstName: 'John' }, facility: { timezone: 'America/Chicago', currency: 'USD' } };
  return { useSession: () => ({ session }), useAuth: () => ({ session }) };
});
// the mock backend answers at once in tests
vi.mock('@/dev/mockServer/util', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/dev/mockServer/util')>()), wait: () => Promise.resolve() }));

import { configureApiAuth } from '@/api/client';
import { handleMockRequest } from '@/dev/mockServer';
import { HELP_CHAT_LIMIT, type HelpChat, type HelpChatSummary } from '@/domain/types';
import { FormActions } from '@/ui/Page';

import { HelpAssistant } from '../HelpAssistant';
import { DATA_TOPICS, HELP_MODULES } from '../helpFunctions';
import { HELP_TOPICS } from '../helpTopics';

let token = '';
const api = (method: string, path: string, body?: unknown) => handleMockRequest({ method, path, query: {}, body, token });

beforeAll(async () => {
  ({ accessToken: token } = (await handleMockRequest({
    method: 'POST',
    path: '/api/auth/sign-in',
    query: {},
    body: { email: 'john@baselinepadel.example', password: 'sportvenue123' },
    token: null,
  })) as { accessToken: string });
  configureApiAuth({ getAccessToken: () => token, onUnauthorized: () => {} });
});

// every test starts with no saved chats
beforeEach(async () => {
  for (const c of (await api('GET', '/api/help/chats')) as HelpChatSummary[]) await api('DELETE', `/api/help/chats/${c.id}`);
});

function show(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const SLOW = { timeout: 5000 };

const fold = (name: RegExp) => screen.getByRole('button', { name, expanded: undefined });
const isOpen = (el: HTMLElement) => el.getAttribute('aria-expanded') === 'true';

/** Open "Choose a topic" if folded, pick the area, open the fold that holds the question, then ask it. */
async function pick(user: ReturnType<typeof userEvent.setup>, area: string, question: string) {
  if (!isOpen(fold(/^Choose a topic/))) await user.click(fold(/^Choose a topic/));
  const button = within(screen.getByRole('group', { name: 'Topics' })).getByRole('button', { name: area });
  if (button.getAttribute('aria-pressed') !== 'true') await user.click(button);
  for (const f of [/^Look up records/, /^How to/]) {
    if (screen.queryByRole('button', { name: question })) break;
    const b = screen.queryByRole('button', { name: f });
    if (b && !isOpen(b)) await user.click(b);
  }
  await user.click(screen.getByRole('button', { name: question }));
}

const questionText = (id: string) => [...DATA_TOPICS, ...HELP_TOPICS].find((t) => t.id === id)!.question;

describe('help assistant', () => {
  it('opens with "Choose a topic"; a topic shows its records open and its how-tos folded', async () => {
    const user = userEvent.setup();
    show(<HelpAssistant />);
    const launcher = screen.getByRole('button', { name: 'Help' });
    expect(launcher).toHaveAttribute('aria-expanded', 'false');
    await user.click(launcher);
    const dialog = screen.getByRole('dialog', { name: 'SportVenue help' });
    expect(within(dialog).getByText(/Hi John!/)).toBeInTheDocument();
    expect(fold(/^Choose a topic/)).toHaveAttribute('aria-expanded', 'true');
    const areas = within(dialog).getByRole('group', { name: 'Topics' });
    expect(within(areas).getAllByRole('button').map((b) => b.textContent)).toEqual(['Payments', 'Bookings', 'Courts', 'Pricing', 'Customers']);
    // nothing is listed until a topic is picked
    expect(within(dialog).queryByRole('button', { name: 'Show payment records' })).not.toBeInTheDocument();

    for (const m of HELP_MODULES) {
      await user.click(within(areas).getByRole('button', { name: m.label }));
      expect(within(areas).getByRole('button', { name: m.label })).toHaveAttribute('aria-pressed', 'true');
      const records = m.questions.filter((id) => DATA_TOPICS.some((t) => t.id === id));
      const howtos = m.questions.filter((id) => HELP_TOPICS.some((t) => t.id === id));
      expect(fold(/^Look up records/)).toHaveAttribute('aria-expanded', 'true');
      expect(fold(/^How to/)).toHaveAttribute('aria-expanded', 'false');
      for (const id of records) expect(within(dialog).getByRole('button', { name: questionText(id) })).toBeInTheDocument();
      for (const id of howtos) expect(within(dialog).queryByRole('button', { name: questionText(id) })).not.toBeInTheDocument();
      // the arrow opens and closes each fold
      await user.click(fold(/^How to/));
      for (const id of howtos) expect(within(dialog).getByRole('button', { name: questionText(id) })).toBeInTheDocument();
      await user.click(fold(/^Look up records/));
      for (const id of records) expect(within(dialog).queryByRole('button', { name: questionText(id) })).not.toBeInTheDocument();
    }
    // picking the open topic again folds it away, and the arrow folds the whole picker
    await user.click(within(areas).getByRole('button', { name: 'Customers' }));
    expect(screen.queryByRole('button', { name: /^Look up records/ })).not.toBeInTheDocument();
    await user.click(fold(/^Choose a topic/));
    expect(within(dialog).queryByRole('group', { name: 'Topics' })).not.toBeInTheDocument();
  });

  it('folds the topics once a question is asked, so the answer stays in view', async () => {
    const user = userEvent.setup();
    show(<HelpAssistant />);
    await user.click(screen.getByRole('button', { name: 'Help' }));
    await pick(user, 'Payments', 'Who owes me money right now?');
    const log = screen.getByRole('log');
    expect(await within(log).findByText(/is still owed on/, undefined, SLOW)).toBeInTheDocument();
    expect(fold(/^Choose a topic/)).toHaveAttribute('aria-expanded', 'false');
    expect(within(log).queryByRole('group', { name: 'Topics' })).not.toBeInTheDocument();
    // one click brings them back, with the last topic still picked
    await user.click(fold(/^Choose a topic/));
    expect(within(screen.getByRole('group', { name: 'Topics' })).getByRole('button', { name: 'Payments' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('asks for dates, then answers payment records from live data', async () => {
    const user = userEvent.setup();
    show(<HelpAssistant />);
    await user.click(screen.getByRole('button', { name: 'Help' }));
    await pick(user, 'Payments', 'Show payment records');
    const log = screen.getByRole('log');
    expect(await within(log).findByText('Which dates should I look at?', undefined, SLOW)).toBeInTheDocument();
    await user.click(within(screen.getByRole('group', { name: 'Choose dates' })).getByRole('button', { name: 'This month' }));
    expect(await within(log).findByText(/received in \d+ payments?/, undefined, SLOW)).toBeInTheDocument();
    expect(within(log).getByRole('link', { name: 'Open Payments' })).toHaveAttribute('href', '/payments?tab=history');
    // the chat was saved with its first question as the title
    await waitFor(async () => expect(((await api('GET', '/api/help/chats')) as HelpChatSummary[])[0]?.title).toBe('Show payment records'), SLOW);
  });

  it('answers a question that needs no dates straight away', async () => {
    const user = userEvent.setup();
    show(<HelpAssistant />);
    await user.click(screen.getByRole('button', { name: 'Help' }));
    await pick(user, 'Payments', 'Who owes me money right now?');
    const log = screen.getByRole('log');
    expect(await within(log).findByText(/is still owed on \d+ bookings?/, undefined, SLOW)).toBeInTheDocument();
    expect(within(log).getByRole('link', { name: 'Open Payments' })).toHaveAttribute('href', '/payments?tab=outstanding');
  });

  it('looks up courts, rates and discounts, regulars and customer balances', async () => {
    const user = userEvent.setup();
    show(<HelpAssistant />);
    await user.click(screen.getByRole('button', { name: 'Help' }));
    const log = () => screen.getByRole('log');
    const cases: [string, string, RegExp, string][] = [
      ['Courts', 'Show my courts', /active/, 'Open Courts'],
      ['Pricing', 'Show my rates and discounts', /discounts? (is|are) active/, 'Open Pricing'],
      ['Customers', 'Show my regulars', /play every week/, 'Open Customers'],
      ['Customers', 'Which customers owe money?', /The largest balances:/, 'Open Customers'],
    ];
    for (const [area, question, answer, link] of cases) {
      await pick(user, area, question);
      expect(await within(log()).findByText(answer, undefined, SLOW)).toBeInTheDocument();
      expect(within(log()).getAllByRole('link', { name: link }).length).toBeGreaterThan(0);
    }
  });

  it('still answers how-to questions in steps', async () => {
    const user = userEvent.setup();
    show(<HelpAssistant />);
    await user.click(screen.getByRole('button', { name: 'Help' }));
    await pick(user, 'Payments', 'How do I record a payment?');
    expect(await within(screen.getByRole('log')).findByText('Click Record on the booking.', undefined, SLOW)).toBeInTheDocument();
  });

  it('keeps chats: history lists them, a new chat starts empty, and an old one reopens and can be deleted', async () => {
    const user = userEvent.setup();
    show(<HelpAssistant />);
    await user.click(screen.getByRole('button', { name: 'Help' }));
    await pick(user, 'Payments', 'Who owes me money right now?');
    await within(screen.getByRole('log')).findByText(/is still owed/, undefined, SLOW);
    await waitFor(async () => expect(((await api('GET', '/api/help/chats')) as HelpChatSummary[]).length).toBe(1), SLOW);

    await user.click(screen.getByRole('button', { name: 'New chat' }));
    expect(within(screen.getByRole('log')).queryByText(/is still owed/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Chat history' }));
    const reopen = await screen.findByRole('button', { name: /^Who owes me money right now\?/ }, SLOW);
    expect(screen.getByText(/1 of 10 chats/)).toBeInTheDocument();
    await user.click(reopen);
    expect(await within(screen.getByRole('log')).findByText(/is still owed/, undefined, SLOW)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Chat history' }));
    await user.click(await screen.findByRole('button', { name: 'Delete chat: Who owes me money right now?' }, SLOW));
    expect(await screen.findByText(/No chats yet/, undefined, SLOW)).toBeInTheDocument();
  });

  it('stops at 10 chats: New chat explains the limit, and deleting one makes room again', async () => {
    for (let i = 1; i <= HELP_CHAT_LIMIT; i++) {
      const chat = (await api('POST', '/api/help/chats', { title: `Old chat ${i}` })) as HelpChat;
      await api('POST', `/api/help/chats/${chat.id}/messages`, { messages: [{ from: 'owner', kind: 'question', topic: 'owed' }, { from: 'assistant', kind: 'answer', topic: 'owed' }] });
    }
    const user = userEvent.setup();
    show(<HelpAssistant />);
    await user.click(screen.getByRole('button', { name: 'Help' }));
    // it picks up the most recent chat
    await within(screen.getByRole('log')).findByText(/is still owed/, undefined, SLOW);

    await user.click(screen.getByRole('button', { name: 'New chat' }));
    const alert = await screen.findByRole('alert', undefined, SLOW);
    expect(alert).toHaveTextContent("You've reached the 10-chat limit");
    expect(alert).toHaveTextContent('Delete a chat you no longer need to start a new one.');
    expect(screen.getByText(/10 of 10 chats saved\. Delete one to start a new chat\./)).toBeInTheDocument();
    // nothing was deleted on the owner's behalf
    expect(((await api('GET', '/api/help/chats')) as HelpChatSummary[]).length).toBe(HELP_CHAT_LIMIT);

    await user.click(screen.getByRole('button', { name: 'Delete chat: Old chat 1' }));
    expect(await screen.findByText("There's room for a new chat", undefined, SLOW)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Start a new chat' }));
    expect(within(screen.getByRole('log')).queryByText(/is still owed/)).not.toBeInTheDocument();
    await pick(user, 'Courts', 'Show my courts');
    await waitFor(async () => expect(((await api('GET', '/api/help/chats')) as HelpChatSummary[]).length).toBe(HELP_CHAT_LIMIT), SLOW);
  });

  it('closes on Esc, also after a question, and gives focus back to the launcher', async () => {
    const user = userEvent.setup();
    show(<HelpAssistant />);
    await user.click(screen.getByRole('button', { name: 'Help' }));
    expect(screen.getByRole('dialog')).toHaveFocus();
    await pick(user, 'Bookings', 'How do I add a booking?');
    expect(screen.getByRole('dialog')).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Help' })).toHaveFocus();
  });

  it('floats above a form save bar instead of covering it', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(64);
    const { unmount } = show(
      <>
        <FormActions>
          <button type="button">Save</button>
        </FormActions>
        <HelpAssistant />
      </>,
    );
    expect(screen.getByRole('button', { name: 'Help' }).style.bottom).toContain('84px');
    unmount();
    height.mockRestore();
    show(<HelpAssistant />);
    expect(screen.getByRole('button', { name: 'Help' }).style.bottom).toContain('20px');
  });
});
