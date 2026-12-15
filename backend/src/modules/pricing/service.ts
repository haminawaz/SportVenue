import { inTransaction, type Database, type Transaction } from '../../db/client.ts';
import { isUniqueViolation } from '../../db/errors.ts';
import { omitNulls } from '../../db/sql.ts';
import { conflict, invalid, notFound } from '../../http/errors.ts';
import { changes } from '../../http/fields.ts';
import type { Owner } from '../../http/owner.ts';
import { toPage, type PageRequest } from '../../http/paging.ts';
import { parse } from '../../http/validation.ts';
import { formatClock, minutesOf } from '../../lib/localTime.ts';
import { formatMoney } from '../../lib/money.ts';
import { lockFacility } from '../facility/repository.ts';
import * as repository from './repository.ts';
import { discountInput, ruleInput, type DiscountInput, type RuleInput } from './schemas.ts';

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const ALL_COURTS = 'All courts';
const DELETED_COURT = 'Deleted court';

export type PricingService = ReturnType<typeof createPricingService>;

/** Time-based rates and discounts. Every change to either is written to the pricing history. */
export function createPricingService({ db }: { db: Database }) {
  /** Runs under the facility lock: two overlapping rates saved at once would otherwise both pass. */
  async function refuseOverlap(tx: Transaction, owner: Owner, rule: RuleInput, id?: string) {
    if (!rule.active) return;
    const clash = (await repository.findRules(tx, owner)).find(
      (r) =>
        r.id !== id &&
        r.active &&
        r.courtId === rule.courtId &&
        r.weekdays.some((d) => rule.weekdays.includes(d)) &&
        minutesOf(r.startTime) < minutesOf(rule.endTime) &&
        minutesOf(rule.startTime) < minutesOf(r.endTime),
    );
    if (clash) throw conflict(`This overlaps "${clash.name}" (${formatClock(clash.startTime)} - ${formatClock(clash.endTime)}) on ${clash.courtName}. Change the days or times.`, 'RULE_OVERLAP');
  }

  async function checkRuleCourt(tx: Transaction, owner: Owner, courtId: string | null) {
    const names = await repository.findCourtNames(tx, owner);
    if (courtId && !names.has(courtId)) throw notFound('Court');
    return courtId ? names.get(courtId)! : ALL_COURTS;
  }

  async function ruleOr404(source: Database | Transaction, owner: Owner, id: string) {
    const rule = await repository.findRule(source, owner, id);
    if (!rule) throw notFound('Pricing rule');
    return rule;
  }

  async function discountOr404(source: Database | Transaction, owner: Owner, id: string) {
    const discount = await repository.findDiscount(source, owner, id);
    if (!discount) throw notFound('Discount');
    return discount;
  }

  /** "15% off on Court 2, 1:00 PM - 5:00 PM" */
  function describe(d: DiscountInput, owner: Owner, courtNames: Map<string, string>) {
    const off = d.kind === 'PERCENT' ? `${d.value}%` : formatMoney(d.value, owner.currency);
    const where = d.courtIds.length > 0 ? ` on ${d.courtIds.map((id) => courtNames.get(id) ?? DELETED_COURT).join(', ')}` : '';
    const when = d.startTime && d.endTime ? `, ${formatClock(d.startTime)} - ${formatClock(d.endTime)}` : '';
    return `${off} off${where}${when}`;
  }

  /** Every listed court must be this facility's. One that was deleted since may stay. */
  function checkDiscountCourts(d: DiscountInput, courtNames: Map<string, string>, already: string[] = []) {
    if (d.courtIds.some((id) => !courtNames.has(id) && !already.includes(id))) throw invalid({ courtIds: 'Choose courts from your facility.' });
  }

  const codeTaken = (error: unknown) => (isUniqueViolation(error, 'discounts_code_key') ? invalid({ code: 'Another discount already uses this code.' }) : error);

  return {
    rules: (owner: Owner, courtId?: string) => repository.findRules(db, owner, courtId),
    rule: (owner: Owner, id: string) => ruleOr404(db, owner, id),

    createRule: (owner: Owner, input: RuleInput) =>
      inTransaction(db, async (tx) => {
        await lockFacility(tx, owner.facilityId);
        const courtName = await checkRuleCourt(tx, owner, input.courtId);
        await refuseOverlap(tx, owner, input);
        const id = await repository.insertRule(tx, owner, input);
        const change = `Created: ${courtName}, ${formatClock(input.startTime)} - ${formatClock(input.endTime)}, ${formatMoney(input.hourlyRate, owner.currency)} per hour`;
        await repository.logChange(tx, owner, { subject: 'RULE', subjectName: input.name, change });
        return ruleOr404(tx, owner, id);
      }),

    updateRule: (owner: Owner, id: string, body: unknown) =>
      inTransaction(db, async (tx) => {
        await lockFacility(tx, owner.facilityId);
        const before = await ruleOr404(tx, owner, id);
        const after = parse(ruleInput, { ...before, ...parse(changes, body) });
        await checkRuleCourt(tx, owner, after.courtId);
        await refuseOverlap(tx, owner, after, id);

        const money = (amount: number) => formatMoney(amount, owner.currency);
        const what: string[] = [];
        if (after.hourlyRate !== before.hourlyRate) what.push(`rate changed from ${money(before.hourlyRate)} to ${money(after.hourlyRate)} per hour`);
        if (after.startTime !== before.startTime || after.endTime !== before.endTime) what.push(`hours changed to ${formatClock(after.startTime)} - ${formatClock(after.endTime)}`);
        if (after.active !== before.active) what.push(after.active ? 'activated' : 'deactivated');
        if (after.name !== before.name) what.push(`renamed from "${before.name}"`);

        await repository.updateRule(tx, owner, id, after);
        if (what.length > 0) await repository.logChange(tx, owner, { subject: 'RULE', subjectName: after.name, change: capitalized(what.join(', ')) });
        return ruleOr404(tx, owner, id);
      }),

    deleteRule: (owner: Owner, id: string) =>
      inTransaction(db, async (tx) => {
        const rule = await ruleOr404(tx, owner, id);
        await repository.deleteRule(tx, owner, id);
        await repository.logChange(tx, owner, { subject: 'RULE', subjectName: rule.name, change: 'Deleted' });
      }),

    discounts: async (owner: Owner) => (await repository.findDiscounts(db, owner)).map(omitNulls),
    discount: async (owner: Owner, id: string) => omitNulls(await discountOr404(db, owner, id)),

    createDiscount: (owner: Owner, input: DiscountInput) =>
      inTransaction(db, async (tx) => {
        const courtNames = await repository.findCourtNames(tx, owner);
        checkDiscountCourts(input, courtNames);
        const id = await repository.insertDiscount(tx, owner, input);
        await repository.logChange(tx, owner, { subject: 'DISCOUNT', subjectName: input.name, change: `Created: ${describe(input, owner, courtNames)}` });
        return omitNulls(await discountOr404(tx, owner, id));
      }).catch((error: unknown) => {
        throw codeTaken(error);
      }),

    updateDiscount: (owner: Owner, id: string, body: unknown) =>
      inTransaction(db, async (tx) => {
        const before = await repository.lockDiscount(tx, owner, id);
        if (!before) throw notFound('Discount');
        const changed = parse(changes, body);
        const after = parse(discountInput, { ...before, ...changed });
        const courtNames = await repository.findCourtNames(tx, owner);
        checkDiscountCourts(after, courtNames, before.courtIds);
        await repository.updateDiscount(tx, owner, id, after);
        const onlySwitched = Object.keys(changed).length === 1 && 'active' in changed;
        const change = onlySwitched ? (after.active ? 'Activated' : 'Deactivated') : `Updated: ${describe(after, owner, courtNames)}`;
        await repository.logChange(tx, owner, { subject: 'DISCOUNT', subjectName: after.name, change });
        return omitNulls(await discountOr404(tx, owner, id));
      }).catch((error: unknown) => {
        throw codeTaken(error);
      }),

    /** Only one that was never used. Bookings refer to the others. */
    deleteDiscount: (owner: Owner, id: string) =>
      inTransaction(db, async (tx) => {
        const discount = await repository.lockDiscount(tx, owner, id);
        if (!discount) throw notFound('Discount');
        if (discount.usageCount > 0) throw conflict(`"${discount.name}" has been used on ${discount.usageCount} bookings, so it can't be deleted. Deactivate it instead.`, 'IN_USE');
        await repository.deleteDiscount(tx, owner, id);
        await repository.logChange(tx, owner, { subject: 'DISCOUNT', subjectName: discount.name, change: 'Deleted' });
      }),

    async history(owner: Owner, page: PageRequest) {
      const { items, total } = await repository.findHistory(db, owner, page);
      return toPage(items, total, page);
    },
  };
}
