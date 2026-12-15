import { inTransaction, type Database } from '../../db/client.ts';
import { isUniqueViolation } from '../../db/errors.ts';
import { conflict, invalid, notFound } from '../../http/errors.ts';
import type { Owner } from '../../http/owner.ts';
import * as repository from './repository.ts';

export type OpportunityService = ReturnType<typeof createOpportunityService>;

/** What the owner does with the patterns the daily job found (see detect.ts). */
export function createOpportunityService({ db }: { db: Database }) {
  return {
    list: (owner: Owner, statuses?: repository.OpportunityStatus[]) => repository.findOpportunities(db, owner, statuses),

    async get(owner: Owner, id: string) {
      const opportunity = await repository.findOpportunity(db, owner, id);
      if (!opportunity) throw notFound('Opportunity');
      return opportunity;
    },

    move: (owner: Owner, id: string, to: repository.OpportunityStatus, note: string | null) =>
      inTransaction(db, async (tx) => {
        const from = await repository.lockStatus(tx, owner, id);
        if (!from) throw notFound('Opportunity');
        if (to === 'DISMISSED' && !note) throw invalid({ note: "Add a short reason so it isn't raised again." });
        const closes = to === 'RESOLVED' || to === 'DISMISSED';
        if (closes && (from === 'RESOLVED' || from === 'DISMISSED')) throw conflict('This opportunity is already closed.');
        await repository.setStatus(tx, owner, id, to, note);
        return (await repository.findOpportunity(tx, owner, id))!;
      }).catch((error: unknown) => {
        throw isUniqueViolation(error, 'opportunities_open_subject_key') ? conflict('This has been raised again since, so there is already an open one.') : error;
      }),
  };
}
