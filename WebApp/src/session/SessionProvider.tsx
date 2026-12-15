import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { apiRequest, configureApiAuth } from '@/api/client';
import { USE_MOCKS } from '@/config/env';

import { SESSION_MARKER_KEY, sessionMarker, tokenStorage } from './tokenStorage';
import type { FacilityContext, MeResponse, Session } from './types';

type Status = 'loading' | 'signedOut' | 'signedIn';

/** How long a log-out may take to reach the server before it is left to the next page load. */
const SIGN_OUT_TIMEOUT_MS = 10_000;

type AuthValue = {
  status: Status;
  session: Session | null;
  /**
   * `beforeEnter` runs once the credentials are accepted and before the session
   * opens (opening it sends the owner on to the dashboard), so the login screen
   * can say hello first.
   */
  signIn: (email: string, password: string, opts?: { beforeEnter?: (session: Session) => Promise<void> }) => Promise<void>;
  signOut: () => Promise<void>;
  /** Re-reads /api/me, for example after the facility currency or profile changes. */
  refreshSession: () => Promise<void>;
  updateFacilityContext: (patch: Partial<FacilityContext>) => void;
};

const AuthContext = createContext<AuthValue | null>(null);

function toSession(me: MeResponse): Session {
  return {
    user: {
      id: me.user.id,
      firstName: me.user.firstName,
      lastName: me.user.lastName,
      email: me.user.email,
      phone: me.user.phone,
      role: me.user.role,
    },
    facility: { id: me.facility.id, name: me.facility.name, timezone: me.facility.timezone, currency: me.facility.currency },
    pendingEmail: me.pendingEmail,
  };
}

type SessionProviderProps = {
  children: ReactNode;
  /** Tests and previews can start signed in without touching storage or the network. */
  initialSession?: Session;
};

export function SessionProvider({ children, initialSession }: SessionProviderProps) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<Status>(initialSession ? 'signedIn' : 'loading');
  const [session, setSession] = useState<Session | null>(initialSession ?? null);
  const tokenRef = useRef<string | null>(null);
  const pendingSignOut = useRef<Promise<void>>(Promise.resolve());

  const clearLocal = useCallback(async () => {
    tokenRef.current = null;
    await tokenStorage.clear();
    // A log-out the server has not confirmed yet still has to be finished.
    if (sessionMarker.get() === 'signedIn') sessionMarker.clear();
    queryClient.clear();
    setSession(null);
    setStatus('signedOut');
  }, [queryClient]);

  useEffect(() => {
    configureApiAuth({
      getAccessToken: () => tokenRef.current,
      onUnauthorized: () => {
        void clearLocal();
      },
    });
  }, [clearLocal]);

  /** Only the server can end a cookie session. Never fails: until it succeeds, the marker asks the next page load to try again. */
  const endServerSession = useCallback(() => {
    if (!USE_MOCKS) sessionMarker.set('signingOut');
    pendingSignOut.current = apiRequest('/api/auth/sign-out', { method: 'POST', signal: AbortSignal.timeout(SIGN_OUT_TIMEOUT_MS) }).then(
      () => {
        if (sessionMarker.get() === 'signingOut') sessionMarker.clear();
      },
      () => {},
    );
  }, []);

  useEffect(() => {
    if (initialSession) return;
    let cancelled = false;

    const load = async () => {
      if (USE_MOCKS) tokenRef.current = await tokenStorage.get();
      else if (sessionMarker.get() === 'signingOut') endServerSession();
      if (USE_MOCKS ? !tokenRef.current : sessionMarker.get() !== 'signedIn') {
        if (!cancelled) setStatus('signedOut');
        return;
      }
      try {
        const me = await apiRequest<MeResponse>('/api/me');
        if (!cancelled) {
          setSession(toSession(me));
          setStatus('signedIn');
        }
      } catch {
        // A 401 has already cleared the session (onUnauthorized). After anything
        // else, such as being offline, it may still be good on the next load.
        if (!cancelled) setStatus('signedOut');
      }
    };
    void load();

    // All tabs share the cookie. When another tab logs out or in, follow it, so
    // this one never shows one owner's data while acting as another.
    const onStorage = (event: StorageEvent) => {
      if (USE_MOCKS || (event.key !== SESSION_MARKER_KEY && event.key !== null)) return;
      queryClient.clear();
      setSession(null);
      setStatus(event.newValue === 'signedIn' ? 'loading' : 'signedOut');
      if (event.newValue === 'signedIn') void load();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      cancelled = true;
      window.removeEventListener('storage', onStorage);
    };
  }, [initialSession, endServerSession, queryClient]);

  const signIn = useCallback(async (email: string, password: string, opts?: { beforeEnter?: (session: Session) => Promise<void> }) => {
    // A log-out still on its way would remove the cookie this is about to set.
    await pendingSignOut.current;
    const demo = await apiRequest<{ accessToken: string } | undefined>('/api/auth/sign-in', {
      method: 'POST',
      body: { email: email.trim(), password },
    });
    if (demo) {
      tokenRef.current = demo.accessToken;
      await tokenStorage.set(demo.accessToken);
    } else {
      // The live API answers with a cookie instead of a token.
      sessionMarker.set('signedIn');
    }
    const me = await apiRequest<MeResponse>('/api/me');
    const next = toSession(me);
    await opts?.beforeEnter?.(next);
    setSession(next);
    setStatus('signedIn');
  }, []);

  const signOut = useCallback(async () => {
    // Signing out locally must always succeed, even offline, so don't wait for
    // the server. It is asked first, because a demo session needs its token for that.
    endServerSession();
    await clearLocal();
  }, [clearLocal, endServerSession]);

  const refreshSession = useCallback(async () => {
    const me = await apiRequest<MeResponse>('/api/me');
    setSession(toSession(me));
  }, []);

  const updateFacilityContext = useCallback((patch: Partial<FacilityContext>) => {
    setSession((s) => (s ? { ...s, facility: { ...s.facility, ...patch } } : s));
  }, []);

  const value = useMemo(
    () => ({ status, session, signIn, signOut, refreshSession, updateFacilityContext }),
    [status, session, signIn, signOut, refreshSession, updateFacilityContext],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside <SessionProvider>');
  return value;
}

/** For signed-in screens only. The signed-in user is always the facility owner. */
export function useSession() {
  const { session } = useAuth();
  if (!session) throw new Error('useSession used while signed out');
  return { session };
}
