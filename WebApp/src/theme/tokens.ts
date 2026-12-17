/**
 * SportVenue design tokens (v4, "stone and ink").
 *
 * Visual language: a warm stone canvas, ink-black primary actions, soft
 * oversized radii and one court-green signal colour. Editorial and calm on the
 * marketing page, readable and spacious in the app.
 *
 * The colour values live as CSS variables in app/globals.css (light and dark
 * under :root[data-theme]); Tailwind exposes them as bg-surface, text-accent,
 * and so on. `colors` below gives the same tokens as var() references for the
 * few places that need a colour in an inline style.
 *
 * Shapes, as in globals.css:
 *   status tags                -> rounded-badge (6)
 *   buttons, inputs            -> rounded-control (10)
 *   cards, list groups         -> rounded-card (14)
 *   hero panels, sheets        -> rounded-hero (22)
 *   chips, nav, icon buttons   -> rounded-full (pill / circle)
 */

const TOKENS = [
  'background',
  'surface',
  'surfaceRaised',
  'surfaceMuted',
  'glass',
  'glassBand',
  'border',
  'borderStrong',
  'text',
  'textMuted',
  'textSubtle',
  'primary',
  'onPrimary',
  'accent',
  'accentStrong',
  'accentSoft',
  'accentDecor',
  'onAccent',
  'ink',
  'onInk',
  'onInkMuted',
  'inkAccent',
  'inkLine',
  'warning',
  'warningSoft',
  'danger',
  'dangerSoft',
  'track',
  'skeleton',
  'backdrop',
  'shadow',
] as const;

export type ColorToken = (typeof TOKENS)[number];
export type ColorTokens = Record<ColorToken, string>;

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** Theme-aware colours as CSS variable references, safe to use before hydration. */
export const colors = Object.fromEntries(TOKENS.map((t) => [t, `var(--${kebab(t)})`])) as ColorTokens;

export const radius = {
  badge: 6,
  control: 10,
  card: 14,
  hero: 22,
  full: 999,
} as const;


/** Typography variants, each backed by a `t-<variant>` utility in globals.css. */
export const TYPOGRAPHY_VARIANTS = [
  'display-mega',
  'display-xl',
  'display-lg',
  'display-md',
  'display-sm',
  'title-md',
  'title-sm',
  'body-md',
  'body-strong',
  'body-sm',
  'caption',
  'caption-uppercase',
  'button',
  'nav-link',
  // App (dashboard) scale
  'page-title',
  'stat',
  'heading',
  'text',
  'text-strong',
  'small',
  'label',
  'mini',
  'overline',
] as const;

export type TypographyVariant = (typeof TYPOGRAPHY_VARIANTS)[number];
