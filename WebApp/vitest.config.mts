import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: { tsconfigPaths: true },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./vitest.setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    testTimeout: 30_000,
    // The icon package is thousands of small files, which take every test file
    // seconds to open (over a minute on a busy machine). Bundle it once and cache it.
    deps: { optimizer: { client: { enabled: true, include: ['@phosphor-icons/react'], exclude: ['react', 'react-dom'] } } },
  },
});
