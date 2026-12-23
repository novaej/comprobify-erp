import { loadHostEnv } from '@comprobify/config/env';
import type { MetadataRoute } from 'next';
import { siteOrigin } from '@/lib/seo';

// The hosts come from the runtime env, not the build's.
export const dynamic = 'force-dynamic';

// Crawling is allowed everywhere so the app's noindex is seen; only the public pages say index.
export default function robots(): MetadataRoute.Robots {
  const origin = siteOrigin(loadHostEnv());
  return {
    rules: { userAgent: '*', allow: '/', disallow: '/api/' },
    ...(origin ? { sitemap: new URL('/sitemap.xml', origin).toString() } : {}),
  };
}
