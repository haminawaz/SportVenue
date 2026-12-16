'use client';

import { Plus } from '@phosphor-icons/react';
import { useState } from 'react';

import { fieldErrorsOf, useChange, usePlans } from '@/api/queries';
import type { Plan } from '@/api/types';
import { formatPrice, plural } from '@/lib/format';
import { Badge } from '@/ui/Badge';
import { Button } from '@/ui/Button';
import { ConfirmDialog, Dialog, DialogButtons, FormError } from '@/ui/Dialog';
import { Checkbox, SelectField, TextField } from '@/ui/Field';
import { Card, Empty, Loaded, Page } from '@/ui/Page';
import { Table } from '@/ui/Table';

type Open = { what: 'create' } | { what: 'edit' | 'approve' | 'activate' | 'deactivate'; plan: Plan } | null;

export function Plans() {
  const plans = usePlans();
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  return (
    <Page
      title="Plans"
      about="What owners can get. Facilities that already have a plan keep the terms they agreed to, whatever you change here."
      actions={
        <Button icon={Plus} onClick={() => setOpen({ what: 'create' })}>
          Create plan
        </Button>
      }
    >
      <Loaded read={plans}>
        {(all) => (
          <>
            <ForNewOwners key={all.find((plan) => plan.forSignUps)?.id} plans={all} />
            <Card title="All plans">
              {all.length === 0 ? (
                <Empty title="There are no plans yet">Create one to give it to owners.</Empty>
              ) : (
                <Table
                  label="Plans"
                  rows={all}
                  columns={[
                    {
                      label: 'Plan',
                      head: true,
                      cell: (plan) => (
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="t-text-strong mr-1">{plan.name}</span>
                          {!plan.approved && <Badge label="Not approved" tone="warning" />}
                          <Badge label={plan.active ? 'Active' : 'Inactive'} tone={plan.active && plan.approved ? 'positive' : 'neutral'} />
                          {plan.forSignUps && <Badge label="For new owners" tone="neutral" />}
                        </span>
                      ),
                    },
                    { label: 'Price', cell: (plan) => (plan.approved ? formatPrice(plan) : `${formatPrice(plan)} (sample value)`) },
                    { label: 'Trial', cell: (plan) => (plan.trialDays ? plural(plan.trialDays, 'day') : 'None') },
                    { label: 'Grace period', cell: (plan) => (plan.graceDays ? plural(plan.graceDays, 'day') : 'None') },
                    { label: 'Courts', cell: (plan) => `Up to ${plan.courtsLimit}` },
                    { label: 'In use by', cell: (plan) => plural(plan.facilities, 'facility', 'facilities') },
                    {
                      label: 'Actions',
                      cell: (plan) => (
                        <div className="flex flex-wrap gap-2">
                          <PlanButton plan={plan} label="Edit" onClick={() => setOpen({ what: 'edit', plan })} />
                          {!plan.approved && <PlanButton plan={plan} label="Approve" onClick={() => setOpen({ what: 'approve', plan })} />}
                          <PlanButton plan={plan} label={plan.active ? 'Deactivate' : 'Activate'} onClick={() => setOpen({ what: plan.active ? 'deactivate' : 'activate', plan })} />
                        </div>
                      ),
                    },
                  ]}
                />
              )}
            </Card>
          </>
        )}
      </Loaded>

      {open?.what === 'create' && <PlanDialog onClose={close} />}
      {open?.what === 'edit' && <PlanDialog plan={open.plan} onClose={close} />}
      {open?.what === 'approve' && (
        <ConfirmDialog title={`Approve ${open.plan.name}?`} confirm="Approve plan" change={{ path: `/plans/${open.plan.id}/approve`, done: `${open.plan.name} is approved.` }} onClose={close}>
          <p>
            This plan came with sample values. Approving says that they are real: {formatPrice(open.plan)}, a trial of {plural(open.plan.trialDays, 'day')}, {plural(open.plan.graceDays, 'day')} of grace and up to {plural(open.plan.courtsLimit, 'court')}.
          </p>
          <p>{open.plan.active ? 'Owners can then see it and ask for it.' : 'It is not active yet, so owners do not see it until you activate it.'}</p>
        </ConfirmDialog>
      )}
      {open?.what === 'activate' && (
        <ConfirmDialog title={`Activate ${open.plan.name}?`} confirm="Activate" change={{ path: `/plans/${open.plan.id}/activate`, done: `${open.plan.name} is active.` }} onClose={close}>
          <p>{open.plan.approved ? 'Owners can see this plan and ask for it, and you can give it to them.' : 'Owners see this plan only once it is approved too.'}</p>
        </ConfirmDialog>
      )}
      {open?.what === 'deactivate' && (
        <ConfirmDialog title={`Deactivate ${open.plan.name}?`} confirm="Deactivate" danger change={{ path: `/plans/${open.plan.id}/deactivate`, done: `${open.plan.name} is not active any more.` }} onClose={close}>
          <p>Nobody can get this plan any more.{keepTerms(open.plan)}{open.plan.facilities > 0 && ' They can still be renewed.'}</p>
        </ConfirmDialog>
      )}
    </Page>
  );
}

/** What happens to those who have it already. Nothing to say when there are none. */
const keepTerms = ({ facilities: n }: Plan) => (n === 0 ? '' : ` The ${plural(n, 'facility', 'facilities')} on it now ${n === 1 ? 'keeps' : 'keep'} the terms that were agreed.`);

