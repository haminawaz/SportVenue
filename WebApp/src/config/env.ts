/** Mocks run when NEXT_PUBLIC_USE_MOCKS is on, or when NEXT_PUBLIC_API_URL is empty and mocks are not turned off. */
const rawUseMocks = process.env.NEXT_PUBLIC_USE_MOCKS;

export const USE_MOCKS =
  rawUseMocks === '1' ||
  rawUseMocks === 'true' ||
  (!process.env.NEXT_PUBLIC_API_URL && rawUseMocks !== '0' && rawUseMocks !== 'false');

export const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? '';
