import type { Config } from '../../config/env.ts';
import { inTransaction, type Database, type Transaction } from '../../db/client.ts';
import { omitNulls } from '../../db/sql.ts';
import { AppError, conflict, invalid } from '../../http/errors.ts';
import type { Owner } from '../../http/owner.ts';
import type { Background } from '../../lib/background.ts';
import { addDays, formatDay } from '../../lib/localTime.ts';
import { formatMoney } from '../../lib/money.ts';
import type { Limit, RateLimits } from '../../lib/rateLimits.ts';
import type { Mailer } from '../../mail/mailer.ts';
import { operatorNotice } from '../../mail/messages.ts';
import { countCourts } from '../courts/repository.ts';
import { findFacility, lockFacility } from '../facility/repository.ts';
import { addNotification } from '../notifications/repository.ts';
import type { NotificationService } from '../notifications/service.ts';
import * as repository from './repository.ts';

const REQUESTS_PER_FACILITY: Limit = { name: 'plan-request', points: 10, windowSeconds: 24 * 60 * 60 };

export const planEnded = (status: string) =>
  new AppError(403, 'PLAN_ENDED', `Your ${status === 'TRIALING' ? 'trial' : 'plan'} has ended, so you cannot add or change this. Your data is safe. Renew under Settings, Subscription and billing.`);

type Dependencies = { config: Config; db: Database; mailer: Mailer; limits: RateLimits; notifications: NotificationService; background: Background };

export type Terms = NonNullable<Awaited<ReturnType<typeof repository.findTerms>>>;
/** `check` runs before the change and can refuse it. `record` runs after it, in the same transaction. */
export type ChangeOptions = { check?: (tx: Transaction) => Promise<void>; record?: (tx: Transaction, change: { before: Terms | null; after: Terms }) => Promise<void> };

export type BillingService = ReturnType<typeof createBillingService>;

/** "$120 per month" or "$300 per 3 months". */
export function formatPrice({ price, currency, interval, intervalCount: n }: { price: number; currency: string; interval: 'MONTH' | 'YEAR'; intervalCount: number }) {
  const unit = interval === 'YEAR' ? 'year' : 'month';
  return `${formatMoney(price, currency)} per ${n === 1 ? unit : `${n} ${unit}s`}`;
}

