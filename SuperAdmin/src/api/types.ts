/** What the admin API sends. Moments are ISO times in UTC. Days are "2026-12-31" on the facility's calendar. */

export type Page<T> = { items: T[]; nextCursor: string | null; total: number };

export type Me = { email: string; passwordChangedAt: string };

export type OwnerStatus = 'PENDING' | 'ACTIVE' | 'DISABLED' | 'REJECTED';
export type Phase = 'NONE' | 'TRIAL' | 'TRIAL_ENDED' | 'ACTIVE' | 'GRACE' | 'EXPIRED' | 'CANCELLED';

type Account = { id: string; name: string; email: string; status: OwnerStatus; emailConfirmed: boolean; registeredAt: string };

export type OwnerRow = Account & {
  facilityName: string;
  city: string;
  phase: Phase;
  ended: boolean;
  plan: string | null;
  renewsOn: string | null;
  lastDay: string | null;
  requestedAt: string | null;
  /** Null with a `requestedAt`: they asked to renew the plan they have. */
  requestedPlan: string | null;
};

/** What an owner asked for. The plan and its dates are those of today, also once it is answered. */
export type RenewalRequest = {
  id: string;
  owner: Pick<Account, 'id' | 'name' | 'email' | 'status'>;
  facilityName: string;
  phase: Phase;
  ended: boolean;
  plan: string | null;
  renewsOn: string | null;
  lastDay: string | null;
  /** Null in an open request: to renew the plan they have. */
  requestedPlan: string | null;
  requestedBy: string;
  requestedAt: string;
  answeredAt: string | null;
};

export type Price = { price: number; currency: string; interval: 'MONTH' | 'YEAR'; intervalCount: number };

export type Subscription = Price & {
  phase: Phase;
  ended: boolean;
  plan: string;
  planId: string | null;
  renewsOn: string;
  lastDay: string;
  graceDays: number;
  courtsLimit: number;
  startedAt: string;
  version: string;
};

export type Owner = Account & {
  phone: string | null;
  facility: {
    name: string;
    sports: string[];
    address: string;
    city: string;
    state: string | null;
    postalCode: string | null;
    country: string | null;
    /** Empty until the owner fills it in, like the address and the email. */
    phone: string;
    email: string;
    website: string | null;
    timezone: string;
    signupCourts: string | null;
    signupNote: string | null;
  };
  courtsUsed: number;
  subscription: Subscription | null;
  /** Open only. Without a plan: to renew the one they have. */
  request: { plan: string | null; planId: string | null; at: string; by: string } | null;
};

/** A stored state of somebody's terms. */
export type Terms = Price & { plan: string; status: string; courtsLimit: number; graceDays?: number; renewsOn: string };
export type HistoryEntry = { id: string; at: string; actor: string; before: Terms | null; after: Terms | null };

export type PlanValues = Price & { name: string; trialDays: number; graceDays: number; courtsLimit: number };
export type Plan = PlanValues & { id: string; active: boolean; approved: boolean; forSignUps: boolean; facilities: number };

export type Hours = { from: string; to: string };
export type Rule = { kind: string; enabled: boolean; approved: boolean; mostAtOnce: number; raiseAgainAfterDays: number; settings: Record<string, unknown> };

export type AuditEntry = {
  id: string;
  at: string;
  adminEmail: string;
  action: string;
  targetType: string;
  targetId: string | null;
  target: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  details: Record<string, unknown> | null;
};

export type Dashboard = {
  owners: Record<'total' | 'pending' | 'approved' | 'active' | 'suspended' | 'rejected', number>;
  subscriptions: Record<'trial' | 'active' | 'grace' | 'expired' | 'trialEnded' | 'cancelled' | 'none', number>;
  waiting: { planRequests: number; unapprovedPlans: number };
};
