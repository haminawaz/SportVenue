import { buildApp } from '../app.ts';
import { readConfig } from '../config/env.ts';
import { createDatabase } from '../db/client.ts';
import { rootCause } from '../db/errors.ts';
import { createMailer } from '../mail/mailer.ts';
import { formatPrice } from '../modules/billing/service.ts';

/**
 * Renews a facility's plan on the terms it already has, once its payment has
 * arrived, until there is an admin screen for it:
 *   npm run plan:renew -- owner@example.com "Your name"
 * Also turns a trial into the paid plan. The name is written down with the change.
 */
const [email, actor] = process.argv.slice(2).map((text) => text.trim());

try {
  if (!email || !actor) throw new Error('Usage: npm run plan:renew -- owner@example.com "Your name"');
  const config = readConfig();
  const db = createDatabase(config.database);
  const { billing } = await buildApp({ config: { ...config, logLevel: 'warn' }, db, mailer: createMailer(config) });
  const terms = await billing.renew(email.toLowerCase(), actor);
  if (!terms) throw new Error(`There is no owner with the email ${email}.`);
  console.log(`${email} is renewed on ${terms.plan}, ${formatPrice(terms)}. The next renewal is on ${terms.renewsOn}.`);
  await db.$client.end();
} catch (error) {
  console.error(rootCause(error).message);
  process.exitCode = 1;
}
