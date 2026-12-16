import '@testing-library/jest-dom/vitest';
import * as domMatchers from '@testing-library/jest-dom/matchers';
import { useSyncExternalStore } from 'react';

// With `globals: true`, this Vitest hands tests a global `expect` that is not
// the one `@testing-library/jest-dom/vitest` extends, so extend it as well.
(globalThis as { expect?: { extend: (matchers: typeof domMatchers) => void } }).expect?.extend(domMatchers);

// Far from UTC, so a day that is read in the wrong zone shows up.
process.env.TZ = 'America/Los_Angeles';

// jsdom has the element but not its methods.
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  if (!this.open) return;
  this.open = false;
  queueMicrotask(() => this.dispatchEvent(new Event('close')));
};

/** The router of Next, on the address of jsdom. */
const listeners = new Set<() => void>();
const replaceState = window.history.replaceState.bind(window.history);
window.history.replaceState = (...args) => {
  replaceState(...args);
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const go = (url: string) => window.history.replaceState(null, '', url);
const router = { replace: go, push: go };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => useSyncExternalStore(subscribe, () => window.location.pathname),
  useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)),
}));

beforeEach(() => go('/'));
