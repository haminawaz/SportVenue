import { Router } from 'express';
import { z } from 'zod';

import { inTransaction, type Database, type Transaction } from '../../db/client.ts';
import { omitNulls } from '../../db/sql.ts';
import { conflict, invalid, notFound } from '../../http/errors.ts';
import { day, line } from '../../http/fields.ts';
import { idParam, ownerOf } from '../../http/owner.ts';
import { parse } from '../../http/validation.ts';
import * as repository from './repository.ts';

/** The most chats one owner keeps. The same as HELP_CHAT_LIMIT in the web app. */
const CHAT_LIMIT = 10;

const RANGE = 'Choose a valid date range.';
const topic = line('Unknown message.', 1, 60);

/** Fields a message does not have are dropped, so nothing else can be stored. */
const message = z.union(
  [
    z.object({ from: z.literal('owner'), kind: z.literal('question'), topic }),
    z.object({ from: z.literal('owner'), kind: z.literal('dates'), startDate: day(RANGE), endDate: day(RANGE), label: line(RANGE, 1, 80) }),
    z.object({ from: z.literal('assistant'), kind: z.literal('ask-dates'), topic }),
    z.object({ from: z.literal('assistant'), kind: z.literal('answer'), topic, startDate: day(RANGE).optional(), endDate: day(RANGE).optional() }),
  ],
  'Unknown message.',
);

const chatBody = z.object({ title: z.string().trim().max(1000).catch('').default('').transform((v) => v.replace(/\p{Cc}/gu, ' ').slice(0, 120) || 'New chat') });
const messagesBody = z.object({ messages: z.array(message, 'Nothing to add.').min(1, 'Nothing to add.').max(50, 'Too many messages at once.') });

type StoredChat = NonNullable<Awaited<ReturnType<typeof repository.findChat>>>;

/** Who said it follows from what kind of message it is, so it is not stored. */
const toChat = ({ messages, ...chat }: StoredChat) => ({
  ...chat,
  messages: messages.map(({ id, chatId: _chatId, kind, ...rest }) => ({ ...omitNulls(rest), id: String(id), kind, from: kind === 'question' || kind === 'dates' ? 'owner' : 'assistant' })),
});

/** The help assistant's history. Short enough to need no service of its own. */
export function helpRoutes({ db }: { db: Database }) {
  const router = Router();

  async function chatOr404(source: Database | Transaction, userId: string, id: string) {
    const chat = await repository.findChat(source, userId, id);
    if (!chat) throw notFound('Chat');
    return toChat(chat);
  }

  router.get('/api/help/chats', async (req, res) => {
    res.json(await repository.findChats(db, ownerOf(req).userId));
  });

  router.post('/api/help/chats', async (req, res) => {
    const { userId } = ownerOf(req);
    const { title } = parse(chatBody, req.body ?? {});
    const chat = await inTransaction(db, async (tx) => {
      await repository.lockUser(tx, userId);
      // The owner decides what goes: a full history refuses a new chat instead of dropping an old one.
      if ((await repository.countChats(tx, userId)) >= CHAT_LIMIT) {
        throw conflict(`You've reached the ${CHAT_LIMIT}-chat limit. Delete a chat you no longer need to start a new one.`, 'HELP_CHAT_LIMIT');
      }
      return chatOr404(tx, userId, await repository.insertChat(tx, userId, title));
    });
    res.status(201).json(chat);
  });

  router.get('/api/help/chats/:id', async (req, res) => {
    res.json(await chatOr404(db, ownerOf(req).userId, idParam(req, 'Chat')));
  });

  router.post('/api/help/chats/:id/messages', async (req, res) => {
    const { userId } = ownerOf(req);
    const id = idParam(req, 'Chat');
    const { messages } = parse(messagesBody, req.body);
    if (messages.some((m) => m.kind === 'dates' && m.startDate > m.endDate)) throw invalid({ messages: RANGE });
    const chat = await inTransaction(db, async (tx) => {
      if (!(await repository.touchChat(tx, userId, id))) throw notFound('Chat');
      await repository.insertMessages(
        tx,
        id,
        messages.map(({ from: _from, ...m }) => m),
      );
      return chatOr404(tx, userId, id);
    });
    res.status(201).json(chat);
  });

  router.delete('/api/help/chats/:id', async (req, res) => {
    if (!(await repository.deleteChat(db, ownerOf(req).userId, idParam(req, 'Chat')))) throw notFound('Chat');
    res.status(204).end();
  });

  return router;
}
