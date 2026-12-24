import {
  getWebhookEndpoint,
  hasFeature,
  isDomainError,
  listWebhookDeliveries,
  RETENTION,
  WEBHOOK_EVENT_TYPES,
  WEBHOOK_MAX_ATTEMPTS,
  type WebhookEndpointView,
} from '@comprobify/core';
import { Send } from 'lucide-react';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { DetailTile } from '@/components/detail-tile';
import { EmptyState } from '@/components/empty-state';
import { FeatureLocked } from '@/components/feature-locked';
import { ListPager } from '@/components/list-pager';
import { LiveRefresh } from '@/components/live-refresh';
import { NoAccess } from '@/components/no-access';
import { PageHeader } from '@/components/page-header';
import { SectionCard } from '@/components/section-card';
import {
  StackBody,
  StackCell,
  StackHead,
  StackHeader,
  StackRow,
  StackTable,
  TableCard,
} from '@/components/stack-table';
import { ToneBadge } from '@/components/tone-badge';
import { pageTitle } from '@/server/page-title';
import { getRuntime } from '@/server/runtime';
import { loadShell } from '@/server/shell';
import { DELIVERY_TONE, ENDPOINT_TONE, eventKey } from '../../webhook-labels';
import { EndpointActions, ResendButton } from './endpoint-actions';

export const generateMetadata = pageTitle('webhook');

