import { Router } from 'express';

import { idParam, ownerOf } from '../../http/owner.ts';
import { parse } from '../../http/validation.ts';
import { chatBody, messagesBody } from './schemas.ts';
import type { HelpService } from './service.ts';

export function helpRoutes({ help }: { help: HelpService }) {
  const router = Router();

  router.get('/api/help/chats', async (req, res) => {
    res.json(await help.list(ownerOf(req).userId));
  });
  router.post('/api/help/chats', async (req, res) => {
    res.status(201).json(await help.create(ownerOf(req).userId, parse(chatBody, req.body ?? {}).title));
  });
  router.get('/api/help/chats/:id', async (req, res) => {
    res.json(await help.get(ownerOf(req).userId, idParam(req, 'Chat')));
  });
  router.post('/api/help/chats/:id/messages', async (req, res) => {
    const { userId } = ownerOf(req);
    const id = idParam(req, 'Chat');
    res.status(201).json(await help.addMessages(userId, id, parse(messagesBody, req.body).messages));
  });
  router.delete('/api/help/chats/:id', async (req, res) => {
    await help.remove(ownerOf(req).userId, idParam(req, 'Chat'));
    res.status(204).end();
  });

  return router;
}
