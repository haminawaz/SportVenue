import { buildApp } from '../app.ts';
import { readConfig } from '../config/env.ts';
import { createDatabase } from '../db/client.ts';
import { rootCause } from '../db/errors.ts';
import { createMailer } from '../mail/mailer.ts';

/**
 * Approves an owner who signed up, until there is an admin screen for it:
 *   npm run owner:activate -- owner@example.com "Your name"
 * If there is an approved plan for new facilities, their trial starts now.
 */
const email = process.argv[2]?.trim().toLowerCase();
/** Written down with the terms their trial gives them. */
const actor = process.argv[3]?.trim() || undefined;

try {
  if (!email) throw new Error('Add the email of the owner: npm run owner:activate -- owner@example.com "Your name"');
  const config = readConfig();
  const db = createDatabase(config.database);
  const { auth } = await buildApp({ config: { ...config, logLevel: 'warn' }, db, mailer: createMailer(config) });
  const result = await auth.activate(email, actor);
  if (!result) throw new Error(`Nobody with the email ${email} is waiting for approval.`);
  console.log(`${email} is active. They were emailed a link to choose a password.`);
  console.log(
    result.plan
      ? `Their trial of ${result.plan.name} has started and covers them until ${result.plan.trialEnds}.`
      : 'They have no plan, because no approved plan is marked for sign-ups. Until they get one with plan:assign, they have no limits.',
  );
  if (!result.emailConfirmed) console.log('They had not confirmed this address yet. Opening that link will do it.');
  await db.$client.end();
} catch (error) {
  console.error(rootCause(error).message);
  process.exitCode = 1;
}