// ADR-069: one endpoint, what can be done with it, and what was sent to it.
export default async function WebhookPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ after?: string; before?: string }>;
}) {
  const [{ locale, id }, search] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const { actor } = await loadShell(locale);
  if (!actor.permissions.includes('webhooks.manage')) return <NoAccess />;
  if (!hasFeature(actor, 'WEBHOOKS')) return <FeatureLocked actor={actor} />;

  const { db } = await getRuntime();
  let endpoint: WebhookEndpointView;
  try {
    endpoint = await getWebhookEndpoint(actor, db, { id });
  } catch (error) {
    if (isDomainError(error, 'WEBHOOK_ENDPOINT_NOT_FOUND')) notFound();
    throw error;
  }
  const list = await listWebhookDeliveries(actor, db, {
    endpointId: endpoint.id,
    after: search.after,
    before: search.before,
  });
  const t = await getTranslations('integrations.webhooks');
  const when = new Intl.DateTimeFormat(locale === 'en' ? 'en' : 'es-EC', {
    dateStyle: 'short',
    timeStyle: 'medium',
    timeZone: 'America/Guayaquil',
  });
  const label = endpoint.description ?? new URL(endpoint.url).hostname;
  const status = endpoint.active ? 'ACTIVE' : (endpoint.disabledReason ?? 'MANUAL');
  const eventLabel = (type: string) =>
    (WEBHOOK_EVENT_TYPES as readonly string[]).includes(type)
      ? t(`events.${eventKey(type)}`)
      : t('testEvent');
  const pageHref = (cursor: { after?: string; before?: string }) => ({
    pathname: `/integrations/webhooks/${endpoint.id}` as const,
    query: cursor,
  });
  const pending = list.rows.some((row) => row.status === 'PENDING');

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        className="mb-0"
        title={
          <span className="flex flex-wrap items-center gap-3">
            <span className="break-words">{label}</span>
            <ToneBadge tone={ENDPOINT_TONE[status]}>{t(`status.${status}`)}</ToneBadge>
          </span>
        }
        description={t(`statusHelp.${status}`)}
        backHref="/integrations"
        backLabel={t('back')}
      />
      <EndpointActions
        endpoint={{
          id: endpoint.id,
          url: endpoint.url,
          description: endpoint.description,
          events: endpoint.events,
        }}
        label={label}
        active={endpoint.active}
        events={WEBHOOK_EVENT_TYPES}
      />

      <SectionCard title={t('summary')}>
        <dl className="grid gap-2 sm:grid-cols-2">
          <DetailTile
            label={t('url')}
            value={<span className="font-mono text-xs break-all">{endpoint.url}</span>}
          />
          <DetailTile
            label={t('createdLabel')}
            value={when.format(endpoint.createdAt)}
            detail={endpoint.createdByName}
          />
          <DetailTile
            label={t('eventsLabel')}
            value={
              endpoint.events.length === WEBHOOK_EVENT_TYPES.length
                ? t('allEvents')
                : endpoint.events.map(eventLabel).join(', ')
            }
          />
          {endpoint.failingSince && (
            <DetailTile label={t('failingLabel')} value={when.format(endpoint.failingSince)} />
          )}
          {endpoint.previousSecretUntil && (
            <DetailTile
              label={t('previousSecretLabel')}
              value={when.format(endpoint.previousSecretUntil)}
            />
          )}
        </dl>
      </SectionCard>

      <section aria-labelledby="deliveries-title" className="space-y-3">
        <div>
          <h2 id="deliveries-title" className="text-sm font-semibold">
            {t('deliveries.title')}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('deliveries.description', {
              days: RETENTION.webhookDays,
              attempts: WEBHOOK_MAX_ATTEMPTS,
            })}
          </p>
        </div>
        <LiveRefresh active={pending} />
        <TableCard>
          {list.rows.length === 0 ? (
            <EmptyState
              icon={Send}
              title={t('deliveries.empty')}
              description={t('deliveries.emptyHint')}
            />
          ) : (
            <StackTable aria-labelledby="deliveries-title">
              <StackHeader>
                <StackRow className="bg-muted/40">
                  <StackHead className="pl-4">{t('deliveries.event')}</StackHead>
                  <StackHead>{t('deliveries.status')}</StackHead>
                  <StackHead>{t('deliveries.attempts')}</StackHead>
                  <StackHead>{t('deliveries.date')}</StackHead>
                  <StackHead className="pr-4">
                    <span className="sr-only">{t('deliveries.actions')}</span>
                  </StackHead>
                </StackRow>
              </StackHeader>
              <StackBody>
                {list.rows.map((row) => (
                  <StackRow key={row.id}>
                    <StackCell heading className="pl-4 whitespace-normal">
                      <p className="font-medium">{eventLabel(row.eventType)}</p>
                      <p className="font-mono text-xs break-all text-muted-foreground">
                        {row.eventId}
                      </p>
                    </StackCell>
                    <StackCell label={t('deliveries.status')}>
                      <ToneBadge tone={DELIVERY_TONE[row.status] ?? 'neutral'}>
                        {t(`deliveries.statuses.${row.status}`)}
                      </ToneBadge>
                      {row.status === 'PENDING' && row.nextAttemptAt && row.attempts > 0 && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {t('deliveries.next', { date: when.format(row.nextAttemptAt) })}
                        </p>
                      )}
                    </StackCell>
                    <StackCell label={t('deliveries.attempts')} className="text-sm">
                      <span className="tabular-nums">{row.attempts}</span>
                      {row.lastOutcome && (
                        <p className="text-xs text-muted-foreground">
                          {t(`deliveries.outcomes.${row.lastOutcome}`)}
                          {row.lastHttpStatus !== null && ` · HTTP ${row.lastHttpStatus}`}
                        </p>
                      )}
                    </StackCell>
                    <StackCell
                      label={t('deliveries.date')}
                      className="whitespace-nowrap text-muted-foreground tabular-nums"
                    >
                      <time dateTime={row.createdAt.toISOString()}>
                        {when.format(row.createdAt)}
                      </time>
                    </StackCell>
                    <StackCell className="pr-4 text-right">
                      {row.status !== 'PENDING' && endpoint.active && (
                        <ResendButton id={row.id} event={eventLabel(row.eventType)} />
                      )}
                    </StackCell>
                  </StackRow>
                ))}
              </StackBody>
            </StackTable>
          )}
        </TableCard>
        <ListPager
          label={t('deliveries.pagination')}
          previous={list.previous ? pageHref({ before: list.previous }) : null}
          next={list.next ? pageHref({ after: list.next }) : null}
        />
      </section>
    </div>
  );
}
