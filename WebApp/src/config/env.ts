/** Mocks run when NEXT_PUBLIC_USE_MOCKS is on, or when NEXT_PUBLIC_API_URL is empty and mocks are not turned off. */
const rawUseMocks = process.env.NEXT_PUBLIC_USE_MOCKS;

export const USE_MOCKS =
  rawUseMocks === '1' ||
  rawUseMocks === 'true' ||
  (!process.env.NEXT_PUBLIC_API_URL && rawUseMocks !== '0' && rawUseMocks !== 'false');

// Without trailing slashes: paths start with one, and "//api" matches no route.
export const API_BASE_URL = (process.env.NEXT_PUBLIC_API_URL ?? '').replace(/\/+$/, '');

// Built into the pages. For the live API without its address, this stops the build instead of making a site where every request fails.
if (!USE_MOCKS && !URL.canParse(API_BASE_URL)) {
  throw new Error('Set NEXT_PUBLIC_API_URL to the address of the backend, for example https://api.your-domain. For a demo without a backend, set NEXT_PUBLIC_USE_MOCKS=1 instead.');
}
