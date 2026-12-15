import { runMigrations } from '../../src/db/migrations.ts';
import { testEnv } from './env.ts';

/** Brings the test database up to date with the same migrations, run by the same role, as everywhere else. */
export default async function setup() {
  await runMigrations({ url: testEnv().owner, ssl: false });
}
