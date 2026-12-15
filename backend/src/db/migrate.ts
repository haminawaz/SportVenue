import { readMigrationConfig } from '../config/env.ts';
import { rootCause } from './errors.ts';
import { runMigrations } from './migrations.ts';

try {
  await runMigrations(readMigrationConfig());
  console.log('Migrations are up to date.');
} catch (error) {
  console.error(`Migration failed. ${rootCause(error).message}`);
  process.exitCode = 1;
}