const PlanButton = ({ plan, label, onClick }: { plan: Plan; label: string; onClick: () => void }) => (
  <Button variant="secondary" onClick={onClick}>
    {label} <span className="sr-only">{plan.name}</span>
  </Button>
);

/** The plan that starts as a trial when an owner is approved. */
function ForNewOwners({ plans }: { plans: Plan[] }) {
  const current = plans.find((plan) => plan.forSignUps);
  const offered = plans.filter((plan) => (plan.active && plan.approved) || plan === current);
  const [planId, setPlanId] = useState(current?.id ?? '');
  const save = useChange();
  const works = current?.active && current.approved;
  return (
    <Card title="Plan for new owners" about="Starts as a trial on the day an owner is approved. Owners who are approved already keep what they have.">
      <form
        className="grid items-end gap-3 sm:grid-cols-[minmax(0,320px)_auto] sm:justify-start"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate({ path: '/plans/for-new-owners', method: 'PUT', body: { planId: planId || null }, done: 'The plan for new owners is saved.' });
        }}
      >
        <SelectField label="New owners start on" value={planId} onChange={(event) => setPlanId(event.target.value)}>
          <option value="">No plan: no trial and no limits</option>
          {offered.map((plan) => (
            <option key={plan.id} value={plan.id}>
              {plan.name}, {plural(plan.trialDays, 'day')} of trial
            </option>
          ))}
        </SelectField>
        <Button type="submit" variant="secondary" busy={save.isPending} disabled={planId === (current?.id ?? '')}>
          Save
        </Button>
      </form>
      {current && !works && <p className="t-small mt-3 text-warning">{current.name} is not {current.approved ? 'active' : 'approved'} yet, so for now new owners get no plan, no trial and no limits.</p>}
    </Card>
  );
}

const CURRENCIES = Intl.supportedValuesOf('currency');
const names = new Intl.DisplayNames('en-US', { type: 'currency' });

function PlanDialog({ plan, onClose }: { plan?: Plan; onClose: () => void }) {
  const save = useChange({ onDone: onClose, inline: true });
  const errors = fieldErrorsOf(save.error);
  return (
    <Dialog title={plan ? `Edit ${plan.name}` : 'Create a plan'} size="lg" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const number = (name: string) => Number(form.get(name));
          const name = String(form.get('name')).trim();
          const values = {
            name,
            price: number('price'),
            currency: form.get('currency'),
            interval: form.get('interval'),
            intervalCount: number('intervalCount'),
            trialDays: number('trialDays'),
            graceDays: number('graceDays'),
            courtsLimit: number('courtsLimit'),
          };
          if (plan) save.mutate({ path: `/plans/${plan.id}`, method: 'PUT', body: values, done: `${name} is saved.` });
          else save.mutate({ path: '/plans', body: { ...values, active: form.has('active') }, done: `${name} is created.` });
        }}
      >
        <p className="t-text mb-4 text-text-muted">
          {plan
            ? `Counts for whoever gets this plan from now on.${keepTerms(plan)}${plan.approved ? '' : ' Saving does not approve it: that is a separate step.'}`
            : 'A plan you create here is approved. Owners can see it and ask for it as soon as it is active.'}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField name="name" label="Name" defaultValue={plan?.name} maxLength={60} error={errors.name} />
          <div className="grid grid-cols-2 gap-3">
            <TextField name="price" label="Price" type="number" inputMode="decimal" min={0} max={1_000_000} step="0.01" defaultValue={plan?.price} error={errors.price} />
            <SelectField name="currency" label="Currency" defaultValue={plan?.currency ?? 'USD'} error={errors.currency}>
              {CURRENCIES.map((code) => (
                <option key={code} value={code}>
                  {code}, {names.of(code)}
                </option>
              ))}
            </SelectField>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <TextField name="intervalCount" label="Paid every" type="number" min={1} max={60} step={1} defaultValue={plan?.intervalCount ?? 1} error={errors.intervalCount} />
            <SelectField name="interval" label="Unit" defaultValue={plan?.interval ?? 'MONTH'} error={errors.interval}>
              <option value="MONTH">Months</option>
              <option value="YEAR">Years</option>
            </SelectField>
          </div>
          <TextField name="courtsLimit" label="Courts allowed" type="number" min={1} max={10_000} step={1} defaultValue={plan?.courtsLimit} error={errors.courtsLimit} />
          <TextField name="trialDays" label="Trial" type="number" min={0} max={365} step={1} suffix="days" defaultValue={plan?.trialDays} error={errors.trialDays} />
          <TextField name="graceDays" label="Grace period" type="number" min={0} max={90} step={1} suffix="days" hint="How long everything keeps working after the renewal date." defaultValue={plan?.graceDays} error={errors.graceDays} />
        </div>
        {!plan && (
          <div className="mt-3">
            <Checkbox name="active" label="Active from now on" defaultChecked />
          </div>
        )}
        {Object.keys(errors).length === 0 && <FormError error={save.error} />}
        <DialogButtons confirm={plan ? 'Save plan' : 'Create plan'} dismiss="Close without saving" busy={save.isPending} onClose={onClose} />
      </form>
    </Dialog>
  );
}
