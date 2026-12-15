import { and, count, desc, eq, inArray } from 'drizzle-orm';

import type { Database, Transaction } from '../../db/client.ts';
import { notificationPreferences, notifications, users } from '../../db/schema/index.ts';
import { momentText } from '../../db/sql.ts';
import type { Owner } from '../../http/owner.ts';
import type { PageRequest } from '../../http/paging.ts';

type Db = Database | Transaction;

const mine = (owner: Owner) => eq(notifications.facilityId, owner.facilityId);

export type NotificationType = (typeof notifications.type.enumValues)[number];

export type NewNotification = {
  type: NotificationType;
  title: string;
  body: string;
  link?: { kind: (typeof notifications.linkKind.enumValues)[number]; id: string };
  /** Adding a second notification with the same key does nothing. */
  onceKey?: string;
};

/** Adds to the owner's list. False when one with the same `onceKey` was already there. */
export async function addNotification(db: Db, facilityId: string, { link, ...notification }: NewNotification) {
  const rows = await db
    .insert(notifications)
    .values({ ...notification, facilityId, linkKind: link?.kind, linkId: link?.id })
    .onConflictDoNothing({ target: [notifications.facilityId, notifications.onceKey] })
    .returning({ id: notifications.id });
  return rows.length > 0;
}

const columns = (owner: Owner) => ({
  id: notifications.id,
  type: notifications.type,
  title: notifications.title,
  body: notifications.body,
  createdAt: momentText(notifications.createdAt, owner.timezone),
  read: notifications.read,
  linkKind: notifications.linkKind,
  linkId: notifications.linkId,
});

type Row = { linkKind: NonNullable<NewNotification['link']>['kind'] | null; linkId: string | null };
const toNotification = <R extends Row>({ linkKind, linkId, ...row }: R) => ({ ...row, ...(linkKind && linkId && { link: { kind: linkKind, id: linkId } }) });

export async function findNotifications(db: Database, owner: Owner, { unreadOnly, types }: { unreadOnly: boolean; types?: NotificationType[] }, { offset, limit }: PageRequest) {
  const where = and(mine(owner), unreadOnly ? eq(notifications.read, false) : undefined, types ? inArray(notifications.type, types) : undefined);
  const [rows, [total]] = await Promise.all([
    db.select(columns(owner)).from(notifications).where(where).orderBy(desc(notifications.createdAt), desc(notifications.id)).limit(limit).offset(offset),
    db.select({ n: count() }).from(notifications).where(where),
  ]);
  return { items: rows.map(toNotification), total: total!.n };
}

export async function findNotification(db: Database, owner: Owner, id: string) {
  const [row] = await db
    .select(columns(owner))
    .from(notifications)
    .where(and(mine(owner), eq(notifications.id, id)));
  return row ? toNotification(row) : null;
}

export async function countUnread(db: Database, owner: Owner) {
  const [row] = await db
    .select({ n: count() })
    .from(notifications)
    .where(and(mine(owner), eq(notifications.read, false)));
  return row!.n;
}

export async function setRead(db: Database, owner: Owner, id: string, read: boolean) {
  await db
    .update(notifications)
    .set({ read })
    .where(and(mine(owner), eq(notifications.id, id)));
}

export async function setAllRead(db: Database, owner: Owner) {
  await db
    .update(notifications)
    .set({ read: true })
    .where(and(mine(owner), eq(notifications.read, false)));
}

export const DEFAULT_PREFERENCES = {
  push: true,
  email: true,
  bookingReminders: true,
  reminderLeadMinutes: 60,
  newBookings: true,
  cancellations: true,
  paymentReminders: true,
  paymentsReceived: false,
  dailySummary: true,
};

export type Preferences = typeof DEFAULT_PREFERENCES;

const preferenceColumns = {
  push: notificationPreferences.push,
  email: notificationPreferences.email,
  bookingReminders: notificationPreferences.bookingReminders,
  reminderLeadMinutes: notificationPreferences.reminderLeadMinutes,
  newBookings: notificationPreferences.newBookings,
  cancellations: notificationPreferences.cancellations,
  paymentReminders: notificationPreferences.paymentReminders,
  paymentsReceived: notificationPreferences.paymentsReceived,
  dailySummary: notificationPreferences.dailySummary,
};

export async function findPreferences(db: Database, userId: string): Promise<Preferences> {
  const [row] = await db.select(preferenceColumns).from(notificationPreferences).where(eq(notificationPreferences.userId, userId));
  return row ?? DEFAULT_PREFERENCES;
}

export async function savePreferences(db: Database, userId: string, values: Partial<Preferences>) {
  await db
    .insert(notificationPreferences)
    .values({ ...DEFAULT_PREFERENCES, ...values, userId })
    // With nothing to change, this still needs one column to set.
    .onConflictDoUpdate({ target: notificationPreferences.userId, set: { ...values, updatedAt: new Date() } });
}

/** Who to email about a facility, and what they want to hear about. */
export async function findRecipient(db: Database, facilityId: string) {
  const [row] = await db
    .select({ email: users.email, preferences: preferenceColumns })
    .from(users)
    .leftJoin(notificationPreferences, eq(notificationPreferences.userId, users.id))
    .where(and(eq(users.facilityId, facilityId), eq(users.status, 'ACTIVE')));
  return row ? { email: row.email, preferences: row.preferences ?? DEFAULT_PREFERENCES } : null;
}
