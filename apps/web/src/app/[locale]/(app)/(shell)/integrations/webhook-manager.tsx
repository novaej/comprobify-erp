'use client';

import { Button } from '@comprobify/ui/components/button';
import { ChevronRight, Plus, Webhook } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { EmptyState } from '@/components/empty-state';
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
import { Link } from '@/i18n/navigation';
import { SecretDialog, WebhookFormDialog } from './webhook-dialogs';
import { ENDPOINT_TONE, eventKey, type EndpointStatus } from './webhook-labels';

export type WebhookView = {
  id: string;
  label: string;
  url: string;
  events: string[];
  status: EndpointStatus;
  // Formatted already.
  failingSince: string | null;
  createdBy: string | null;
  createdAt: string;
};

// ADR-069: the company's webhook endpoints. Each opens its own page, with its actions and log.
export function WebhookManager({
  endpoints,
  events,
  limit,
  mode,
}: {
  endpoints: WebhookView[];
  events: readonly string[];
  limit: number | null;
  mode: 'TEST' | 'PRODUCTION';
}) {
  const t = useTranslations('integrations.webhooks');
  const headingId = useId();
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const atLimit = limit !== null && endpoints.length >= limit;

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <div>
        <h2 id={headingId} className="text-base font-semibold">
          {t('title')}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('description')} {mode === 'TEST' ? t('modeTest') : t('modeLive')}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <p className="text-sm text-muted-foreground">
          {limit === null
            ? t('usageUnlimited', { used: endpoints.length })
            : t('usage', { used: endpoints.length, limit })}
        </p>
        <Button size="sm" onClick={() => setCreating(true)} disabled={atLimit}>
          <Plus className="mr-1.5 h-4 w-4" aria-hidden />
          {t('create')}
        </Button>
      </div>

      {endpoints.length === 0 ? (
        <TableCard>
          <EmptyState icon={Webhook} title={t('empty')} description={t('emptyHint')} />
        </TableCard>
      ) : (
        <TableCard>
          <StackTable aria-labelledby={headingId}>
            <StackHeader>
              <StackRow className="bg-muted/40">
                <StackHead className="pl-4">{t('table.endpoint')}</StackHead>
                <StackHead>{t('table.events')}</StackHead>
                <StackHead>{t('table.status')}</StackHead>
                <StackHead className="pr-4">
                  <span className="sr-only">{t('table.open', { name: '' })}</span>
                </StackHead>
              </StackRow>
            </StackHeader>
            <StackBody>
              {endpoints.map((endpoint) => (
                <StackRow key={endpoint.id}>
                  <StackCell heading className="pl-4 whitespace-normal">
                    <Link
                      href={`/integrations/webhooks/${endpoint.id}`}
                      className="font-medium break-words hover:underline"
                    >
                      {endpoint.label}
                    </Link>
                    <p className="font-mono text-xs break-all text-muted-foreground">
                      {endpoint.url}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t('createdBy', {
                        name: endpoint.createdBy ?? '—',
                        date: endpoint.createdAt,
                      })}
                    </p>
                  </StackCell>
                  <StackCell label={t('table.events')} className="whitespace-normal">
                    <p className="text-xs">
                      {endpoint.events.length === events.length
                        ? t('allEvents')
                        : endpoint.events.map((type) => t(`events.${eventKey(type)}`)).join(', ')}
                    </p>
                  </StackCell>
                  <StackCell label={t('table.status')}>
                    <ToneBadge tone={ENDPOINT_TONE[endpoint.status]}>
                      {t(`status.${endpoint.status}`)}
                    </ToneBadge>
                    {endpoint.status === 'ACTIVE' && endpoint.failingSince && (
                      <p className="mt-1 text-xs text-warning">
                        {t('failingSince', { date: endpoint.failingSince })}
                      </p>
                    )}
                  </StackCell>
                  <StackCell className="pr-4 text-right">
                    <Link
                      href={`/integrations/webhooks/${endpoint.id}`}
                      aria-label={t('table.open', { name: endpoint.label })}
                      className="inline-flex rounded-md p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <ChevronRight className="h-4 w-4" aria-hidden />
                    </Link>
                  </StackCell>
                </StackRow>
              ))}
            </StackBody>
          </StackTable>
        </TableCard>
      )}

      {creating && (
        <WebhookFormDialog
          endpoint={null}
          events={events}
          onClose={() => setCreating(false)}
          onCreated={(created) => {
            setCreating(false);
            setSecret(created);
          }}
        />
      )}
      {secret && (
        <SecretDialog
          title={t('createdTitle')}
          description={t('createdDescription')}
          secret={secret}
          onClose={() => setSecret(null)}
        />
      )}
    </section>
  );
}
