'use client';

import { useState } from 'react';

import type { OwnerStatus } from '@/api/types';
import { Button } from '@/ui/Button';
import { ConfirmDialog } from '@/ui/Dialog';

type Who = { id: string; name: string; email: string; status: OwnerStatus; emailConfirmed: boolean };
type Action = 'approve' | 'reject' | 'suspend' | 'reactivate';

const BUTTONS: Record<OwnerStatus, { action: Action; label: string; variant?: 'secondary' }[]> = {
  PENDING: [
    { action: 'reject', label: 'Reject', variant: 'secondary' },
    { action: 'approve', label: 'Approve' },
  ],
  ACTIVE: [{ action: 'suspend', label: 'Suspend', variant: 'secondary' }],
  DISABLED: [{ action: 'reactivate', label: 'Reactivate' }],
  REJECTED: [{ action: 'approve', label: 'Approve after all', variant: 'secondary' }],
};

/** The decisions that can be taken about this owner now. Each one is confirmed first. */
export function OwnerActions({ owner, trial }: { owner: Who; /** For example "a trial of Club for 14 days". Null when new owners get no plan. */ trial: string | null }) {
  const [asking, setAsking] = useState<Action | null>(null);
  const close = () => setAsking(null);
  const change = (action: Action, done: string) => ({ path: `/owners/${owner.id}/${action}`, done: `${owner.name} ${done}` });

  return (
    <>
      {BUTTONS[owner.status].map(({ action, label, variant }) => (
        <Button key={action} variant={variant} onClick={() => setAsking(action)}>
          {label} <span className="sr-only">{owner.name}</span>
        </Button>
      ))}
      {asking === 'approve' && (
        <ConfirmDialog title={`Approve ${owner.name}?`} confirm="Approve" change={change('approve', 'is approved.')} onClose={close}>
          <p>
            {owner.email} gets an email with a link to choose a password, and can then sign in. {trial ? `It starts ${trial} today.` : 'No plan is set for new owners, so there is no trial and there are no limits.'}
          </p>
          {!owner.emailConfirmed && <p className="text-warning">This owner has not confirmed their email address yet, so it may be wrong.</p>}
        </ConfirmDialog>
      )}
      {asking === 'reject' && (
        <ConfirmDialog title={`Reject ${owner.name}?`} confirm="Reject" danger withReason change={change('reject', 'is rejected.')} onClose={close}>
          <p>{owner.email} gets a short email that says the sign-up was not approved, without your reason. You can still approve them later.</p>
        </ConfirmDialog>
      )}
      {asking === 'suspend' && (
        <ConfirmDialog title={`Suspend ${owner.name}?`} confirm="Suspend" danger withReason change={change('suspend', 'is suspended and signed out.')} onClose={close}>
          <p>They are signed out everywhere at once and cannot sign in. Their data and their subscription stay exactly as they are, and the dates of the subscription keep running.</p>
          <p>No email is sent.</p>
        </ConfirmDialog>
      )}
      {asking === 'reactivate' && (
        <ConfirmDialog title={`Reactivate ${owner.name}?`} confirm="Reactivate" change={change('reactivate', 'can sign in again.')} onClose={close}>
          <p>They can sign in again with the password they had. Their subscription has not changed. No email is sent.</p>
        </ConfirmDialog>
      )}
    </>
  );
}
