import { fileURLToPath } from 'node:url';

import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

import { sslOptions } from './client.ts';

/** Any fixed number: it makes two deployments that start together take turns. */
const MIGRATION_LOCK = 7_202_611;

/** Applies every migration in /drizzle that this database does not have yet. Never resets or drops anything itself. */
export async function runMigrations({ url, ssl }: { url: string; ssl: boolean }) {
  const client = new pg.Client({ connectionString: url, ssl: sslOptions(ssl), connectionTimeoutMillis: 5_000 });
  await client.connect();
  try {
    await client.query('select pg_advisory_lock($1)', [MIGRATION_LOCK]);
    await migrate(drizzle(client), { migrationsFolder: fileURLToPath(new URL('../../drizzle', import.meta.url)) });
  } finally {
    // Closing the connection also releases the lock.
    await client.end();
  }
}
