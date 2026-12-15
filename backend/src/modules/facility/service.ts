import type { z } from 'zod';

import { inTransaction, type Database } from '../../db/client.ts';
import { omitNulls } from '../../db/sql.ts';
import { invalid } from '../../http/errors.ts';
import type { Owner } from '../../http/owner.ts';
import { minutesOf } from '../../lib/localTime.ts';
import * as repository from './repository.ts';
import { isClock, type facilityPatch, type hoursBody } from './schemas.ts';

/** Countries whose postal codes have a format worth checking. The same as REGION in the web app. */
const POSTAL_CODES: Record<string, { pattern: RegExp; message: string }> = {
  US: { pattern: /^\d{5}(-\d{4})?$/, message: 'Enter a valid ZIP code, for example 78702.' },
};

function toFacility(row: repository.FacilityRow, businessHours: repository.Hours[]) {
  const { id, name, description, sports, address, city, state, postalCode, country, phone, email, website, timezone, currency } = row;
  return {
    ...omitNulls({ id, name, description, sports, address, city, state, postalCode, country, phone, email, website, timezone, currency }),
    businessHours,
    settings: {
      defaultSlotMinutes: row.defaultSlotMinutes,
      bufferMinutes: row.bufferMinutes,
      cancellationWindowHours: row.cancellationWindowHours,
      bookingLeadDays: row.bookingLeadDays,
    },
  };
}

export function createFacilityService({ db }: { db: Database }) {
  const get = async ({ facilityId }: Owner) => {
    const [row, hours] = await Promise.all([repository.findFacility(db, facilityId), repository.findHours(db, facilityId)]);
    return toFacility(row, hours);
  };

  return {
    get,

    async update(owner: Owner, { settings, ...profile }: z.output<typeof facilityPatch>) {
      if (profile.postalCode) {
        const country = profile.country ?? (await repository.findFacility(db, owner.facilityId)).country ?? 'US';
        const format = POSTAL_CODES[country];
        if (format && !format.pattern.test(profile.postalCode)) throw invalid({ postalCode: format.message });
      }
      const values = { ...profile, ...settings };
      if (Object.keys(values).length > 0) await repository.updateFacility(db, owner.facilityId, values);
      return get(owner);
    },

    /** Existing bookings outside the new hours are kept. */
    async updateHours(owner: Owner, { businessHours }: z.output<typeof hoursBody>) {
      const errors: Record<string, string> = {};
      for (const { weekday, closed, open, close } of businessHours) {
        if (closed) continue;
        if (!isClock(open) || !isClock(close)) errors[`day${weekday}`] = 'Choose opening and closing times.';
        else if (minutesOf(close) <= minutesOf(open)) errors[`day${weekday}`] = 'Closing time must be after opening time.';
      }
      if (Object.keys(errors).length > 0) throw invalid(errors);
      // A closed day keeps its times, so reopening it brings them back.
      const hours = businessHours.map((h) => ({ ...h, open: isClock(h.open) ? h.open : '08:00', close: isClock(h.close) ? h.close : '22:00' }));
      await inTransaction(db, (tx) => repository.replaceHours(tx, owner.facilityId, hours));
      return get(owner);
    },
  };
}

export type FacilityService = ReturnType<typeof createFacilityService>;
