import { loadHostEnv } from '@comprobify/config/env';
import type { MetadataRoute } from 'next';
import { routing } from '@/i18n/routing';
import { languageAlternates, PUBLIC_PAGES, siteOrigin } from '@/lib/seo';

// The hosts come from the runtime env, not the build's.
export const dynamic = 'force-dynamic';

// The public pages in each language, on the landing host (ADR-048).
export default function sitemap(): MetadataRoute.Sitemap {
  const origin = siteOrigin(loadHostEnv());
  if (!origin) return [];
  const full = (path: string) => new URL(path, origin).toString();
  return PUBLIC_PAGES.flatMap((page) => {
    const languages = Object.fromEntries(
      Object.entries(languageAlternates(page)).map(([lang, path]) => [lang, full(path)]),
    );
    return routing.locales.map((locale) => ({
      url: full(`/${locale}${page}`),
      alternates: { languages },
    }));
  });
}
