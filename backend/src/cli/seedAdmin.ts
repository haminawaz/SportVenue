import { readSeedConfig } from '../config/env.ts';
import { rootCause } from '../db/errors.ts';
import { seedSuperAdmin } from '../modules/admin/seed.ts';

/**
 * Creates the one Super Admin account, from SUPER_ADMIN_EMAIL and
 * SUPER_ADMIN_PASSWORD:
 *   npm run admin:seed
 * It can be run again and again: an account that exists is left as it is. If
 * its password is lost, this replaces it:
 *   npm run admin:seed -- --reset-password
 */
const DONE = {
  created: 'The Super Admin account is created. Remove SUPER_ADMIN_PASSWORD from where you put it: the server does not need it.',
  exists: 'There is already a Super Admin account. Nothing was changed.',
  reset: 'The email and password of the Super Admin are replaced, and every session is ended. Remove SUPER_ADMIN_PASSWORD from where you put it.',
};

try {
  const result = await seedSuperAdmin({ ...readSeedConfig(), resetPassword: process.argv.includes('--reset-password') });
  console.log(DONE[result]);
} catch (error) {
  console.error(rootCause(error).message);
  process.exitCode = 1;
}
