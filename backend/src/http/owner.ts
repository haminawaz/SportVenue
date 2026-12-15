import type { Request } from 'express';
import { z } from 'zod';

import { authOf } from './authenticate.ts';
import { notFound } from './errors.ts';

/**
 * The signed-in owner, as every module needs them. Built only from the session:
 * `facilityId` decides whose data a query may touch, so it never comes from a request.
 */
export type Owner = {
  userId: string;
  /** Written next to what they do, for example in a booking's history. */
  name: string;
  facilityId: string;
  timezone: string;
  currency: string;
};

export function ownerOf(req: Request): Owner {
  const { user, facility } = authOf(req);
  return { userId: user.id, name: `${user.firstName} ${user.lastName}`.trim(), facilityId: facility.id, timezone: facility.timezone, currency: facility.currency };
}

/** An id from the address. One that cannot exist gets the same 404 as one that does not. */
export function idParam(req: Request, what: string, name = 'id'): string {
  const { success, data } = z.uuid().safeParse(req.params[name]);
  if (!success) throw notFound(what);
  return data;
}
