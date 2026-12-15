import { createServer } from 'node:http';

import { buildApp } from './app.ts';
import { readConfig, type Config } from './config/env.ts';
import { createDatabase } from './db/client.ts';
import { startSchedule } from './jobs/schedule.ts';
import { createMailer } from './mail/mailer.ts';

function loadConfig(): Config {
  try {
    return readConfig();
  } catch (error) {
    // Before the logger exists. The message names the variables but not their values.
    console.error((error as Error).message);
    process.exit(1);
  }
}

const config = loadConfig();
const db = createDatabase(config.database);
const { app, log, jobs, settle } = await buildApp({ config, db, mailer: createMailer(config) });

// A client that sends its request very slowly must not hold a connection open.
const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, app);

if (config.production && !config.database.ssl) log.warn('DATABASE_SSL is "disable": the connection to the database is not encrypted');

server.on('error', (err) => {
  log.fatal({ err }, 'The server could not start');
  process.exit(1);
});
server.listen(config.port, config.host, () => log.info({ host: config.host, port: config.port }, 'Listening'));
const schedule = startSchedule(jobs, log);
if (config.production && !config.mail.operator) log.warn('OPERATOR_EMAIL is not set: nobody is told about new sign-ups, demo and quote requests');

/** Finishes open requests and emails first, then closes the database connections. */
async function stop() {
  log.info('Stopping');
  await new Promise((resolve) => server.close(resolve));
  await schedule.stop();
  await settle();
  await db.$client.end();
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void stop());
