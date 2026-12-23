import {
  EMAIL_LOG_GROUPS,
  EMAIL_LOG_SORTS,
  EMAIL_OUTCOMES,
  emailLogFilters,
  listEmailLog,
  RETENTION,
  type EmailLogFilters as Filters,
} from '@comprobify/core';
import { ChevronRight, Mail } from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { EmptyState } from '@/components/empty-state';
import { ListPager } from '@/components/list-pager';
import { NoAccess } from '@/components/no-access';
import { PageHeader } from '@/components/page-header';
import { SortHead } from '@/components/sort-head';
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
import { listAddress, withBack } from '@/lib/back';
import { listParams } from '@/server/list-params';
import { pageTitle } from '@/server/page-title';
import { getRuntime } from '@/server/runtime';
import { loadShell } from '@/server/shell';
import { EmailFilters } from './email-filters';
import { DELIVERY_TONE, OUTCOME_TONE, OWN_KINDS } from './email-status';

export const generateMetadata = pageTitle('emails');

type Search = {
  outcome?: string;
  group?: string;
  from?: string;
  to?: string;
  q?: string;
  after?: string;
  before?: string;
  sort?: string;
  dir?: string;
};

// ADR-065: every email sent for the company, newest first, with how the provider answered.
export default async function EmailsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Search>;
}) {
  const [{ locale }, search] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const { actor } = await loadShell(locale);
  if (!actor.permissions.includes('emails.read')) return <NoAccess />;

  const { db } = await getRuntime();
  const ordering = listParams(search, EMAIL_LOG_SORTS);
  // A hand-edited URL with a bad filter shows everything rather than an error.
  const parsed = emailLogFilters.safeParse({
    outcome: search.outcome,
    group: search.group,
    from: search.from || undefined,
    to: search.to || undefined,
    query: search.q || undefined,
    after: search.after,
    before: search.before,
    sort: ordering.sort,
    direction: ordering.direction,
  });
  const filters: Filters = parsed.success ? parsed.data : {};
  const list = await listEmailLog(actor, db, filters);
  const t = await getTranslations('emailLog');
  const tTemplates = await getTranslations('adminEmails.templates');
  const tList = await getTranslations('listToolbar');
  const when = new Intl.DateTimeFormat(locale === 'en' ? 'en' : 'es-EC', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'America/Guayaquil',
  });
  const kindLabel = (kind: string) =>
    (OWN_KINDS as readonly string[]).includes(kind)
      ? t(`kinds.${kind as 'documentCopy'}`)
      : tTemplates(`${kind as 'invitation'}.name`);
  const { after: _after, before: _before, ...chosen } = filters;
  void [_after, _before];
  const searching = Object.values(chosen).some((value) => value !== undefined);
  const here = listAddress('/emails', search);
  const sortQuery = {
    outcome: search.outcome,
    group: search.group,
    from: search.from,
    to: search.to,
    q: search.q,
  };
  const pageHref = (cursor: { after?: string; before?: string }) => {
    const { after: _a, before: _b, ...rest } = search;
    void [_a, _b];
    return { pathname: '/emails' as const, query: { ...rest, ...cursor } };
  };

  return (
    <div className="max-w-6xl">
      <PageHeader
        title={t('title')}
        description={t('description', {
          bodyDays: RETENTION.emailBodyDays,
          years: RETENTION.emailLogYears,
        })}
      />
      <EmailFilters
        outcomes={EMAIL_OUTCOMES.map((value) => ({ value, label: t(`outcomes.${value}`) }))}
        groups={EMAIL_LOG_GROUPS.map((value) => ({ value, label: t(`groups.${value}`) }))}
        values={{
          outcome: search.outcome,
          group: search.group,
          from: search.from,
          to: search.to,
          q: search.q,
          sort: ordering.sort,
          dir: ordering.direction,
        }}
      />
      <TableCard>
        {list.rows.length === 0 ? (
          <EmptyState
            icon={Mail}
            title={searching ? t('noMatchesTitle') : t('emptyTitle')}
            description={searching ? t('noMatches') : t('empty')}
          />
        ) : (
          <StackTable aria-label={t('title')}>
            <StackHeader>
              <StackRow className="bg-muted/40">
                <StackHead className="pl-4">{t('table.subject')}</StackHead>
                <SortHead
                  path="/emails"
                  query={sortQuery}
                  column="recipient"
                  sort={ordering.sort}
                  direction={ordering.direction}
                  label={t('table.recipient')}
                  actionLabel={tList('sortBy', { column: t('table.recipient') })}
                />
                <StackHead>{t('table.status')}</StackHead>
                <SortHead
                  path="/emails"
                  query={sortQuery}
                  column="date"
                  sort={ordering.sort}
                  direction={ordering.direction}
                  label={t('table.date')}
                  actionLabel={tList('sortBy', { column: t('table.date') })}
                />
                <StackHead className="pr-4">
                  <span className="sr-only">{t('table.open', { subject: '' })}</span>
                </StackHead>
              </StackRow>
            </StackHeader>
            <StackBody>
              {list.rows.map((row) => (
                <StackRow key={row.id}>
                  <StackCell heading className="pl-4 whitespace-normal">
                    <Link
                      href={withBack(`/emails/${row.id}`, here)}
                      className="font-medium break-words hover:underline"
                    >
                      {row.subject}
                    </Link>
                    <p className="text-xs text-muted-foreground">{kindLabel(row.kind)}</p>
                  </StackCell>
                  <StackCell label={t('table.recipient')}>
                    <span className="break-all">{row.recipient}</span>
                  </StackCell>
                  <StackCell label={t('table.status')}>
                    <span className="flex flex-wrap gap-1">
                      <ToneBadge tone={OUTCOME_TONE[row.outcome]}>
                        {t(`outcomes.${row.outcome}`)}
                      </ToneBadge>
                      {row.deliveryStatus && (
                        <ToneBadge tone={DELIVERY_TONE[row.deliveryStatus]}>
                          {t(`deliveries.${row.deliveryStatus}`)}
                        </ToneBadge>
                      )}
                    </span>
                  </StackCell>
                  <StackCell
                    label={t('table.date')}
                    className="whitespace-nowrap text-muted-foreground tabular-nums"
                  >
                    <time dateTime={row.createdAt.toISOString()}>{when.format(row.createdAt)}</time>
                  </StackCell>
                  <StackCell className="pr-4 text-right">
                    <Link
                      href={withBack(`/emails/${row.id}`, here)}
                      aria-label={t('table.open', { subject: row.subject })}
                      className="inline-flex rounded-md p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <ChevronRight className="h-4 w-4" aria-hidden />
                    </Link>
                  </StackCell>
                </StackRow>
              ))}
            </StackBody>
          </StackTable>
        )}
      </TableCard>
      <ListPager
        label={t('pagination')}
        previous={list.previous ? pageHref({ before: list.previous }) : null}
        next={list.next ? pageHref({ after: list.next }) : null}
      />
    </div>
  );
}
