const KEY = 'sportvenue.accessToken';
export const SESSION_MARKER_KEY = 'sportvenue.session';

/**
 * The demo's access token. Only the mock server hands one out: the live API
 * keeps the session in an HttpOnly cookie, which scripts cannot read. It lives
 * in sessionStorage, so it survives a reload but ends with the tab. (The
 * mobile app uses the device keychain instead.)
 */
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

/**
 * What this browser knows about its session with the live API. The cookie is
 * invisible to scripts, so this remembers that there is one: visitors who never
 * signed in then don't call the API at all. It holds no secret and grants
 * nothing; the API decides who is signed in.
 *
 * "signingOut" means the server has not confirmed a log-out yet. If it never
 * does (offline, or the tab was closed), the cookie still works and the next
 * page load has to finish the job.
 */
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
