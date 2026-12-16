import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AuthCard, AuthShell } from '@/components/auth-shell';
import { BackLink, FooterLink } from '../back-link';
import { SignUpForm } from '../forms';
import { pageTitle } from '@/server/page-title';
import { getRuntime } from '@/server/runtime';

export const generateMetadata = pageTitle('register');

export default async function RegisterPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('auth');
  // ADR-059: closed, the page says so; core refuses a sign-up sent anyway.
  if (!(await getRuntime()).signUpOpen)
    return (
      <AuthShell
        title={t('register.closedTitle')}
        topLeft={<BackLink href="/">{t('backToHome')}</BackLink>}
      >
        <AuthCard>
          <p className="text-sm text-muted-foreground">{t('register.closed')}</p>
        </AuthCard>
        <p className="mt-5 text-center text-sm text-muted-foreground">
          {t('register.hasAccount')} <FooterLink href="/login">{t('register.login')}</FooterLink>
        </p>
      </AuthShell>
    );

  return (
    <AuthShell
      title={t('register.subtitle')}
      topLeft={<BackLink href="/">{t('backToHome')}</BackLink>}
    >
      <AuthCard>
        <SignUpForm />
      </AuthCard>
      <p className="mt-5 text-center text-sm text-muted-foreground">
        {t('register.hasAccount')} <FooterLink href="/login">{t('register.login')}</FooterLink>
      </p>
    </AuthShell>
  );
}
