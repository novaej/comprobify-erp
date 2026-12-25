import {
  assistantClient,
  assistantCompanies,
  systemClock,
  verifySignedOAuthQuery,
} from '@comprobify/core';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AuthCard, AuthShell, Notice } from '@/components/auth-shell';
import { pageTitle } from '@/server/page-title';
import { getRuntime } from '@/server/runtime';
import { CompanyForm } from '../forms';
import { queryOf, sessionOrSignIn, type SearchParams } from '../query';

export const generateMetadata = pageTitle('assistantCompany');

// ADR-074: after sign-in, the company the assistant will work with. A grant is for one.
export default async function AssistantCompany({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: SearchParams;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const query = await queryOf(searchParams);
  const session = await sessionOrSignIn(locale, `/oauth/company?${query}`);
  const t = await getTranslations('assistantAuth');
  const { db, auth } = await getRuntime();
  const clientId = new URLSearchParams(query).get('client_id') ?? '';
  if (!clientId || !(await verifySignedOAuthQuery(auth, query)))
    return (
      <AuthShell title={t('expired.title')}>
        <Notice tone="error">{t('expired.body')}</Notice>
      </AuthShell>
    );
  const [client, companies] = await Promise.all([
    assistantClient(db.identity, clientId),
    assistantCompanies(db, session.user.id, systemClock),
  ]);
  const assistant = client.name ?? clientId;
  const available = companies.filter((company) => company.available);
  return (
    <AuthShell title={t('company.title', { assistant })}>
      <AuthCard>
        <p className="mb-4 text-sm text-muted-foreground">{t('company.body', { assistant })}</p>
        {available.length === 0 ? (
          <Notice>{t('company.none')}</Notice>
        ) : (
          <CompanyForm
            oauthQuery={query}
            companies={available.map((company) => ({
              value: company.tenantId,
              label: company.test ? t('company.test', { name: company.name }) : company.name,
            }))}
          />
        )}
      </AuthCard>
    </AuthShell>
  );
}
