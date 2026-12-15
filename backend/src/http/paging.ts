import { z } from 'zod';

const MAX_LIMIT = 100;

/** `?cursor=&limit=`. A cursor is the `nextCursor` of the page before; anything else starts from the beginning. */
export const pageQuery = (defaultLimit = 20) =>
  z
    .object({
      cursor: z.coerce.number().int().min(0).max(1_000_000).catch(0).default(0),
      limit: z.coerce.number().int().min(1).catch(defaultLimit).default(defaultLimit),
    })
    .transform(({ cursor, limit }) => ({ offset: cursor, limit: Math.min(limit, MAX_LIMIT) }));

export type PageRequest = { offset: number; limit: number };

export type Page<T> = { items: T[]; nextCursor: string | null; total: number };

export function toPage<T>(items: T[], total: number, { offset, limit }: PageRequest): Page<T> {
  return { items, nextCursor: offset + limit < total ? String(offset + limit) : null, total };
}
