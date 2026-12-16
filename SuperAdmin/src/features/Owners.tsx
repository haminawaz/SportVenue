'use client';

import { useOwners, usePlans } from '@/api/queries';
import type { OwnerRow, Plan } from '@/api/types';
import { formatDate, plural, startOfDay } from '@/lib/format';
import { OWNER_STATUS, PHASE } from '@/lib/labels';
import { Badge } from '@/ui/Badge';
import { TextLink } from '@/ui/Button';
import { FilterBar, FilterDate, FilterSelect, useFilters, type Filters } from '@/ui/Filters';
import { Card, Empty, Loaded, Page } from '@/ui/Page';
import { Pager, Table, type Column } from '@/ui/Table';

import { OwnerActions } from './OwnerActions';

const SIZE = 25;
export const pageOf = (filters: Filters, size: number) => ({ limit: size, cursor: (filters.page - 1) * size });

export const ownerName = ({ id, name, email }: Pick<OwnerRow, 'id' | 'name' | 'email'>) => (
  <>
    <TextLink href={`/owners/${id}`} className="t-text-strong">
      {name}
    </TextLink>
    <span className="t-small block font-normal break-all text-text-muted">{email}</span>
  </>
);
const name: Column<OwnerRow> = { label: 'Owner', head: true, cell: ownerName };
const facility: Column<OwnerRow> = {
  label: 'Facility',
  cell: (owner) => (
    <>
      {owner.facilityName}
      <span className="t-small block text-text-muted">{owner.city}</span>
    </>
  ),
};
const registered: Column<OwnerRow> = { label: 'Registered', cell: (owner) => formatDate(owner.registeredAt) };
const emailConfirmed: Column<OwnerRow> = { label: 'Email', cell: (owner) => (owner.emailConfirmed ? 'Confirmed' : <span className="text-warning">Not confirmed</span>) };

export function Owners() {
  const filters = useFilters();
  const owners = useOwners({
    q: filters.get('q'),
    status: filters.get('status'),
    approval: filters.get('approval'),
    from: startOfDay(filters.get('from')),
    to: startOfDay(filters.get('to'), 1),
    sort: filters.get('sort') || undefined,
    ...pageOf(filters, SIZE),
  });
  return (
    <Page title="Owners" about="Everyone who signed up for SportVenue. An active owner can sign in. A suspended owner is inactive and cannot, until you reactivate them. The subscription is separate: neither one changes the other.">
      <Card>
        <FilterBar filters={filters} search="Search by name, facility, email or phone">
          <FilterSelect filters={filters} name="approval" label="Approval" all="All" options={[['PENDING', 'Waiting'], ['APPROVED', 'Approved'], ['REJECTED', 'Rejected']]} />
          <FilterSelect filters={filters} name="status" label="Account status" all="All" options={Object.entries(OWNER_STATUS).map(([value, { label }]) => [value, value === 'DISABLED' ? `${label} (inactive)` : label])} />
          <FilterDate filters={filters} name="from" label="Registered from" />
          <FilterDate filters={filters} name="to" label="Registered until" />
          <FilterSelect filters={filters} name="sort" label="Order" all="Newest first" options={[['oldest', 'Oldest first'], ['name', 'By name']]} />
        </FilterBar>
      </Card>
      <Card>
        <Loaded read={owners} rows={8}>
          {({ items, total }) =>
            total === 0 ? (
              <Empty title={filters.active ? 'No owner matches these filters' : 'Nobody has signed up yet'} />
            ) : (
              <>
                <Table
                  label="Owners"
                  rows={items}
                  columns={[
                    name,
                    facility,
                    { label: 'Account status', cell: ({ status }) => <Badge {...OWNER_STATUS[status]} /> },
                    { label: 'Subscription', cell: ({ phase, plan }) => (phase === 'NONE' ? <span className="text-text-muted">No plan</span> : `${plan}: ${PHASE[phase].label.toLowerCase()}`) },
                    registered,
                  ]}
                />
                <Pager page={filters.page} size={SIZE} total={total} busy={owners.isFetching} onPage={(page) => filters.set({ page: String(page) })} />
              </>
            )
          }
        </Loaded>
      </Card>
    </Page>
  );
}

/** What a new owner gets on approval, in words. Null for nothing. */
export function trialOf(plans: Plan[] | undefined) {
  const plan = plans?.find((p) => p.forSignUps && p.active && p.approved);
  return plan ? `a trial of ${plan.name} for ${plural(plan.trialDays, 'day')}` : null;
}

export function Approvals() {
  const filters = useFilters();
  const rejected = filters.get('show') === 'rejected';
  const owners = useOwners({ q: filters.get('q'), approval: rejected ? 'REJECTED' : 'PENDING', sort: 'oldest', ...pageOf(filters, SIZE) });
  const plans = usePlans();
  return (
    <Page title="Approvals" about="New owners cannot sign in until you approve them. Their trial starts on the day of approval, so waiting costs them nothing.">
      <Card>
        <FilterBar filters={filters} search="Search by name, facility, email or phone">
          <FilterSelect filters={filters} name="show" label="Show" all="Waiting for approval" options={[['rejected', 'Rejected']]} />
        </FilterBar>
      </Card>
      <Card>
        {/* The plans are needed for what the dialogs say. */}
        <Loaded read={plans}>
          {(all) => (
            <Loaded read={owners}>
              {({ items, total }) =>
                total === 0 ? (
                  <Empty title={filters.get('q') ? 'No owner matches this search' : rejected ? 'Nobody was rejected' : 'Nobody is waiting for approval'}>{!rejected && !filters.get('q') && 'New sign-ups appear here.'}</Empty>
                ) : (
                  <>
                    <Table
                      label={rejected ? 'Rejected owners' : 'Owners waiting for approval'}
                      rows={items}
                      columns={[
                        name,
                        facility,
                        registered,
                        emailConfirmed,
                        {
                          label: 'Decision',
                          cell: (owner) => (
                            <div className="flex flex-wrap gap-2">
                              <OwnerActions owner={owner} trial={trialOf(all)} />
                            </div>
                          ),
                        },
                      ]}
                    />
                    <Pager page={filters.page} size={SIZE} total={total} busy={owners.isFetching} onPage={(page) => filters.set({ page: String(page) })} />
                  </>
                )
              }
            </Loaded>
          )}
        </Loaded>
      </Card>
    </Page>
  );
}
