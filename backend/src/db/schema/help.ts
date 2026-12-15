import { bigint, date, index, pgEnum, pgTable, text, uuid } from 'drizzle-orm/pg-core';

import { createdAt, id, moment } from './columns.ts';
import { users } from './users.ts';

export const helpChats = pgTable(
  'help_chats',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text().notNull(),
    createdAt: createdAt(),
    updatedAt: moment('updated_at').notNull().defaultNow(),
  },
  (t) => [index('help_chats_user_idx').on(t.userId, t.updatedAt)],
);

export const helpMessageKind = pgEnum('help_message_kind', ['question', 'dates', 'ask-dates', 'answer']);

/** Only which question and which dates. Answers are worked out again each time, so no customer names or amounts are kept here. */
export const helpMessages = pgTable(
  'help_messages',
  {
    /** In the order they were added. An identity column, because a serial one would need an extra privilege. */
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    chatId: uuid('chat_id')
      .notNull()
      .references(() => helpChats.id, { onDelete: 'cascade' }),
    kind: helpMessageKind().notNull(),
    topic: text(),
    startDate: date('start_date', { mode: 'string' }),
    endDate: date('end_date', { mode: 'string' }),
    label: text(),
    at: moment('at').notNull().defaultNow(),
  },
  (t) => [index('help_messages_chat_idx').on(t.chatId)],
);
