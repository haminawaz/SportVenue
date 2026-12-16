'use client';

import { useAudit } from '@/api/queries';
import type { AuditEntry } from '@/api/types';
import { formatDate, formatMoment, plural, startOfDay } from '@/lib/format';
import { changesOf } from '@/lib/changes';
import { ACTIONS, RULES } from '@/lib/labels';
import { TextLink } from '@/ui/Button';
import { FilterBar, FilterDate, FilterSelect, useFilters } from '@/ui/Filters';
import { Card, Empty, Loaded, Page } from '@/ui/Page';
import { Pager, Table } from '@/ui/Table';

import { pageOf } from './Owners';

const SIZE = 30;

export function AuditLog() {
  const filters = useFilters();
  const targetId = filters.get('targetId');
  const entries = useAudit({
    q: filters.get('q'),
    action: filters.get('action'),
    targetId,
    from: startOfDay(filters.get('from')),
    to: startOfDay(filters.get('to'), 1),
    ...pageOf(filters, SIZE),
  });
  return (
    <Page title="Audit Logs" about="Everything that was changed here, newest first. Entries cannot be edited or deleted, and owners do not see them.">
      <Card>
        <FilterBar filters={filters} search="Search by owner, plan or who did it">
          <FilterSelect filters={filters} name="action" label="Action" all="All" options={Object.entries(ACTIONS)} />
          <FilterDate filters={filters} name="from" label="From" />
          <FilterDate filters={filters} name="to" label="Until" />
        </FilterBar>
        {targetId && <p className="t-small mt-3 text-text-muted">Only about one owner. Choose &ldquo;Clear filters&rdquo; to see everything.</p>}
      </Card>
      <Card>
        <Loaded read={entries} rows={8}>
          {({ items, total }) =>
            total === 0 ? (
              <Empty title={filters.active ? 'No entry matches these filters' : 'Nothing has been changed yet'} />
            ) : (
              <>
                <Table
                  label="Audit log"
                  rows={items}
                  columns={[
                    { label: 'What', head: true, cell: ({ action }) => <span className="t-text-strong">{ACTIONS[action] ?? action}</span> },
                    { label: 'About', cell: (entry) => <Target entry={entry} /> },
                    { label: 'When', cell: ({ at }) => formatMoment(at) },
                    { label: 'By', cell: ({ adminEmail }) => <span className="break-all">{adminEmail}</span> },
                    { label: 'Details', cell: (entry) => <Details entry={entry} /> },
                  ]}
                />
                <Pager page={filters.page} size={SIZE} total={total} busy={entries.isFetching} onPage={(page) => filters.set({ page: String(page) })} />
              </>
            )
          }
        </Loaded>
      </Card>
    </Page>
  );
}

function Target({ entry: { targetType, targetId, target } }: { entry: AuditEntry }) {
  const href = targetType === 'owner' ? `/owners/${targetId}` : targetType === 'subscription' ? `/subscriptions/${targetId}` : null;
  if (href) {
    return (
      <TextLink href={href} className="break-all">
        {target}
      </TextLink>
    );
  }
  return <span className="break-all">{targetType === 'opportunity_rule' ? (RULES[target]?.title ?? target) : target}</span>;
}

/** Only what is different, with the old and the new value. */
function Details({ entry }: { entry: AuditEntry }) {
  const changes = changesOf(entry);
  const reason = typeof entry.details?.reason === 'string' ? entry.details.reason : null;
  const request = entry.details?.request as { plan: string | null; at: string } | undefined;
  return (
    <>
      {request && (
        <p>
          Answers the request {request.plan ? `for ${request.plan}` : 'to renew'} of {formatDate(request.at)}
        </p>
      )}
      {reason && <p className="break-words">Reason: {reason}</p>}
      {changes.length > 0 && (
        <details>
          <summary className="t-label py-1 text-accent">{plural(changes.length, entry.before ? 'change' : 'value')}</summary>
          <dl className="mt-1 flex flex-col gap-1.5">
            {changes.map(({ label, before, after }) => (
              <div key={label}>
                <dt className="t-mini text-text-subtle">{label}</dt>
                <dd className="t-small break-words">
                  {before !== undefined && (
                    <>
                      <span className="sr-only">was </span>
                      <s className="text-text-subtle decoration-border-strong">{before}</s> <span aria-hidden>→</span>
                      <span className="sr-only">now</span>{' '}
                    </>
                  )}
                  {after}
                </dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      {!reason && !request && changes.length === 0 && <span className="text-text-muted">None</span>}
    </>
  );
}
