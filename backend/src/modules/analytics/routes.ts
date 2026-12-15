import { Router } from 'express';
import { z } from 'zod';

import { day } from '../../http/fields.ts';
import { ownerOf } from '../../http/owner.ts';
import { parse } from '../../http/validation.ts';
import { daysBetween } from '../../lib/localTime.ts';
import type { AnalyticsService } from './service.ts';

const A_YEAR = 366;
const THREE_MONTHS = 92;
const PERIOD = 'Choose a valid period.';
const AHEAD = 'Choose a day up to three months after the period.';
const COMPARE = 'Choose a comparison period that ends before this one.';

const analyticsQuery = z
  .object({ startDate: day(PERIOD), endDate: day(PERIOD), aheadUntil: day(AHEAD).optional(), compareStartDate: day(COMPARE).optional(), compareEndDate: day(COMPARE).optional() })
  .superRefine((q, ctx) => {
    const problem = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (q.endDate < q.startDate) problem('startDate', PERIOD);
    else if (daysBetween(q.startDate, q.endDate) > A_YEAR) problem('startDate', 'Choose a period of one year or less.');
    if (q.aheadUntil && (q.aheadUntil <= q.endDate || daysBetween(q.endDate, q.aheadUntil) > THREE_MONTHS)) problem('aheadUntil', AHEAD);
    const { compareStartDate: from, compareEndDate: to } = q;
    if (!from !== !to || (from && to && (to < from || to >= q.startDate || daysBetween(from, to) > A_YEAR))) problem('compareStartDate', COMPARE);
  });

export function analyticsRoutes({ analytics }: { analytics: AnalyticsService }) {
  const router = Router();

  router.get('/api/analytics', async (req, res) => {
    const { startDate, endDate, aheadUntil, compareStartDate, compareEndDate } = parse(analyticsQuery, req.query);
    const compare = compareStartDate && compareEndDate ? { startDate: compareStartDate, endDate: compareEndDate } : undefined;
    res.json(await analytics.report(ownerOf(req), { startDate, endDate }, { aheadUntil, compare }));
  });

  return router;
}
