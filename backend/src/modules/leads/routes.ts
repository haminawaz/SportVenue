import { Router } from 'express';

import type { Config } from '../../config/env.ts';
import type { Database } from '../../db/client.ts';
import { leads } from '../../db/schema/index.ts';
import { clientIp } from '../../http/security.ts';
import { parse } from '../../http/validation.ts';
import type { Background } from '../../lib/background.ts';
import { ipKey, type Limit, type RateLimits } from '../../lib/rateLimits.ts';
import type { Mailer } from '../../mail/mailer.ts';
import { operatorNotice } from '../../mail/messages.ts';
import { leadBody } from './schemas.ts';

const LEADS_BY_IP: Limit = { name: 'lead-ip', points: 5, windowSeconds: 60 * 60 };

type Dependencies = { config: Config; db: Database; mailer: Mailer; limits: RateLimits; background: Background };

/** Demo and quote requests, from visitors. Saved, and emailed to whoever runs SportVenue if that address is set. */
export function leadRoutes({ config, db, mailer, limits, background }: Dependencies) {
  const router = Router();

  router.post('/api/leads', async (req, res) => {
    const lead = parse(leadBody, req.body);
    await limits.consume(LEADS_BY_IP, ipKey(clientIp(req)));
    const [saved] = await db.insert(leads).values(lead).returning({ id: leads.id });
    const { operator } = config.mail;
    if (operator) {
      const { intent, name, facilityName, city, phone, email, courts, note } = lead;
      background.run('tell the operator about a lead', () =>
        mailer.send(operator, operatorNotice(intent === 'demo' ? 'New demo request' : 'New quote request', { Name: name, Facility: facilityName, City: city, Phone: phone, Email: email, Courts: courts, Note: note })),
      );
    }
    res.status(201).json(saved);
  });

  return router;
}
