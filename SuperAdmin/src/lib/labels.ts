import type { OwnerStatus, Phase } from '@/api/types';
import type { Tone } from '@/ui/Badge';

type Label = { label: string; tone: Tone };

/** The account, not the subscription. "Suspended" is what the database calls DISABLED: an approved account that is switched off, so inactive. */
export const OWNER_STATUS: Record<OwnerStatus, Label> = {
  PENDING: { label: 'Waiting for approval', tone: 'warning' },
  ACTIVE: { label: 'Active', tone: 'positive' },
  DISABLED: { label: 'Suspended', tone: 'danger' },
  REJECTED: { label: 'Rejected', tone: 'neutral' },
};

export const PHASE: Record<Phase, Label> = {
  TRIAL: { label: 'On trial', tone: 'positive' },
  ACTIVE: { label: 'Active', tone: 'positive' },
  GRACE: { label: 'In grace period', tone: 'warning' },
  EXPIRED: { label: 'Expired', tone: 'danger' },
  TRIAL_ENDED: { label: 'Trial ended', tone: 'danger' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
  NONE: { label: 'No plan', tone: 'neutral' },
};

/** The stored status, in the history. Whether it has ended depends on the date, so that is not in it. */
export const STORED_STATUS: Record<string, string> = { TRIALING: 'Trial', ACTIVE: 'Paid plan', PAST_DUE: 'Paid plan, payment due', CANCELLED: 'Cancelled' };

export const ACTIONS: Record<string, string> = {
  OWNER_APPROVED: 'Approved an owner',
  OWNER_REJECTED: 'Rejected an owner',
  OWNER_SUSPENDED: 'Suspended an owner',
  OWNER_REACTIVATED: 'Reactivated an owner',
  SUBSCRIPTION_ASSIGNED: 'Gave a plan',
  SUBSCRIPTION_RENEWED: 'Renewed a subscription',
  SUBSCRIPTION_CANCELLED: 'Cancelled a subscription',
  PLAN_CREATED: 'Created a plan',
  PLAN_EDITED: 'Edited a plan',
  PLAN_APPROVED: 'Approved a plan',
  PLAN_ACTIVATED: 'Activated a plan',
  PLAN_DEACTIVATED: 'Deactivated a plan',
  PLAN_FOR_NEW_OWNERS: 'Chose the plan for new owners',
  OPPORTUNITY_RULE_CHANGED: 'Changed an opportunity setting',
  PASSWORD_CHANGED: 'Changed the password',
  PASSWORD_RESET_BY_SEED: 'Password replaced on the server',
};

export const RULES: Record<string, { title: string; about: string }> = {
  quietCourt: { title: 'Quiet courts', about: 'A court that is mostly empty in a part of the weekdays. Suggests a discount for those hours.' },
  fullEvenings: { title: 'Full evenings', about: 'The same evening fully booked, week after week. Suggests a higher price.' },
  unpaidBalance: { title: 'Unpaid balances', about: 'Games that were played and not fully paid, the largest first. Suggests a reminder.' },
  lateCancellation: { title: 'Late cancellations', about: 'A customer with a booking coming up who cancelled late before. Suggests confirming it.' },
  lapsedRegular: { title: 'Regulars who stopped coming', about: 'A customer who came often and then stopped. Suggests getting in touch.' },
};
