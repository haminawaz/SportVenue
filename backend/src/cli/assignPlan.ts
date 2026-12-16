import { buildApp } from '../app.ts';
import { readConfig } from '../config/env.ts';
import { createDatabase } from '../db/client.ts';
import { rootCause } from '../db/errors.ts';
import { createMailer } from '../mail/mailer.ts';
import { formatPrice } from '../modules/billing/service.ts';

/**
 * Gives a facility a plan with the terms it has now, until there is an admin
 * screen for it. To go on with the terms a facility already has, use plan:renew.
 *
 *   npm run plan:assign -- owner@example.com "Club" active "Your name"
 * "trial" starts a new trial instead. The name is written down with the change.
 */
const [email, plan, as, actor] = process.argv.slice(2).map((text) => text.trim());
const KINDS = { trial: 'TRIALING', active: 'ACTIVE' } as const;

try {
  if (!email || !plan || !actor || (as !== 'trial' && as !== 'active')) throw new Error('Usage: npm run plan:assign -- owner@example.com "Plan name" active|trial "Your name"');
  const config = readConfig();
  const db = createDatabase(config.database);
  const { billing } = await buildApp({ config: { ...config, logLevel: 'warn' }, db, mailer: createMailer(config) });
  const terms = await billing.assign(email.toLowerCase(), plan, KINDS[as], actor);
  if (!terms) throw new Error(`There is no owner with the email ${email}.`);
  console.log(`${email} is now on ${terms.plan}: ${formatPrice(terms)}, up to ${terms.courtsLimit} courts, ${as === 'trial' ? 'trial until' : 'renews on'} ${terms.renewsOn}.`);
  await db.$client.end();
} catch (error) {
  console.error(rootCause(error).message);
  process.exitCode = 1;
}
