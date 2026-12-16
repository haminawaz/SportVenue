'use client';

import { useState } from 'react';

import { fieldErrorsOf, useChange, useHistory, useOwner, useOwners, usePlans } from '@/api/queries';
import type { HistoryEntry, Owner, Plan, Terms } from '@/api/types';
import { dayBefore, formatDate, formatDay, formatMoment, formatPrice, plural } from '@/lib/format';
import { OWNER_STATUS, PHASE, STORED_STATUS } from '@/lib/labels';
import { Badge } from '@/ui/Badge';
import { Button, ButtonLink, TextLink } from '@/ui/Button';
import { ConfirmDialog, Dialog, DialogButtons, FormError } from '@/ui/Dialog';
import { SelectField } from '@/ui/Field';
import { FilterBar, FilterSelect, useFilters } from '@/ui/Filters';
import { Card, Empty, Loaded, Page } from '@/ui/Page';
import { Pager, Table } from '@/ui/Table';

import { TermsFacts } from './OwnerDetails';
import { pageOf } from './Owners';

const SIZE = 25;

export function Subscriptions() {
  const filters = useFilters();
  const plans = usePlans();
  const owners = useOwners({
    // Nobody has a subscription before they are approved.
    approval: 'APPROVED',
    q: filters.get('q'),
    phase: filters.get('phase'),
    planId: filters.get('planId'),
    requested: filters.get('requested'),
    sort: filters.get('sort') || 'ends',
    ...pageOf(filters, SIZE),
  });
  return (
    <Page title="Subscriptions" about="The plan of every approved owner, the next to end first. The terms are those that were agreed, whatever happened to the plan since.">
      <Card>
        <FilterBar filters={filters} search="Search by name, facility, email or phone">
          <FilterSelect filters={filters} name="phase" label="State" all="All" options={Object.entries(PHASE).map(([value, { label }]) => [value, label])} />
          {/* Once the plans are there, so the choice in the address has its option. */}
          {plans.data && <FilterSelect filters={filters} name="planId" label="Plan" all="All" options={plans.data.map((plan) => [plan.id, plan.name])} />}
          <FilterSelect filters={filters} name="requested" label="Requests" all="All" options={[['true', 'Waiting for an answer']]} />
          <FilterSelect filters={filters} name="sort" label="Order" all="Next to end first" options={[['newest', 'Newest owner first'], ['name', 'By name']]} />
        </FilterBar>
      </Card>
      <Card>
        <Loaded read={owners} rows={8}>
          {({ items, total }) =>
            total === 0 ? (
              <Empty title={filters.active ? 'No subscription matches these filters' : 'No owner is approved yet'} />
            ) : (
              <>
                <Table
                  label="Subscriptions"
                  rows={items}
                  columns={[
                    {
                      label: 'Facility',
                      head: true,
                      cell: (row) => (
                        <>
                          <TextLink href={`/subscriptions/${row.id}`} className="t-text-strong">
                            {row.facilityName}
                          </TextLink>
                          <span className="t-small block font-normal break-all text-text-muted">{row.email}</span>
                        </>
                      ),
                    },
                    { label: 'Plan', cell: ({ plan }) => plan ?? <span className="text-text-muted">None</span> },
                    {
                      label: 'State',
                      cell: ({ phase, status }) => (
                        <span className="flex flex-wrap gap-1.5">
                          <Badge {...PHASE[phase]} />
                          {status === 'DISABLED' && <Badge label="Owner suspended" tone="danger" />}
                        </span>
                      ),
                    },
                    { label: 'Last day', cell: ({ lastDay }) => formatDay(lastDay) },
                    { label: 'Request', cell: (row) => (row.requestedAt ? `${row.requestedPlan ? `Wants ${row.requestedPlan}` : 'Wants to renew'}, ${formatDate(row.requestedAt)}` : <span className="text-text-muted">None</span>) },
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

const BACK = { href: '/subscriptions', label: 'Subscriptions' };

export function SubscriptionDetails({ id }: { id: string }) {
  const owner = useOwner(id);
  const plans = usePlans();
  if (!owner.data || !plans.data) {
    return (
      <Page title="Subscription" back={BACK}>
        <Card>
          <Loaded read={owner.data ? plans : owner}>{() => null}</Loaded>
        </Card>
      </Page>
    );
  }
  return <Details owner={owner.data} plans={plans.data} />;
}

function Details({ owner, plans }: { owner: Owner; plans: Plan[] }) {
  const [open, setOpen] = useState<'assign' | 'renew' | 'cancel' | null>(null);
  const close = () => setOpen(null);
  const { subscription: terms, request, facility } = owner;
  const approved = owner.status === 'ACTIVE' || owner.status === 'DISABLED';
  const base = `/owners/${owner.id}/subscription`;
  const version = terms?.version ?? null;
  /** Renewing and giving a plan also answer the open request, so the server wants to know which one was on the screen. */
  const shown = { version, requestedAt: request?.at ?? null };
  // The web app shows what the plan costs today next to "Ask to renew". Renewing keeps what was agreed.
  const today = request && !request.plan ? plans.find((plan) => plan.id === terms?.planId && plan.active && plan.approved) : undefined;
  const differs = terms && today && (formatPrice(today) !== formatPrice(terms) || today.courtsLimit !== terms.courtsLimit);

  return (
    <Page
      title={facility.name}
      about={`${owner.name}, ${owner.email}`}
      back={BACK}
      badges={
        <>
          <Badge {...PHASE[terms?.phase ?? 'NONE']} />
          {owner.status !== 'ACTIVE' && <Badge {...OWNER_STATUS[owner.status]} />}
        </>
      }
      actions={
        <>
          <ButtonLink href={`/owners/${owner.id}`} variant="ghost">
            See the owner
          </ButtonLink>
          {terms && terms.phase !== 'CANCELLED' && (
            <Button variant="secondary" onClick={() => setOpen('cancel')}>
              Cancel subscription
            </Button>
          )}
          {approved && (
            <Button variant={terms ? 'secondary' : 'primary'} onClick={() => setOpen('assign')}>
              {terms ? 'Change plan' : 'Give a plan'}
            </Button>
          )}
          {terms && <Button onClick={() => setOpen('renew')}>Renew</Button>}
        </>
      }
    >
      {request && (
        <section aria-label="Open request" className="rounded-card border border-warning/30 bg-warning-soft p-4 sm:p-5">
          <h2 className="t-heading text-warning">{request.plan ? `Wants to change to ${request.plan}` : 'Wants to renew'}</h2>
          <p className="t-text mt-1">
            Asked by {request.by} on {formatMoment(request.at)}. Renewing or changing the plan answers it. Nothing is charged here, so check the payment first.
          </p>
          {differs && (
            <p className="t-text mt-2">
              {today.name} is {formatPrice(today)} for up to {plural(today.courtsLimit, 'court')} now, and that is what the owner saw. &ldquo;Renew&rdquo; keeps the agreed terms below. &ldquo;Change plan&rdquo; gives the new ones.
            </p>
          )}
        </section>
      )}
      <Card title="Agreed terms" about={terms ? 'A copy made when the plan was given. Editing the plan later does not change it.' : undefined}>
        {terms ? <TermsFacts terms={terms} courtsUsed={owner.courtsUsed} /> : <Empty title="No plan">{approved ? 'This facility has no terms and no limits.' : 'Approve the owner first. The trial starts then.'}</Empty>}
      </Card>
      <History id={owner.id} />

      {open === 'assign' && <AssignDialog owner={owner} plans={plans} shown={shown} onClose={close} />}
      {open === 'renew' && terms && (
        <ConfirmDialog title={`Renew ${terms.plan}?`} confirm="Renew" change={{ path: `${base}/renew`, body: shown, done: `${facility.name} is renewed.` }} onClose={close}>
          <p>
            Adds one period at the agreed terms, {formatPrice(terms)}. {terms.ended ? 'It had ended, so the new period starts today.' : `The new period starts on ${formatDay(terms.renewsOn)}, when this one ends.`}
          </p>
          <p>Nothing is charged: renew once the payment has arrived. The owner is told in the app and by email.</p>
        </ConfirmDialog>
      )}
      {open === 'cancel' && terms && (
        <ConfirmDialog title={`Cancel ${terms.plan}?`} confirm="Cancel subscription" danger withReason change={{ path: `${base}/cancel`, body: { version }, done: `The subscription of ${facility.name} is cancelled.` }} onClose={close}>
          <p>{terms.ended || terms.phase === 'GRACE' ? 'The date it was paid for has passed, so it ends at once.' : `Everything keeps working through ${formatDay(dayBefore(terms.renewsOn))}. Then it ends, without a grace period.`}</p>
          <p>The owner keeps all data and can still see and export it. Nothing is refunded here. The owner is told in the app and by email.</p>
        </ConfirmDialog>
      )}
    </Page>
  );
}

function AssignDialog({ owner, plans, shown, onClose }: { owner: Owner; plans: Plan[]; shown: object; onClose: () => void }) {
  const offered = plans.filter((plan) => plan.approved && plan.active);
  const wanted = [owner.request?.planId, owner.subscription?.planId].find((id) => offered.some((plan) => plan.id === id));
  const [planId, setPlanId] = useState(wanted ?? offered[0]?.id ?? '');
  const [as, setAs] = useState<'ACTIVE' | 'TRIALING'>('ACTIVE');
  const save = useChange({ onDone: onClose, inline: true });
  const plan = offered.find((p) => p.id === planId);
  const errors = fieldErrorsOf(save.error);

  if (!plan) {
    return (
      <Dialog title="No plan to give" onClose={onClose}>
        <p className="t-text text-text-muted">Only a plan that is approved and active can be given. Create one, or approve or activate one, under Plans.</p>
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <ButtonLink href="/plans">Go to plans</ButtonLink>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog title={owner.subscription ? 'Change the plan' : 'Give a plan'} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate({ path: `/owners/${owner.id}/subscription/assign`, body: { planId, as, ...shown }, done: `${owner.facility.name} is on ${plan.name} now.` });
        }}
      >
        <SelectField label="Plan" value={planId} onChange={(event) => setPlanId(event.target.value)} error={errors.planId}>
          {offered.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}, {formatPrice(p)}, up to {plural(p.courtsLimit, 'court')}
            </option>
          ))}
        </SelectField>
        <SelectField label="Start as" value={as} onChange={(event) => setAs(event.target.value as typeof as)} error={errors.as}>
          <option value="ACTIVE">Paid plan, one full period</option>
          <option value="TRIALING">Trial, {plural(plan.trialDays, 'day')}</option>
        </SelectField>
        <div className="t-text flex flex-col gap-2 text-text-muted">
          <p>
            Starts today and replaces what was agreed before{owner.subscription && !owner.subscription.ended ? ', including the days that are left' : ''}. The terms of {plan.name} are copied, so later edits of the plan do not reach this facility. Nothing is charged.
          </p>
          {owner.courtsUsed > plan.courtsLimit && (
            <p className="text-warning">
              This facility has {plural(owner.courtsUsed, 'court')}, more than this plan allows. The courts stay, but no new one can be added.
            </p>
          )}
          <p>The owner is told in the app and by email.</p>
        </div>
        {Object.keys(errors).length === 0 && <FormError error={save.error} />}
        <DialogButtons confirm={owner.subscription ? 'Change plan' : 'Give plan'} busy={save.isPending} onClose={onClose} />
      </form>
    </Dialog>
  );
}

const describe = (terms: Terms) => `${terms.plan}, ${(STORED_STATUS[terms.status] ?? terms.status).toLowerCase()}, ${formatPrice(terms)}, up to ${plural(terms.courtsLimit, 'court')}, until ${formatDay(terms.renewsOn)}`;

function History({ id }: { id: string }) {
  const [page, setPage] = useState(1);
  const size = 10;
  const history = useHistory(id, { limit: size, cursor: (page - 1) * size });
  return (
    <Card title="History" about="Every change of the terms, also those made with a command on the server. Nobody can edit this list.">
      <Loaded read={history} rows={2}>
        {({ items, total }) =>
          total === 0 ? (
            <Empty title="No changes yet" />
          ) : (
            <>
              <Table<HistoryEntry>
                label="History of the subscription"
                rows={items}
                columns={[
                  { label: 'When', head: true, cell: ({ at }) => <span className="font-normal">{formatMoment(at)}</span> },
                  { label: 'By', cell: ({ actor }) => <span className="break-all">{actor}</span> },
                  { label: 'Before', cell: ({ before }) => (before ? describe(before) : <span className="text-text-muted">No plan</span>) },
                  { label: 'After', cell: ({ after }) => (after ? describe(after) : <span className="text-text-muted">No plan</span>) },
                ]}
              />
              <Pager page={page} size={size} total={total} busy={history.isFetching} onPage={setPage} />
            </>
          )
        }
      </Loaded>
    </Card>
  );
}
