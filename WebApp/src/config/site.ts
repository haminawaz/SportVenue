import type { Metadata } from 'next';

/** URL from NEXT_PUBLIC_SITE_URL or Vercel's domain; without either, links stay relative and the sitemap is empty. */

function fromEnv(): URL | null {
  const raw = process.env.NEXT_PUBLIC_SITE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '');
  if (!raw) return null;
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

export const SITE_URL: URL | null = fromEnv();

export const SITE_NAME = 'SportVenue';

/** The marketing description used across the public pages (the landing page's own copy). */
export const SITE_DESCRIPTION = 'Bookings, payments and customers for every court, in one place. Built for padel, tennis, futsal and squash venues.';

/** Public, indexable pages, for the sitemap. */
export const PUBLIC_PATHS = ['/welcome', '/request-demo', '/sign-in', '/privacy', '/terms', '/cookies'] as const;

/** The share image (app/opengraph-image.png, 1200x630) and its alt text (app/opengraph-image.alt.txt). */
const SHARE_IMAGE = {
  url: '/opengraph-image.png',
  width: 1200,
  height: 630,
  alt: 'SportVenue: the back office for your sports facility. The SportVenue dashboard for a padel club.',
};

/** Metadata merges shallowly, so a page setting its own openGraph or twitter must spread these in first. */
export const OPEN_GRAPH_BASE = { type: 'website', siteName: SITE_NAME, locale: 'en_US', images: [SHARE_IMAGE] } satisfies Metadata['openGraph'];
export const TWITTER_BASE = { card: 'summary_large_image', images: [SHARE_IMAGE] } satisfies Metadata['twitter'];
