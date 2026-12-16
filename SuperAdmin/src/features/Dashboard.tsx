'use client';

import { ArrowRight } from '@phosphor-icons/react';
import Link from 'next/link';

import { useDashboard } from '@/api/queries';
import type { Dashboard as Numbers } from '@/api/types';
import { plural } from '@/lib/format';
import { Card, Loaded, Page } from '@/ui/Page';

type Tile = { label: string; value: number; href: string; about: string };

export function Dashboard() {
  return (
    <Page title="Dashboard" about="How many owners and subscriptions there are right now. Choose a number to see who they are.">
      <Loaded read={useDashboard()}>
        {({ owners, subscriptions, waiting }) => (
          <>
            <Waiting owners={owners} waiting={waiting} />
            <Tiles
              title="Owners"
              tiles={[
                { label: 'All owners', value: owners.total, href: '/owners', about: 'Everyone who signed up' },
                { label: 'Pending', value: owners.pending, href: '/approvals', about: 'Waiting for approval' },
                { label: 'Approved', value: owners.approved, href: '/owners?approval=APPROVED', about: 'Active and suspended' },
                { label: 'Active', value: owners.active, href: '/owners?status=ACTIVE', about: 'Can sign in' },
                { label: 'Suspended', value: owners.suspended, href: '/owners?status=DISABLED', about: 'Locked out for now' },
                { label: 'Rejected', value: owners.rejected, href: '/owners?status=REJECTED', about: 'Were not let in' },
              ]}
            />
            <Tiles
              title="Subscriptions of approved owners"
              tiles={[
                { label: 'On trial', value: subscriptions.trial, href: '/subscriptions?phase=TRIAL', about: 'Trial still running' },
                { label: 'Active', value: subscriptions.active, href: '/subscriptions?phase=ACTIVE', about: 'Paid and up to date' },
                { label: 'In grace period', value: subscriptions.grace, href: '/subscriptions?phase=GRACE', about: 'Renewal date has passed' },
                { label: 'Expired', value: subscriptions.expired, href: '/subscriptions?phase=EXPIRED', about: 'Paid plan not renewed' },
                { label: 'Trial ended', value: subscriptions.trialEnded, href: '/subscriptions?phase=TRIAL_ENDED', about: 'Without a plan after it' },
                { label: 'Cancelled', value: subscriptions.cancelled, href: '/subscriptions?phase=CANCELLED', about: 'Some may still run to their date' },
                { label: 'No plan', value: subscriptions.none, href: '/subscriptions?phase=NONE', about: 'No terms and no limits' },
              ]}
            />
          </>
        )}
      </Loaded>
    </Page>
  );
}

function Waiting({ owners, waiting }: Pick<Numbers, 'owners' | 'waiting'>) {
  const items = [
    { n: owners.pending, text: `${plural(owners.pending, 'owner')} waiting for approval`, href: '/approvals' },
    { n: waiting.planRequests, text: `${plural(waiting.planRequests, 'request')} to renew or change plan`, href: '/subscriptions?requested=true' },
    { n: waiting.unapprovedPlans, text: `${plural(waiting.unapprovedPlans, 'plan')} not approved, so nobody can get ${waiting.unapprovedPlans === 1 ? 'it' : 'them'}`, href: '/plans' },
  ].filter((item) => item.n > 0);
  return (
    <Card title="Waiting for you">
      {items.length === 0 ? (
        <p className="t-text text-text-muted">Nothing. New sign-ups and requests from owners appear here.</p>
      ) : (
        <ul className="-my-2 divide-y divide-border">
          {items.map(({ text, href }) => (
            <li key={href}>
              <Link href={href} className="t-text-strong flex min-h-11 items-center justify-between gap-4 py-2 hover:text-accent">
                {text}
                <ArrowRight size={16} aria-hidden className="shrink-0" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Tiles({ title, tiles }: { title: string; tiles: Tile[] }) {
  return (
    <section aria-label={title}>
      <h2 className="t-heading mb-3">{title}</h2>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,150px),1fr))] gap-3">
        {tiles.map(({ label, value, href, about }) => (
          <li key={label}>
            <Link href={href} className="surface-card flex h-full flex-col p-4 transition-colors hover:border-border-strong">
              <span className="t-label text-text-muted">{label}</span>
              <span className="t-stat my-1 tabular-nums">{value.toLocaleString('en-US')}</span>
              <span className="t-mini mt-auto text-text-subtle">{about}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
