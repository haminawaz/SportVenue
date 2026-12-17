const KEY = 'sportvenue.accessToken';
export const SESSION_MARKER_KEY = 'sportvenue.session';

/** The demo's token (the live API uses an HttpOnly cookie), in sessionStorage so it ends with the tab. */
function webStore(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

export const tokenStorage = {
  async get(): Promise<string | null> {
    try {
      return webStore()?.getItem(KEY) ?? null;
    } catch {
      return null;
    }
  },
  async set(token: string) {
    try {
      webStore()?.setItem(KEY, token);
    } catch {
      // Storage blocked: the session simply won't survive a reload.
    }
  },
  async clear() {
    try {
      webStore()?.removeItem(KEY);
    } catch {
      // Nothing stored.
    }
  },
};

/** Records that a cookie session exists and grants nothing; "signingOut" means the server hasn't confirmed yet. */
export const sessionMarker = {
  get(): 'signedIn' | 'signingOut' | null {
    try {
      const value = window.localStorage.getItem(SESSION_MARKER_KEY);
      return value === 'signedIn' || value === 'signingOut' ? value : null;
    } catch {
      return null;
    }
  },
  set(value: 'signedIn' | 'signingOut') {
    try {
      window.localStorage.setItem(SESSION_MARKER_KEY, value);
    } catch {
      // Storage blocked: the session won't be picked up after a reload.
    }
  },
  clear() {
    try {
      window.localStorage.removeItem(SESSION_MARKER_KEY);
    } catch {
      // Nothing stored.
    }
  },
};
