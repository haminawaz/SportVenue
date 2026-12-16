'use client';

import { useRenewalRequests } from '@/api/queries';
import { formatDay, formatMoment } from '@/lib/format';
import { PHASE } from '@/lib/labels';
import { Badge } from '@/ui/Badge';
import { ButtonLink } from '@/ui/Button';
import { FilterBar, FilterSelect, useFilters } from '@/ui/Filters';
import { Card, Empty, Loaded, Page } from '@/ui/Page';
import { Pager, Table } from '@/ui/Table';

import { ownerName, pageOf } from './Owners';

const SIZE = 25;

/** What owners asked for in their app. The answer is given where the terms are: on the page of the subscription. */
export function RenewalRequests() {
  const filters = useFilters();
  const answered = filters.get('status') === 'ANSWERED';
  const requests = useRenewalRequests({ q: filters.get('q'), status: answered ? 'ANSWERED' : 'OPEN', ...pageOf(filters, SIZE) });
  return (
    <Page title="Renewal Requests" about="Owners who asked to renew, or for another plan. Review a request to renew the subscription or change the plan: that answers it. Nothing changes and nothing is charged until then.">
      <Card>
        <FilterBar filters={filters} search="Search by name, facility or email">
          <FilterSelect filters={filters} name="status" label="Request status" all="Waiting for an answer" options={[['ANSWERED', 'Answered']]} />
        </FilterBar>
      </Card>
      <Card>
        <Loaded read={requests}>
          {({ items, total }) =>
            total === 0 ? (
              <Empty title={filters.get('q') ? 'No request matches this search' : answered ? 'No request has been answered yet' : 'No request is waiting'}>{!answered && !filters.get('q') && 'What owners ask for under "Renew or change plan" appears here.'}</Empty>
            ) : (
              <>
                <Table
                  label={answered ? 'Answered requests' : 'Requests waiting for an answer'}
                  rows={items}
                  columns={[
                    { label: 'Owner', head: true, cell: ({ owner }) => ownerName(owner) },
                    { label: 'Facility', cell: ({ facilityName }) => <span className="wrap-anywhere">{facilityName}</span> },
                    { label: 'Asks for', cell: ({ requestedPlan }) => (requestedPlan ? `Plan ${requestedPlan}` : 'Renewal') },
                    {
                      label: answered ? 'Plan now' : 'Current plan',
                      cell: ({ plan, phase }) => (
                        <span className="flex flex-wrap items-center gap-1.5">
                          {plan ?? <span className="text-text-muted">None</span>}
                          {plan && <Badge {...PHASE[phase]} />}
                        </span>
                      ),
                    },
                    {
                      label: 'Expires',
                      cell: ({ renewsOn, lastDay, ended }) =>
                        renewsOn ? (
                          <>
                            {formatDay(renewsOn)}
                            <span className="t-small block text-text-muted">
                              {ended ? 'Worked' : 'Works'} through {formatDay(lastDay)}
                            </span>
                          </>
                        ) : (
                          <span className="text-text-muted">No date</span>
                        ),
                    },
                    { label: 'Requested', cell: ({ requestedAt }) => formatMoment(requestedAt) },
                    {
                      label: 'Request status',
                      cell: ({ answeredAt }) => (
                        <>
                          <Badge label={answeredAt ? 'Answered' : 'Waiting'} tone={answeredAt ? 'neutral' : 'warning'} />
                          {answeredAt && <span className="t-small block text-text-muted">{formatMoment(answeredAt)}</span>}
                        </>
                      ),
                    },
                    {
                      label: 'Action',
                      cell: ({ owner, facilityName, answeredAt }) => (
                        <ButtonLink href={`/subscriptions/${owner.id}`} variant={answeredAt ? 'secondary' : 'primary'}>
                          {answeredAt ? 'See' : 'Review'} <span className="sr-only">{facilityName}</span>
                        </ButtonLink>
                      ),
                    },
                  ]}
                />
                <Pager page={filters.page} size={SIZE} total={total} busy={requests.isFetching} onPage={(page) => filters.set({ page: String(page) })} />
              </>
            )
          }
        </Loaded>
      </Card>
    </Page>
  );
}
