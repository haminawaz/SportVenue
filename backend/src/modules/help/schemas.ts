import { z } from 'zod';

import { day, line } from '../../http/fields.ts';

export const RANGE = 'Choose a valid date range.';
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
export type NewMessage = z.output<typeof message>;

export const chatBody = z.object({ title: z.string().trim().max(1000).catch('').default('').transform((v) => v.replace(/\p{Cc}/gu, ' ').slice(0, 120) || 'New chat') });
export const messagesBody = z.object({ messages: z.array(message, 'Nothing to add.').min(1, 'Nothing to add.').max(50, 'Too many messages at once.') });
