import type { MetadataRoute } from 'next';

import { PUBLIC_PATHS, SITE_URL } from '@/config/site';

/** The signed-in app is also noindex per page; listing it here saves crawlers time on screens needing a session. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: [...PUBLIC_PATHS],
      disallow: [
        '/booking',
        '/bookings',
        '/court',
        '/courts',
        '/customer',
        '/customers',
        '/payments',
        '/pricing',
        '/facility',
        '/opportunities',
        '/notifications',
        '/settings',
        '/more',
        '/reset-password',
        '/verify-email',
      ],
    },
    ...(SITE_URL ? { sitemap: new URL('/sitemap.xml', SITE_URL).toString(), host: SITE_URL.origin } : {}),
  };
}
