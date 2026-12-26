import { numberFormat } from '@comprobify/core/format';
import {
  API_KEY_PRESETS,
  API_KEY_SCOPES,
  ecuadorDate,
  hasFeature,
  limitOf,
  listApiKeys,
  listCompanyAssistantGrants,
  listIssuePoints,
  listWebhookEndpoints,
  systemClock,
  WEBHOOK_EVENT_TYPES,
} from '@comprobify/core';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AssistantGrants } from '@/components/assistant-grants';
import { FeatureLocked } from '@/components/feature-locked';
import { NoAccess } from '@/components/no-access';
import { PageHeader } from '@/components/page-header';
import { pageTitle } from '@/server/page-title';
import { getRuntime } from '@/server/runtime';
import { loadShell } from '@/server/shell';
import { revokeCompanyAssistantAction } from './actions';
import { KeyManager } from './key-manager';
import { WebhookManager } from './webhook-manager';

export const generateMetadata = pageTitle('integrations');

// ADR-068, ADR-069, ADR-074: the company's keys for the public API, its webhooks and its members'
// AI assistants, each shown to whom may manage it. Core enforces every rule; the page only hides what it would refuse.
export default async function IntegrationsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { actor } = await loadShell(locale);
  const may = {
    keys: actor.permissions.includes('api_keys.manage'),
    webhooks: actor.permissions.includes('webhooks.manage'),
    assistants: actor.permissions.includes('assistants.manage'),
  };
  if (!may.keys && !may.webhooks && !may.assistants) return <NoAccess />;
  const show = {
    keys: may.keys && hasFeature(actor, 'API_KEYS'),
    webhooks: may.webhooks && hasFeature(actor, 'WEBHOOKS'),
    assistants: may.assistants && hasFeature(actor, 'MCP_READ'),
  };
  if (!show.keys && !show.webhooks && !show.assistants) return <FeatureLocked actor={actor} />;

  const { db } = await getRuntime();
  const [keys, points, endpoints, grants] = await Promise.all([
    show.keys ? listApiKeys(actor, db) : [],
    show.keys ? listIssuePoints(actor, db) : [],
    show.webhooks ? listWebhookEndpoints(actor, db) : [],
    show.assistants ? listCompanyAssistantGrants(actor, db) : [],
  ]);
  const tAssistants = await getTranslations('assistants');
  const t = await getTranslations('integrations');
  const now = systemClock.now();
  const dateFormat = new Intl.DateTimeFormat(locale === 'en' ? 'en' : 'es-EC', {
    dateStyle: 'medium',
    timeZone: 'America/Guayaquil',
  });
  const when = (at: Date | null) => (at ? dateFormat.format(at) : null);
  const number = numberFormat(locale === 'en' ? 'en' : 'es');

  return (
    <div className="max-w-5xl space-y-10">
      <PageHeader className="mb-0" title={t('title')} description={t('description')} />
      {show.keys && (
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
      )}
      {show.webhooks && (
        <WebhookManager
          endpoints={endpoints.map((endpoint) => ({
            id: endpoint.id,
            label: endpoint.description ?? new URL(endpoint.url).hostname,
            url: endpoint.url,
            events: endpoint.events,
            status: endpoint.active ? 'ACTIVE' : (endpoint.disabledReason ?? 'MANUAL'),
            failingSince: when(endpoint.failingSince),
            createdBy: endpoint.createdByName,
            createdAt: when(endpoint.createdAt)!,
          }))}
          events={WEBHOOK_EVENT_TYPES}
          limit={limitOf(actor.entitlements, 'WEBHOOK_ENDPOINTS_MAX')}
          mode={actor.tenantMode}
        />
      )}
      {show.assistants && (
        <section aria-labelledby="assistants-heading" className="space-y-4">
          <div>
            <h2 id="assistants-heading" className="text-base font-semibold">
              {tAssistants('companyTitle')}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {tAssistants('companyDescription')}
            </p>
          </div>
          <AssistantGrants
            labelledBy="assistants-heading"
            whoLabel={tAssistants('table.member')}
            revokeAction={revokeCompanyAssistantAction}
            grants={grants.map((grant) => ({
              id: grant.id,
              assistant: grant.assistant,
              who: grant.userName ?? '—',
              whoDetail: grant.userEmail,
              test: false,
              write: grant.scopes.includes('mcp:write'),
              grantedAt: when(grant.grantedAt) ?? '—',
            }))}
          />
        </section>
      )}
    </div>
  );
}
