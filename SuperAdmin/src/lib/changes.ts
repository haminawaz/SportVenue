import type { AuditEntry } from '@/api/types';

import { formatDay } from './format';
import { OWNER_STATUS, STORED_STATUS } from './labels';

type Change = { label: string; /** Missing when there was nothing before. */ before?: string; after: string };

/** { settings: { weeks: 4 } } becomes { "settings.weeks": 4 }. */
function flatten(value: Record<string, unknown> | null, path = ''): Record<string, unknown> {
  return Object.assign(
    {},
    ...Object.entries(value ?? {}).map(([key, item]) => (item && typeof item === 'object' && !Array.isArray(item) ? flatten(item as Record<string, unknown>, `${path}${key}.`) : { [path + key]: item })),
  ) as Record<string, unknown>;
}

/** "settings.periods.morning.from" becomes "Periods, morning, from". */
function labelOf(path: string) {
  const words = path
    .replace(/^settings\./, '')
    .replaceAll('.', ', ')
    .replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function show(value: unknown, targetType: string): string {
  if (value === null || value === undefined) return 'none';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value as string | number);
  if (/^\d{4}-\d\d-\d\d$/.test(text)) return formatDay(text);
  // "ACTIVE" is a person who can sign in, or a plan that is paid for.
  const statuses = targetType === 'owner' ? Object.fromEntries(Object.entries(OWNER_STATUS).map(([key, { label }]) => [key, label])) : STORED_STATUS;
  return Object.hasOwn(statuses, text) ? statuses[text]! : text;
}

/** What is different after the action, in words. */
export function changesOf({ before, after, targetType }: Pick<AuditEntry, 'before' | 'after' | 'targetType'>): Change[] {
  const [old, now] = [flatten(before), flatten(after)];
  return [...new Set([...Object.keys(old), ...Object.keys(now)])]
    .filter((key) => JSON.stringify(old[key]) !== JSON.stringify(now[key]))
    .map((key) => ({ label: labelOf(key), ...(before && { before: show(old[key], targetType) }), after: show(now[key], targetType) }));
}
