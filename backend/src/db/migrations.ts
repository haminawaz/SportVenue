import { fileURLToPath } from 'node:url';

import { drizzle } from 'drizzle-orm/node-postgres';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

import { sslOptions } from './client.ts';

const FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

/** Any fixed number: it makes two deployments that start together take turns. */
const MIGRATION_LOCK = 7_202_611;

/**
 * Before the first release, nine development migrations were merged into the
 * one initial migration. It carries the time of the last of them, so Drizzle,
 * which compares times, counts a database that had all nine as up to date. One
 * that stopped before the last would get the initial migration on top of its
 * tables and fail halfway: this says why first, and changes nothing.
 */
export async function refuseUnfinishedOldHistory(client: pg.Client) {
  // A new database has no table yet, and PostgreSQL resolves a name before any condition around it, so ask first.
  const { rows: tracked } = await client.query<{ yes: boolean }>(`select to_regclass('drizzle.__drizzle_migrations') is not null as yes`);
  if (!tracked[0]!.yes) return;
  const { rows } = await client.query<{ last: string | null }>('select max(created_at)::text as last from drizzle.__drizzle_migrations');
  const last = rows[0]!.last;
  const [initial] = readMigrationFiles({ migrationsFolder: FOLDER });
  if (last && Number(last) < initial!.folderMillis) {
    throw new Error('This database was made by an earlier development version and is missing some of its migrations. Nothing was changed. Bring it up to date with commit 24a1465 first, or create a new database: see "Upgrade a development database" in backend/README.md.');
  }
}

/** Applies every migration in /drizzle that this database does not have yet. Never resets or drops anything itself. */
export async function runMigrations({ url, ssl }: { url: string; ssl: boolean }) {
  const client = new pg.Client({ connectionString: url, ssl: sslOptions(ssl), connectionTimeoutMillis: 5_000 });
  await client.connect();
  try {
    await client.query('select pg_advisory_lock($1)', [MIGRATION_LOCK]);
    await refuseUnfinishedOldHistory(client);
    await migrate(drizzle(client), { migrationsFolder: FOLDER });
  } finally {
    // Closing the connection also releases the lock.
    await client.end();
  }
}
