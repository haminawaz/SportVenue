import { inTransaction, type Database, type Transaction } from '../../db/client.ts';
import { omitNulls } from '../../db/sql.ts';
import { conflict, invalid, notFound } from '../../http/errors.ts';
import * as repository from './repository.ts';
import { RANGE, type NewMessage } from './schemas.ts';

/** The most chats one owner keeps. The same as HELP_CHAT_LIMIT in the web app. */
const CHAT_LIMIT = 10;

type StoredChat = NonNullable<Awaited<ReturnType<typeof repository.findChat>>>;

/** Who said it follows from what kind of message it is, so it is not stored. */
const toChat = ({ messages, ...chat }: StoredChat) => ({
  ...chat,
  messages: messages.map(({ id, chatId: _chatId, kind, ...rest }) => ({ ...omitNulls(rest), id: String(id), kind, from: kind === 'question' || kind === 'dates' ? 'owner' : 'assistant' })),
});

export type HelpService = ReturnType<typeof createHelpService>;

/** The help assistant's history. Chats belong to the person, not to the facility. */
export function createHelpService({ db }: { db: Database }) {
  async function chatOr404(source: Database | Transaction, userId: string, id: string) {
    const chat = await repository.findChat(source, userId, id);
    if (!chat) throw notFound('Chat');
    return toChat(chat);
  }

  return {
    list: (userId: string) => repository.findChats(db, userId),
    get: (userId: string, id: string) => chatOr404(db, userId, id),

    create: (userId: string, title: string) =>
      inTransaction(db, async (tx) => {
        await repository.lockUser(tx, userId);
        // The owner decides what goes: a full history refuses a new chat instead of dropping an old one.
        if ((await repository.countChats(tx, userId)) >= CHAT_LIMIT) {
          throw conflict(`You've reached the ${CHAT_LIMIT}-chat limit. Delete a chat you no longer need to start a new one.`, 'HELP_CHAT_LIMIT');
        }
        return chatOr404(tx, userId, await repository.insertChat(tx, userId, title));
      }),

    async addMessages(userId: string, id: string, messages: NewMessage[]) {
      if (messages.some((m) => m.kind === 'dates' && m.startDate > m.endDate)) throw invalid({ messages: RANGE });
      return inTransaction(db, async (tx) => {
        if (!(await repository.touchChat(tx, userId, id))) throw notFound('Chat');
        await repository.insertMessages(
          tx,
          id,
          messages.map(({ from: _from, ...m }) => m),
        );
        return chatOr404(tx, userId, id);
      });
    },

    async remove(userId: string, id: string) {
      if (!(await repository.deleteChat(db, userId, id))) throw notFound('Chat');
    },
  };
}
