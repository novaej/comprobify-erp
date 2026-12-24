import { numberFormat } from '@comprobify/core/format';
import {
  API_KEY_PRESETS,
  API_KEY_SCOPES,
  ecuadorDate,
  hasFeature,
  limitOf,
  listApiKeys,
  listIssuePoints,
  systemClock,
} from '@comprobify/core';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { FeatureLocked } from '@/components/feature-locked';
import { NoAccess } from '@/components/no-access';
import { PageHeader } from '@/components/page-header';
import { pageTitle } from '@/server/page-title';
import { getRuntime } from '@/server/runtime';
import { loadShell } from '@/server/shell';
import { KeyManager } from './key-manager';

export const generateMetadata = pageTitle('integrations');

// ADR-068: the company's keys for the public API. Core enforces every rule; the page only hides
// what it would refuse.
export default async function IntegrationsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { actor } = await loadShell(locale);
  if (!actor.permissions.includes('api_keys.manage')) return <NoAccess />;
  if (!hasFeature(actor, 'API_KEYS')) return <FeatureLocked actor={actor} />;

  const { db } = await getRuntime();
  const [keys, points] = await Promise.all([listApiKeys(actor, db), listIssuePoints(actor, db)]);
  const t = await getTranslations('integrations');
  const now = systemClock.now();
  const dateFormat = new Intl.DateTimeFormat(locale === 'en' ? 'en' : 'es-EC', {
    dateStyle: 'medium',
    timeZone: 'America/Guayaquil',
  });
  const when = (at: Date | null) => (at ? dateFormat.format(at) : null);
  const number = numberFormat(locale === 'en' ? 'en' : 'es');

  return (
    <div className="max-w-5xl">
      <PageHeader title={t('title')} description={t('description')} />
      <KeyManager
        keys={keys.map((key) => ({
          id: key.id,
          name: key.name,
          prefix: key.prefix,
          scopes: key.scopes,
          issuePoints: key.issuePoints,
          createdBy: key.createdByName,
          createdAt: when(key.createdAt)!,
          lastUsed: when(key.lastUsedAt),
          requests: number.format(key.requests30d),
          expires: when(key.expiresAt),
          revoked: when(key.revokedAt),
          revokedBy: key.revokedByName,
          status: key.revokedAt
            ? 'REVOKED'
            : key.expiresAt && key.expiresAt <= now
              ? 'EXPIRED'
              : 'ACTIVE',
        }))}
        points={points.map((point) => ({
          code: `${point.branchCode}-${point.pointCode}`,
          label: `${point.branchCode}-${point.pointCode} ${point.branchName}`,
        }))}
        allowed={API_KEY_SCOPES.filter((scope) => actor.permissions.includes(scope))}
        presets={API_KEY_PRESETS}
        mode={actor.tenantMode}
        limit={limitOf(actor.entitlements, 'API_KEYS_MAX')}
        today={ecuadorDate(now)}
      />
    </div>
  );
}
