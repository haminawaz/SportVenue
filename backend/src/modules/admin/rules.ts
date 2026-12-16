import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';

import { inTransaction, type Database } from '../../db/client.ts';
import { opportunityRules } from '../../db/schema/index.ts';
import type { Admin } from '../../http/adminSession.ts';
import { invalid, notFound } from '../../http/errors.ts';
import { checkSettings, isRuleKind } from '../opportunities/rules.ts';
import { record } from './audit.ts';

const whole = (min: number, max: number) => {
  const message = `must be a whole number from ${min} to ${max}`;
  return z.number(message).int(message).min(min, message).max(max, message);
};

export const ruleBody = z.object({
  enabled: z.boolean('must be on or off'),
  mostAtOnce: whole(1, 50),
  raiseAgainAfterDays: whole(0, 365),
  /** Checked by the rules of its kind, below. */
  settings: z.record(z.string(), z.unknown(), 'are missing'),
});

/** Only the kinds the daily check knows. */
export async function listRules(db: Database) {
  const rows = await db.select().from(opportunityRules).orderBy(asc(opportunityRules.kind));
  return rows.filter((row) => isRuleKind(row.kind));
}

type Row = typeof opportunityRules.$inferSelect;
const described = ({ enabled, approved, mostAtOnce, raiseAgainAfterDays, settings }: Row) => ({ enabled, approved, mostAtOnce, raiseAgainAfterDays, settings });

/** Saves a rule. That also approves it: these are then values of whoever runs SportVenue. The next daily check uses them. */
export async function saveRule(db: Database, admin: Admin, kind: string, { settings, ...input }: z.output<typeof ruleBody>) {
  if (!isRuleKind(kind)) throw notFound('Rule');
  const checked = checkSettings(kind, settings);
  if (checked.problems) throw invalid(checked.problems);
  return inTransaction(db, async (tx) => {
    const [before] = await tx.select().from(opportunityRules).where(eq(opportunityRules.kind, kind)).for('update');
    if (!before) throw notFound('Rule');
    const [after] = await tx
      .update(opportunityRules)
      .set({ ...input, settings: checked.settings, approved: true })
      .where(eq(opportunityRules.kind, kind))
      .returning();
    await record(tx, admin, { action: 'OPPORTUNITY_RULE_CHANGED', targetType: 'opportunity_rule', target: kind, before: described(before), after: described(after!) });
    return after!;
  });
}
