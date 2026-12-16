'use client';

import { CreditCard } from '@phosphor-icons/react';

import { useAudit, useOwner, usePlans } from '@/api/queries';
import type { Owner, Subscription } from '@/api/types';
import { formatDate, formatDay, formatMoment, formatPrice, plural } from '@/lib/format';
import { ACTIONS, OWNER_STATUS, PHASE } from '@/lib/labels';
import { Badge } from '@/ui/Badge';
import { ButtonLink, TextLink } from '@/ui/Button';
import { Card, Empty, Facts, Loaded, Page } from '@/ui/Page';

import { OwnerActions } from './OwnerActions';
import { trialOf } from './Owners';

const BACK = { href: '/owners', label: 'Owners' };

export function OwnerDetails({ id }: { id: string }) {
  const owner = useOwner(id);
  const plans = usePlans();
  if (!owner.data || !plans.data) {
    return (
      <Page title="Owner" back={BACK}>
        <Card>
          <Loaded read={owner.data ? plans : owner}>{() => null}</Loaded>
        </Card>
      </Page>
    );
  }
  const { data } = owner;
  const { facility } = data;
  const approved = data.status === 'ACTIVE' || data.status === 'DISABLED';
  return (
    <Page title={data.name} about={facility.name} badges={<Badge {...OWNER_STATUS[data.status]} />} back={BACK} actions={<OwnerActions owner={data} trial={trialOf(plans.data)} />}>
      <Card title="Account">
        <Facts
          items={[
            ['Email', <span key="email" className="break-all">{data.email}</span>],
            ['Email confirmed', data.emailConfirmed ? 'Yes' : 'Not yet'],
            ['Phone', data.phone],
            ['Registered', formatMoment(data.registeredAt)],
          ]}
        />
      </Card>
      <Card title="Facility">
        <Facts
          items={[
            ['Name', facility.name],
            ['Sports', facility.sports.join(', ')],
            ['Address', [facility.address, facility.city, facility.state, facility.postalCode, facility.country].filter(Boolean).join(', ')],
            ['Phone', facility.phone],
            ['Email', facility.email],
            ['Website', facility.website],
            ['Time zone', facility.timezone.replaceAll('_', ' ')],
            ['Courts at sign-up', facility.signupCourts],
            ['Message at sign-up', facility.signupNote],
          ]}
        />
      </Card>
      <Card
        title="Subscription"
        actions={
          approved && (
            <ButtonLink href={`/subscriptions/${id}`} variant="secondary" icon={CreditCard}>
              Manage subscription
            </ButtonLink>
          )
        }
      >
        {data.subscription ? <TermsFacts terms={data.subscription} courtsUsed={data.courtsUsed} /> : <Empty title="No plan">{approved ? 'This facility has no terms and no limits.' : 'A trial can start only after approval.'}</Empty>}
      </Card>
      <Decisions id={id} />
    </Page>
  );
}

/** What was agreed, and where it stands today. */
export function TermsFacts({ terms, courtsUsed }: { terms: Subscription; courtsUsed: Owner['courtsUsed'] }) {
  const trial = terms.phase === 'TRIAL' || terms.phase === 'TRIAL_ENDED';
  const paid = !trial && terms.phase !== 'CANCELLED';
  return (
    <Facts
      items={[
        ['Plan', terms.plan],
        ['State', <Badge key="state" {...PHASE[terms.phase]} />],
        ['Price', formatPrice(terms)],
        [trial ? 'Trial ends' : paid ? 'Renewal date' : 'Ends', formatDay(terms.renewsOn)],
        [terms.ended ? 'Last day it worked' : 'Works through', formatDay(terms.lastDay)],
        ['Grace period', paid && terms.graceDays ? `${plural(terms.graceDays, 'day')} after the renewal date` : trial && terms.graceDays ? `None in a trial, ${plural(terms.graceDays, 'day')} once it is paid` : 'None'],
        ['Courts', `${courtsUsed} of ${terms.courtsLimit}`],
        ['Agreed on', formatDate(terms.startedAt)],
      ]}
    />
  );
}

/** Who decided what about this owner, and when. */
function Decisions({ id }: { id: string }) {
  const entries = useAudit({ targetId: id, limit: 5 });
  return (
    <Card
      title="Latest decisions"
      actions={
        entries.data && entries.data.total > 5 ? (
          <TextLink href={`/audit-log?targetId=${id}`} className="t-label text-accent">
            See all {entries.data.total}
          </TextLink>
        ) : null
      }
    >
      <Loaded read={entries} rows={2}>
        {({ items }) =>
          items.length === 0 ? (
            <Empty title="No decisions yet">Approvals, suspensions and changes of the subscription made here are listed with who made them.</Empty>
          ) : (
            <ul className="-my-3 divide-y divide-border">
              {items.map((entry) => (
                <li key={entry.id} className="t-text flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3">
                  <span className="min-w-0">
                    <span className="t-text-strong">{ACTIONS[entry.action] ?? entry.action}</span>
                    {typeof entry.details?.reason === 'string' && <span className="block break-words text-text-muted">Reason: {entry.details.reason}</span>}
                  </span>
                  <span className="t-small break-all text-text-muted">
                    {formatMoment(entry.at)}, {entry.adminEmail}
                  </span>
                </li>
              ))}
            </ul>
          )
        }
      </Loaded>
    </Card>
  );
}
