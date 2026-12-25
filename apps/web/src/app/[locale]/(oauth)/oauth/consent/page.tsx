import {
  assistantClient,
  assistantCompanies,
  hasFeature,
  resolveActor,
  systemClock,
  verifySignedOAuthQuery,
} from '@comprobify/core';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AuthCard, AuthShell, Notice } from '@/components/auth-shell';
import { pageTitle } from '@/server/page-title';
import { getRuntime } from '@/server/runtime';
import { ConsentForm } from '../forms';
import { queryOf, sessionOrSignIn, type SearchParams } from '../query';

export const generateMetadata = pageTitle('assistantConsent');

// The assistant's site as it registered it; nothing when it isn't a URL.
const hostOf = (uri: string | null) => {
  try {
    return uri ? new URL(uri).host : null;
  } catch {
    return null;
  }
};

// ADR-070, ADR-074: what the assistant may do on the company chosen at the previous step.
export default async function AssistantConsent({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: SearchParams;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const query = await queryOf(searchParams);
  const session = await sessionOrSignIn(locale, `/oauth/consent?${query}`);
  const t = await getTranslations('assistantAuth');
  const { db, auth } = await getRuntime();
  const clientId = new URLSearchParams(query).get('client_id') ?? '';
  const tenantId = session.oauthTenantId;
  if (!clientId || !tenantId || !(await verifySignedOAuthQuery(auth, query)))
    return (
      <AuthShell title={t('expired.title')}>
        <Notice tone="error">{t('expired.body')}</Notice>
      </AuthShell>
    );
  const [client, companies, ctx] = await Promise.all([
    assistantClient(db.identity, clientId),
    assistantCompanies(db, session.user.id, systemClock),
    resolveActor(db, { userId: session.user.id, tenantId, clock: systemClock }),
  ]);
  const assistant = client.name ?? clientId;
  const company = companies.find((item) => item.tenantId === tenantId);
  const site = hostOf(client.uri);
  return (
    <AuthShell title={t('consent.title', { assistant })}>
      {company?.test && <Notice>{t('consent.test')}</Notice>}
      <AuthCard>
        <div className="mb-4 space-y-2 text-sm">
          <p>{t('consent.body', { assistant, company: company?.name ?? '' })}</p>
          {site && <p className="text-muted-foreground">{t('consent.site', { site })}</p>}
          <p className="text-muted-foreground">{t('consent.revoke')}</p>
        </div>
        <ConsentForm oauthQuery={query} canWrite={hasFeature(ctx, 'MCP_WRITE')} />
      </AuthCard>
    </AuthShell>
  );
}
