import type { z } from 'zod';

import type { Config } from '../../config/env.ts';
import type { Database } from '../../db/client.ts';
import { leads } from '../../db/schema/index.ts';
import type { Background } from '../../lib/background.ts';
import { ipKey, type Limit, type RateLimits } from '../../lib/rateLimits.ts';
import type { Mailer } from '../../mail/mailer.ts';
import { operatorNotice } from '../../mail/messages.ts';
import type { leadBody } from './schemas.ts';

const LEADS_BY_IP: Limit = { name: 'lead-ip', points: 5, windowSeconds: 60 * 60 };

type Dependencies = { config: Config; db: Database; mailer: Mailer; limits: RateLimits; background: Background };

export type LeadService = ReturnType<typeof createLeadService>;

/** Demo and quote requests from visitors. Saved, and emailed to whoever runs SportVenue if that address is set. */
export function createLeadService({ config, db, mailer, limits, background }: Dependencies) {
  return {
    async save(lead: z.output<typeof leadBody>, ip: string) {
      await limits.consume(LEADS_BY_IP, ipKey(ip));
      const [saved] = await db.insert(leads).values(lead).returning({ id: leads.id });
      const { operator } = config.mail;
      if (operator) {
        const { intent, name, facilityName, city, phone, email, courts, note } = lead;
        background.run('tell the operator about a lead', () =>
          mailer.send(operator, operatorNotice(intent === 'demo' ? 'New demo request' : 'New quote request', { Name: name, Facility: facilityName, City: city, Phone: phone, Email: email, Courts: courts, Note: note })),
        );
      }
      return saved!;
    },
  };
}
