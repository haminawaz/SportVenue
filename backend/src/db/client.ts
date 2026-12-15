import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';

import type { Config } from '../config/env.ts';
import * as schema from './schema/index.ts';

export type Database = NodePgDatabase<typeof schema> & { $client: pg.Pool };

/** Full certificate and host name checks. For a private CA, set NODE_EXTRA_CA_CERTS. */
export const sslOptions = (ssl: boolean) => (ssl ? { rejectUnauthorized: true } : false);

/** The one connection pool. It connects when first used and replaces broken connections by itself. */
export function createDatabase({ url, ssl, poolMax }: Config['database']): Database {
  const pool = new pg.Pool({
    connectionString: url,
    ssl: sslOptions(ssl),
    max: poolMax,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    application_name: 'sportvenue-backend',
  });
  // The pool listens for errors only while a connection is idle. Losing one in
  // use would otherwise end the process; the query that was running reports it.
  pool.on('connect', (client) => client.on('error', () => {}));
  return drizzle(pool, { schema });
}

export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

/**
 * Runs queries together: all of them apply, or none. Use this instead of
 * db.transaction(), which never returns the connection to the pool when it is
 * lost as the transaction begins.
 */
export async function inTransaction<T>(db: Database, run: (tx: Transaction) => Promise<T>): Promise<T> {
  const client = await db.$client.connect();
  try {
    return await drizzle(client, { schema }).transaction(run);
  } finally {
    client.release();
  }
}
