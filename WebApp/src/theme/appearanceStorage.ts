export type Appearance = 'system' | 'light' | 'dark';

const APPEARANCE_KEY = 'sportvenue.appearance';

function isAppearance(v: unknown): v is Appearance {
  return v === 'system' || v === 'light' || v === 'dark';
}

/** A convenience only: without storage the app follows the system setting. */
export const appearanceStorage = {
  get(): Appearance | null {
    try {
      const raw = typeof window !== 'undefined' ? window.localStorage.getItem(APPEARANCE_KEY) : null;
      return isAppearance(raw) ? raw : null;
    } catch {
      return null;
    }
  },
  set(value: Appearance) {
    try {
      if (typeof window !== 'undefined') window.localStorage.setItem(APPEARANCE_KEY, value);
    } catch {
      // Storage blocked: the choice lasts for this session only.
    }
  },
};

/** Inlined in the root layout before hydration, so the first paint uses the right scheme without a light flash. */
export const themeBootScript = `(function(){try{var a=localStorage.getItem('${APPEARANCE_KEY}');var d=a==='dark'||((a===null||a==='system')&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.setAttribute('data-theme',d?'dark':'light');}catch(e){}})();`;
