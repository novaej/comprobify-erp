import { emailLogDetail, isDomainError, RETENTION, type EmailLogDetail } from '@comprobify/core';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { DetailTile } from '@/components/detail-tile';
import { NoAccess } from '@/components/no-access';
import { PageHeader } from '@/components/page-header';
import { SectionCard } from '@/components/section-card';
import { ToneBadge } from '@/components/tone-badge';
import { Link } from '@/i18n/navigation';
import { safeBack } from '@/lib/back';
import { pageTitle } from '@/server/page-title';
import { getRuntime } from '@/server/runtime';
import { loadShell } from '@/server/shell';
import { DELIVERY_TONE, OUTCOME_TONE, OWN_KINDS } from '../email-status';

export const generateMetadata = pageTitle('email');

// ADR-065: one email as it was sent, its single-use links masked, until its body is cleared.
export default async function EmailPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ back?: string }>;
}) {
  const [{ locale, id }, search] = await Promise.all([params, searchParams]);
  const back = safeBack(search.back);
  setRequestLocale(locale);
  const { actor } = await loadShell(locale);
  if (!actor.permissions.includes('emails.read')) return <NoAccess />;

  const { db } = await getRuntime();
  let email: EmailLogDetail;
  try {
    email = await emailLogDetail(actor, db, id);
  } catch (error) {
    if (isDomainError(error, 'NOT_FOUND')) notFound();
    throw error;
  }
  const t = await getTranslations('emailLog');
  const tTemplates = await getTranslations('adminEmails.templates');
  const tBack = await getTranslations('back');
  const when = new Intl.DateTimeFormat(locale === 'en' ? 'en' : 'es-EC', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'America/Guayaquil',
  });
  const kind = (OWN_KINDS as readonly string[]).includes(email.kind)
    ? t(`kinds.${email.kind as 'documentCopy'}`)
    : tTemplates(`${email.kind as 'invitation'}.name`);
  const related =
    email.documentId && actor.permissions.includes('documents.read')
      ? { href: `/documents/${email.documentId}`, label: t('detail.openDocument') }
      : email.purchaseOrderId && actor.permissions.includes('purchasing.read')
        ? { href: `/purchase-orders/${email.purchaseOrderId}`, label: t('detail.openOrder') }
        : null;

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        title={email.subject}
        description={kind}
        backHref={back?.href ?? '/emails'}
        backLabel={back ? tBack(back.key) : t('detail.back')}
        className="mb-0"
      />

      <SectionCard
        title={t('detail.summary')}
        action={
          related && (
            <Link href={related.href} className="text-sm font-medium hover:underline">
              {related.label}
            </Link>
          )
        }
      >
        <dl className="grid gap-2 sm:grid-cols-2">
          <DetailTile
            label={t('table.recipient')}
            value={<span className="break-all">{email.recipient}</span>}
          />
          <DetailTile
            label={t('table.date')}
            value={
              <time dateTime={email.createdAt.toISOString()}>{when.format(email.createdAt)}</time>
            }
          />
          <DetailTile
            label={t('detail.outcome')}
            value={
              <ToneBadge tone={OUTCOME_TONE[email.outcome]}>
                {t(`outcomes.${email.outcome}`)}
              </ToneBadge>
            }
            detail={email.error}
          />
          <DetailTile
            label={t('detail.delivery')}
            value={
              email.deliveryStatus ? (
                <ToneBadge tone={DELIVERY_TONE[email.deliveryStatus]}>
                  {t(`deliveries.${email.deliveryStatus}`)}
                </ToneBadge>
              ) : (
                t('detail.noDelivery')
              )
            }
            detail={email.deliveryAt ? when.format(email.deliveryAt) : null}
          />
          {email.attachments.length > 0 && (
            <DetailTile
              label={t('detail.attachments')}
              value={<span className="break-all">{email.attachments.join(', ')}</span>}
            />
          )}
        </dl>
      </SectionCard>

      <SectionCard title={t('detail.body')} description={t('detail.bodyHint')}>
        {email.html ? (
          // The email as sent, in a sandbox with no scripts, so nothing in it can run.
          <iframe
            title={t('detail.frame')}
            sandbox=""
            srcDoc={email.html}
            className="h-[32rem] w-full rounded-md border border-border bg-white"
          />
        ) : email.bodyText ? (
          <pre className="text-sm whitespace-pre-wrap break-words">{email.bodyText}</pre>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t('detail.cleared', { days: RETENTION.emailBodyDays })}
          </p>
        )}
      </SectionCard>
    </div>
  );
}
