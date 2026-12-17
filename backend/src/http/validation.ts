import type { z } from 'zod';

import { invalid } from './errors.ts';

/** Returns only the schema's fields; failures become a 422 with the first problem per field. */
export function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const fieldErrors: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0];
    if (typeof field === 'string') fieldErrors[field] ??= issue.message;
  }
  throw invalid(fieldErrors);
}
