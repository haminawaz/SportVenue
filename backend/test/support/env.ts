import { existsSync } from 'node:fs';

/**
 * The test database, from .env.test or the environment. Tests empty its
 * tables, so anything not named "..._test" is refused.
 */
export function testEnv() {
  if (existsSync('.env.test')) process.loadEnvFile('.env.test');
  const { DATABASE_URL: app, MIGRATION_DATABASE_URL: owner } = process.env;
  if (!app || !owner) throw new Error('Set DATABASE_URL and MIGRATION_DATABASE_URL in backend/.env.test. See "Tests" in README.md.');
  for (const url of [app, owner]) {
    if (!new URL(url).pathname.endsWith('_test')) throw new Error('Refusing to run: the tests empty every table, so the database name must end in "_test".');
  }
  return { app, owner };
}
