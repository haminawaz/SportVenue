import { Router } from 'express';

import { idParam, ownerOf } from '../../http/owner.ts';
import { pageQuery } from '../../http/paging.ts';
import { parse } from '../../http/validation.ts';
import { bookingInput, bookingPatch, bookingsQuery, cancelInput, quoteInput, refundInput, slotInput, statusInput } from './schemas.ts';
import type { BookingService } from './service.ts';

export function bookingRoutes({ bookings }: { bookings: BookingService }) {
  const router = Router();

  router.get('/api/bookings', async (req, res) => {
    const { status: statuses, ...filters } = parse(bookingsQuery, req.query);
    res.json(await bookings.list(ownerOf(req), { ...filters, statuses }, parse(pageQuery(), req.query)));
  });
  router.post('/api/bookings/quote', async (req, res) => {
    res.json(await bookings.quote(ownerOf(req), parse(quoteInput, req.body)));
  });
  router.post('/api/bookings', async (req, res) => {
    res.status(201).json(await bookings.create(ownerOf(req), parse(bookingInput, req.body)));
  });
  router.get('/api/bookings/:id', async (req, res) => {
    res.json(await bookings.get(ownerOf(req), idParam(req, 'Booking')));
  });
  router.patch('/api/bookings/:id', async (req, res) => {
    res.json(await bookings.update(ownerOf(req), idParam(req, 'Booking'), parse(bookingPatch, req.body)));
  });
  router.post('/api/bookings/:id/reschedule', async (req, res) => {
    res.json(await bookings.reschedule(ownerOf(req), idParam(req, 'Booking'), parse(slotInput, req.body)));
  });
  router.post('/api/bookings/:id/cancel', async (req, res) => {
    res.json(await bookings.cancel(ownerOf(req), idParam(req, 'Booking'), parse(cancelInput, req.body)));
  });
  router.post('/api/bookings/:id/refunds', async (req, res) => {
    res.status(201).json(await bookings.refund(ownerOf(req), idParam(req, 'Booking'), parse(refundInput, req.body)));
  });
  router.post('/api/bookings/:id/status', async (req, res) => {
    res.json(await bookings.setStatus(ownerOf(req), idParam(req, 'Booking'), parse(statusInput, req.body).status));
  });
  router.post('/api/bookings/:id/payment-reminders', async (req, res) => {
    await bookings.remind(ownerOf(req), idParam(req, 'Booking'));
    res.status(204).end();
  });

  return router;
}
