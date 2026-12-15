import { Router } from 'express';
import { z } from 'zod';

import { idParam, ownerOf } from '../../http/owner.ts';
import { pageQuery } from '../../http/paging.ts';
import { parse } from '../../http/validation.ts';
import type { NotificationService } from './service.ts';

const listQuery = z.object({
  filter: z.literal('unread').optional().catch(undefined),
  type: z.enum(['BOOKING', 'PAYMENT', 'SYSTEM']).optional().catch(undefined),
});

const preferencesBody = z
  .object({
    push: z.boolean(),
    email: z.boolean(),
    bookingReminders: z.boolean(),
    reminderLeadMinutes: z.literal([30, 60, 120, 1440], 'Choose when to be reminded.'),
    newBookings: z.boolean(),
    cancellations: z.boolean(),
    paymentReminders: z.boolean(),
    paymentsReceived: z.boolean(),
    dailySummary: z.boolean(),
  })
  .partial();

export function notificationRoutes({ notifications }: { notifications: NotificationService }) {
  const router = Router();

  router.get('/api/notifications', async (req, res) => {
    res.json(await notifications.list(ownerOf(req), parse(listQuery, req.query), parse(pageQuery(), req.query)));
  });
  router.get('/api/notifications/unread-count', async (req, res) => {
    res.json(await notifications.unreadCount(ownerOf(req)));
  });
  router.post('/api/notifications/read-all', async (req, res) => {
    await notifications.markAllRead(ownerOf(req));
    res.status(204).end();
  });
  router.get('/api/notifications/:id', async (req, res) => {
    res.json(await notifications.get(ownerOf(req), idParam(req, 'Notification')));
  });
  router.post('/api/notifications/:id/read', async (req, res) => {
    res.json(await notifications.setRead(ownerOf(req), idParam(req, 'Notification'), true));
  });
  router.post('/api/notifications/:id/unread', async (req, res) => {
    res.json(await notifications.setRead(ownerOf(req), idParam(req, 'Notification'), false));
  });

  router.get('/api/me/notification-preferences', async (req, res) => {
    res.json(await notifications.preferences(ownerOf(req)));
  });
  router.put('/api/me/notification-preferences', async (req, res) => {
    res.json(await notifications.savePreferences(ownerOf(req), parse(preferencesBody, req.body)));
  });

  return router;
}
