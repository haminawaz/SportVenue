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
    env: { NEXT_PUBLIC_API_URL: 'http://api.test' },
    testTimeout: 30_000,
    // Thousands of small icon files: bundle them once.
    deps: { optimizer: { client: { enabled: true, include: ['@phosphor-icons/react'], exclude: ['react', 'react-dom'] } } },
  },
});
