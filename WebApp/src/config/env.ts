/**
 * The seeded mock server answers instead of the backend when
 * NEXT_PUBLIC_USE_MOCKS is '1' or 'true', or when NEXT_PUBLIC_API_URL is empty
 * and NEXT_PUBLIC_USE_MOCKS is not '0' or 'false'. Hosted demos rely on that.
 * Development uses the backend: .env.development sets both.
 */
const rawUseMocks = process.env.NEXT_PUBLIC_USE_MOCKS;

export const USE_MOCKS =
  rawUseMocks === '1' ||
  rawUseMocks === 'true' ||
  (!process.env.NEXT_PUBLIC_API_URL && rawUseMocks !== '0' && rawUseMocks !== 'false');

export const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? '';
