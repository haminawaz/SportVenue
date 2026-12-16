import type { Config } from '../../config/env.ts';
import type { Database } from '../../db/client.ts';
import { notFound } from '../../http/errors.ts';
import type { Owner } from '../../http/owner.ts';
import { toPage, type PageRequest } from '../../http/paging.ts';
import type { Background } from '../../lib/background.ts';
import type { Mailer } from '../../mail/mailer.ts';
import { ownerNotice } from '../../mail/messages.ts';
import * as repository from './repository.ts';

/** The filter buttons above the list. */
const GROUPS = {
  BOOKING: ['BOOKING_REMINDER', 'BOOKING_CREATED', 'BOOKING_CANCELLED'],
  PAYMENT: ['PAYMENT_REMINDER', 'PAYMENT_RECEIVED'],
  SYSTEM: ['SYSTEM'],
} as const satisfies Record<string, repository.NotificationType[]>;

/** The switches in Settings that decide whether something is also emailed. */
export type EmailSetting = 'bookingReminders' | 'newBookings' | 'cancellations' | 'paymentReminders' | 'paymentsReceived' | 'dailySummary';

type Dependencies = { config: Config; db: Database; mailer: Mailer; background: Background };

export type NotificationService = ReturnType<typeof createNotificationService>;

export function createNotificationService({ config, db, mailer, background }: Dependencies) {
  async function get(owner: Owner, id: string) {
    const notification = await repository.findNotification(db, owner, id);
    if (!notification) throw notFound('Notification');
    return notification;
  }

  /** Emails the owner if they switched on both email and this kind of news. 'always' is for what they must know about their own account. */
  async function email(facilityId: string, setting: EmailSetting | 'always', { title, body, path }: { title: string; body: string; path: string }) {
    const recipient = await repository.findRecipient(db, facilityId);
    if (!recipient || (setting !== 'always' && !(recipient.preferences.email && recipient.preferences[setting]))) return;
    const url = (to: string) => new URL(to, config.webOrigin).toString();
    await mailer.send(recipient.email, ownerNotice({ title, body, link: url(path), settingsLink: setting === 'always' ? undefined : url('/settings/notifications') }));
  }

  return {
    async list(owner: Owner, { filter, type }: { filter?: 'unread'; type?: keyof typeof GROUPS }, page: PageRequest) {
      const { items, total } = await repository.findNotifications(db, owner, { unreadOnly: filter === 'unread', types: type && [...GROUPS[type]] }, page);
      return toPage(items, total, page);
    },
    get,
    unreadCount: async (owner: Owner) => ({ count: await repository.countUnread(db, owner) }),
    markAllRead: (owner: Owner) => repository.setAllRead(db, owner),

    async setRead(owner: Owner, id: string, read: boolean) {
      await repository.setRead(db, owner, id, read);
      return get(owner, id);
    },

    preferences: ({ userId }: Owner) => repository.findPreferences(db, userId),
    async savePreferences({ userId }: Owner, values: Partial<repository.Preferences>) {
      await repository.savePreferences(db, userId, values);
      return repository.findPreferences(db, userId);
    },

    email,
    /** The same, after the response. Call it once the change is saved. */
    emailLater: (...args: Parameters<typeof email>) => background.run('email the owner', () => email(...args)),
  };
}
