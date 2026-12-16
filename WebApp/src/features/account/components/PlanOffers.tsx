'use client';

import type { PlanOffer, Subscription } from '@/domain/types';
import { facilityWallClock, formatCalendarDate } from '@/lib/datetime';
import { useFormat } from '@/lib/format';
import { formatMoney } from '@/lib/money';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Card, CardHeader } from '@/ui/Card';
import { Notice, QueryView } from '@/ui/States';

import { usePlanOffers, useRequestPlan } from '../api';

/** "$120 per month" or "$300 per 3 months". */
export function priceLabel({ price, currency, interval, intervalCount: n }: Pick<PlanOffer, 'price' | 'currency' | 'interval' | 'intervalCount'>) {
  const unit = interval === 'YEAR' ? 'year' : 'month';
  return `${formatMoney(price, currency)} per ${n === 1 ? unit : `${n} ${unit}s`}`;
}

/** The owner asks, and the SportVenue team sets it up: nothing is charged here. */
export function PlanOffers({ subscription: s }: { subscription: Subscription }) {
  const f = useFormat();
  const offers = usePlanOffers();
  const request = useRequestPlan();
  const wanted = s.request ? (s.request.plan ?? s.plan) : undefined;

  return (
    <Card padded={false}>
      <CardHeader title="Renew or change plan" />
      <div className="flex flex-col gap-4 p-5">
        {s.request && <Notice message={`You asked ${wanted ? `for ${wanted}` : 'for a plan'} on ${formatCalendarDate(facilityWallClock(s.request.at, f.timeZone).date)}. The SportVenue team will set it up. Nothing has been charged.`} />}
        <QueryView query={offers} errorTitle="Couldn't load the plans">
          {(plans) => {
            // A plan can be taken off offer while facilities are still on it.
            const renewOld = s.plan && !plans.some((p) => p.name === s.plan);
            return (
              <>
                {plans.length === 0 && !renewOld && (
                  <AppText variant="small" tone="muted">
                    No plans are on offer yet.
                  </AppText>
                )}
                <ul className="flex flex-col divide-y divide-border">
                  {plans.map((p) => (
                    <PlanRow key={p.id} plan={p} current={p.name === s.plan} asked={!!s.request && wanted === p.name} busy={request.isPending} onAsk={() => request.mutate({ planId: p.id })} />
                  ))}
                  {renewOld && (
                    <li className="flex items-center gap-4 py-3">
                      <AppText variant="text-strong" className="flex-1">
                        {s.plan}
                      </AppText>
                      <Button label={wanted === s.plan ? 'Asked' : 'Ask to renew'} size="sm" variant="secondary" disabled={wanted === s.plan} loading={request.isPending} onPress={() => request.mutate({})} />
                    </li>
                  )}
                </ul>
              </>
            );
          }}
        </QueryView>
        <AppText variant="small" tone="muted">
          Asking does not charge you. The SportVenue team contacts you first.
        </AppText>
      </div>
    </Card>
  );
}

function PlanRow({ plan: p, current, asked, busy, onAsk }: { plan: PlanOffer; current: boolean; asked: boolean; busy: boolean; onAsk: () => void }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <span className="flex min-w-0 flex-1 flex-col">
        <AppText variant="text-strong">
          {p.name}
          {current && ' (your plan)'}
        </AppText>
        <AppText variant="small" tone="muted" numeric>
          {priceLabel(p)} · up to {p.courtsLimit} {p.courtsLimit === 1 ? 'court' : 'courts'}
        </AppText>
      </span>
      <Button label={asked ? 'Asked' : current ? 'Ask to renew' : 'Ask for this plan'} aria-label={asked ? `You asked for ${p.name}` : `${current ? 'Ask to renew' : 'Ask for'} ${p.name}`} size="sm" variant="secondary" disabled={asked} loading={busy} onPress={onAsk} />
    </li>
  );
}
