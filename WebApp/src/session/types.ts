import type { UserProfile } from '@/domain/types';

export type FacilityContext = {
  id: string;
  name: string;
  /** IANA zone, for example "America/Chicago". All dates use this, never the phone's zone. */
  timezone: string;
  /** ISO 4217 code configured for the facility. */
  currency: string;
};

/** One role, the facility owner; the backend still authorises every request. */
export type Session = {
  user: Pick<UserProfile, 'id' | 'firstName' | 'lastName' | 'email' | 'role'> & { phone?: string };
  /** The facility the owner is operating. Display/selection context only. */
  facility: FacilityContext;
  pendingEmail?: string;
};

/** Shape of GET /api/me; the full profile comes from /api/facility. */
export type MeResponse = {
  user: UserProfile;
  facility: FacilityContext;
  /** A new login email that still has to be confirmed from its inbox. Until then `user.email` stays the old one. */
  pendingEmail?: string;
};