/** A facility's plan. Nothing here charges a card: renewing is a request that a person decides on. */
export function createBillingService({ config, db, mailer, limits, notifications, background }: Dependencies) {
  /**
   * Changes a facility's terms and tells the owner what they are now, in the app
   * and by email. The change stands even if the email fails: `mailError` says so.
   */
  async function change(facilityId: string, apply: (tx: Transaction) => Promise<void>, describe: (after: Terms) => { title: string; body: string }, { check, record }: ChangeOptions = {}) {
    const { terms, news } = await inTransaction(db, async (tx) => {
      // Two changes to one facility take turns, so the second sees what the first did.
      await lockFacility(tx, facilityId);
      const before = await repository.findTerms(tx, facilityId);
      await check?.(tx);
      await apply(tx);
      const after = (await repository.findTerms(tx, facilityId))!;
      await record?.(tx, { before, after });
      const text = describe(after);
      await addNotification(tx, facilityId, { type: 'SYSTEM', ...text });
      return { terms: after, news: text };
    });
    const mailError = await notifications.email(facilityId, 'always', { ...news, path: '/settings/billing' }).then(
      () => null,
      (error: unknown) => error,
    );
    return { terms, mailError };
  }

  /** For the commands, where a person waits for the answer and should see that the email failed. */
  const orThrow = ({ terms, mailError }: Awaited<ReturnType<typeof change>>) => {
    if (mailError) throw mailError as Error;
    return terms;
  };

  const assignTo = (facilityId: string, plan: repository.Plan, as: 'TRIALING' | 'ACTIVE', actor: string, options?: ChangeOptions) =>
    change(
      facilityId,
      (tx) => repository.assignPlan(tx, facilityId, plan, { as, actor }),
      (after) => ({
        title: `Your plan is now ${after.plan}`,
        body: `${formatPrice(after)}, up to ${after.courtsLimit} ${after.courtsLimit === 1 ? 'court' : 'courts'}. ${as === 'TRIALING' ? `Your trial runs until ${formatDay(after.renewsOn)}.` : `It renews on ${formatDay(after.renewsOn)}.`}`,
      }),
      options,
    );

  const renewFor = (facilityId: string, actor: string, options?: ChangeOptions) =>
    change(
      facilityId,
      async (tx) => {
        if (!(await repository.renewTerms(tx, facilityId, actor))) throw conflict('This facility has no plan to renew. Give it one first.', 'NO_PLAN');
      },
      (after) => ({ title: `Your plan ${after.plan} is renewed`, body: `${formatPrice(after)}. The next renewal is on ${formatDay(after.renewsOn)}.` }),
      options,
    );

  const cancelFor = (facilityId: string, actor: string, options?: ChangeOptions) =>
    change(
      facilityId,
      async (tx) => {
        if (!(await repository.cancelTerms(tx, facilityId, actor))) throw conflict('There is no plan to cancel, or it is cancelled already.', 'NOTHING_TO_CANCEL');
      },
      (after) => ({
        title: `Your plan ${after.plan} is cancelled`,
        body: after.ended
          ? 'It has ended. Your data is safe: you can still see and export all of it. To go on, ask for a plan under Settings, Subscription and billing.'
          : `Everything keeps working through ${formatDay(addDays(after.renewsOn, -1))}. After that you can still see and export all your data, but not add anything new.`,
      }),
      options,
    );

  return {
    /** Throws once the trial or the plan is over, with its days of grace. A facility without a plan has no limits. */
    async requireCurrent(facilityId: string) {
      const terms = await repository.findTerms(db, facilityId);
      if (terms?.ended) throw planEnded(terms.status);
    },

    async subscription(owner: Owner) {
      const [terms, courtsUsed, invoices, request] = await Promise.all([
        repository.findTerms(db, owner.facilityId),
        countCourts(db, owner),
        repository.findInvoices(db, owner.facilityId),
        repository.findRequest(db, owner),
      ]);
      const shared = { courtsUsed, invoices, ...(request && { request: omitNulls(request) }) };
      if (!terms) return { status: 'NONE' as const, ended: false, ...shared };
      const { cardBrand: brand, cardLast4: last4, cardExpires: expires, daysLeft, worksUntil, status, ...rest } = terms;
      const paid = status === 'ACTIVE' || status === 'PAST_DUE';
      return { status, ...rest, ...(status === 'TRIALING' && { trialDaysLeft: Math.max(0, daysLeft) }), ...(paid && { renewalDaysLeft: daysLeft, worksUntil }), ...(brand && { paymentMethod: { brand, last4, expires } }), ...shared };
    },

    async offers() {
      return (await repository.findOffers(db)).map(({ id, name, price, currency, interval, intervalCount, courtsLimit }) => ({ id, name, price, currency, interval, intervalCount, courtsLimit }));
    },

    /** The owner asks to renew, or to change plan. Nothing changes until somebody who runs SportVenue agrees. */
    async request(owner: Owner, ownerEmail: string, planId: string | null) {
      const plan = planId ? (await repository.findOffers(db)).find((p) => p.id === planId) : null;
      if (planId && !plan) throw invalid({ planId: 'That plan is no longer on offer. Choose another one.' });
      await limits.consume(REQUESTS_PER_FACILITY, owner.facilityId);
      await repository.saveRequest(db, owner, planId);
      const { operator } = config.mail;
      if (operator) {
        const [facility, terms] = await Promise.all([findFacility(db, owner.facilityId), repository.findTerms(db, owner.facilityId)]);
        const details = { Facility: facility.name, Owner: owner.name, Email: ownerEmail, 'Plan now': terms ? `${terms.plan} (${terms.status.toLowerCase()})` : 'none', 'Plan wanted': plan?.name ?? 'the same' };
        background.run('tell the operator about a plan request', () => mailer.send(operator, operatorNotice('An owner wants to renew or change plan', details)));
      }
      return (await repository.findRequest(db, owner))!;
    },

    /** For whoever runs SportVenue. Tells the owner what their terms are now. Null when there is no such owner. */
    async assign(email: string, planName: string, as: 'TRIALING' | 'ACTIVE', actor: string) {
      const facilityId = await repository.findFacilityOf(db, email);
      if (!facilityId) return null;
      const plan = (await repository.findOffers(db)).find((p) => p.name.toLowerCase() === planName.toLowerCase());
      if (!plan) throw new Error(`There is no plan "${planName}" that is approved and active.`);
      return orThrow(await assignTo(facilityId, plan, as, actor));
    },

    /** For whoever runs SportVenue, once a payment has arrived. The facility keeps the terms it has. */
    async renew(email: string, actor: string) {
      const facilityId = await repository.findFacilityOf(db, email);
      if (!facilityId) return null;
      return orThrow(await renewFor(facilityId, actor));
    },

    // The same for the Super Admin panel, by facility, with its audit entry in the same transaction.
    assignTo,
    renewFor,
    cancelFor,
  };
}
