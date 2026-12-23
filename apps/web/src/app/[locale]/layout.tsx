import { Toaster } from '@comprobify/ui/components/sonner';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale, NextIntlClientProvider } from 'next-intl';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import type { ReactNode } from 'react';
import { loadHostEnv } from '@comprobify/config/env';
import { routing } from '@/i18n/routing';
import { siteOrigin } from '@/lib/seo';

type Props = { children: ReactNode; params: Promise<{ locale: string }> };

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'metadata' });
  return {
    // Full URLs in canonical, hreflang and Open Graph point at the landing host (ADR-048).
    metadataBase: siteOrigin(loadHostEnv()),
    // Only the public pages are listed; they say so themselves (lib/seo.ts).
    robots: { index: false, follow: false },
    title: { template: '%s · Comprobify', default: 'Comprobify' },
    description: t('description'),
    icons: { icon: { url: '/icon.svg', type: 'image/svg+xml' } },
  };
}

export default async function LocaleLayout({ children, params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  return (
    <NextIntlClientProvider>
      {children}
      {/* Top centre: bottom right is where a form's buttons are. Closable, so one never has to wait. */}
      <Toaster position="top-center" closeButton />
    </NextIntlClientProvider>
  );
}
