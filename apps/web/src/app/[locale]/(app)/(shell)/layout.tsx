import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { AppShell } from '@/components/shell/app-shell';
import { testSide } from '@/lib/test-side';
import { getRuntime } from '@/server/runtime';
import { loadShell } from '@/server/shell';

// A tab on the test copy says so, beside one on the real company.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const [{ active }, { env }] = await Promise.all([loadShell(locale), getRuntime()]);
  const side = testSide(active.mode, env.APP_ENV);
  if (!side) return {};
  const t = await getTranslations({ locale, namespace: 'shell.testSide' });
  return { title: { template: `[${t(`${side}.tab`)}] %s · Comprobify`, default: 'Comprobify' } };
}

export default async function ShellLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  return <AppShell locale={locale}>{children}</AppShell>;
}
