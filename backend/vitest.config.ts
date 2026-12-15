import { defineConfig } from 'vitest/config';

/**
 * Globals, like the web app. On Windows, importing from 'vitest' fails when the
 * terminal's drive letter is lower case, which is how VS Code opens it.
 */
export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', globals: true, include: ['src/**/*.test.ts'] } },
      {
        test: {
          name: 'integration',
          globals: true,
          include: ['test/**/*.test.ts'],
          globalSetup: ['test/support/globalSetup.ts'],
          // The files share one database, so they take turns.
          fileParallelism: false,
          // Some tests hash dozens of passwords, which is slow on a busy machine.
          testTimeout: 30_000,
        },
      },
    ],
  },
});
