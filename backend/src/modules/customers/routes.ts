import { Router } from 'express';

import { idParam, ownerOf } from '../../http/owner.ts';
import { pageQuery } from '../../http/paging.ts';
import { parse } from '../../http/validation.ts';
import { customerInput, customersQuery, newCustomerInput, noteInput, statusInput } from './schemas.ts';
import type { CustomerService } from './service.ts';

export function customerRoutes({ customers }: { customers: CustomerService }) {
  const router = Router();

  router.get('/api/customers', async (req, res) => {
    res.json(await customers.list(ownerOf(req), parse(customersQuery, req.query), parse(pageQuery(25), req.query)));
  });
  router.post('/api/customers', async (req, res) => {
    res.status(201).json(await customers.create(ownerOf(req), parse(newCustomerInput, req.body)));
  });
  router.get('/api/customers/:id', async (req, res) => {
    res.json(await customers.get(ownerOf(req), idParam(req, 'Customer')));
  });

  // Two kinds of update share this address: only `status` to activate or deactivate, or the whole form.
  router.patch('/api/customers/:id', async (req, res) => {
    const [owner, id] = [ownerOf(req), idParam(req, 'Customer')];
    const onlyStatus = statusInput.safeParse(req.body);
    res.json(await (onlyStatus.success ? customers.setStatus(owner, id, onlyStatus.data.status) : customers.update(owner, id, parse(customerInput, req.body))));
  });

  router.delete('/api/customers/:id', async (req, res) => {
    await customers.remove(ownerOf(req), idParam(req, 'Customer'));
    res.status(204).end();
  });
  router.post('/api/customers/:id/notes', async (req, res) => {
    res.status(201).json(await customers.addNote(ownerOf(req), idParam(req, 'Customer'), parse(noteInput, req.body).body));
  });
  router.delete('/api/customers/:id/notes/:noteId', async (req, res) => {
    res.json(await customers.deleteNote(ownerOf(req), idParam(req, 'Customer'), idParam(req, 'Note', 'noteId')));
  });

  return router;
}
