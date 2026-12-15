import { and, asc, count, desc, eq, sql } from 'drizzle-orm';

import type { Database, Transaction } from '../../db/client.ts';
import { helpChats, helpMessages, users } from '../../db/schema/index.ts';

type Db = Database | Transaction;

/** Chats belong to the person, not to the facility. */
const own = (userId: string, id: string) => and(eq(helpChats.userId, userId), eq(helpChats.id, id));

export async function findChats(db: Db, userId: string) {
  return db
    .select({ id: helpChats.id, title: helpChats.title, createdAt: helpChats.createdAt, updatedAt: helpChats.updatedAt, messageCount: count(helpMessages.id) })
    .from(helpChats)
    .leftJoin(helpMessages, eq(helpMessages.chatId, helpChats.id))
    .where(eq(helpChats.userId, userId))
    .groupBy(helpChats.id)
    .orderBy(desc(helpChats.updatedAt), desc(helpChats.id));
}

export async function findChat(db: Db, userId: string, id: string) {
  const [chat] = await db
    .select({ id: helpChats.id, title: helpChats.title, createdAt: helpChats.createdAt, updatedAt: helpChats.updatedAt })
    .from(helpChats)
    .where(own(userId, id));
  if (!chat) return null;
  const messages = await db.select().from(helpMessages).where(eq(helpMessages.chatId, id)).orderBy(asc(helpMessages.id));
  return { ...chat, messages };
}

/** Makes two new chats at once take turns, so the limit holds. */
export async function lockUser(tx: Transaction, userId: string) {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
}

export async function countChats(db: Db, userId: string) {
  const [row] = await db.select({ n: count() }).from(helpChats).where(eq(helpChats.userId, userId));
  return row!.n;
}

export async function insertChat(tx: Transaction, userId: string, title: string) {
  const [row] = await tx.insert(helpChats).values({ userId, title }).returning({ id: helpChats.id });
  return row!.id;
}

/** Marks the chat as just used. False when the user has no such chat. */
export async function touchChat(tx: Transaction, userId: string, id: string) {
  const rows = await tx.update(helpChats).set({ updatedAt: sql`now()` }).where(own(userId, id)).returning({ id: helpChats.id });
  return rows.length > 0;
}

export async function insertMessages(tx: Transaction, chatId: string, messages: Omit<typeof helpMessages.$inferInsert, 'chatId'>[]) {
  await tx.insert(helpMessages).values(messages.map((m) => ({ ...m, chatId })));
}

export async function deleteChat(db: Db, userId: string, id: string) {
  const rows = await db.delete(helpChats).where(own(userId, id)).returning({ id: helpChats.id });
  return rows.length > 0;
}
