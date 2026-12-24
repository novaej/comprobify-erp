import { useTranslations } from 'next-intl';

// What is deployed, for support: "which version are you on?"
export function VersionLabel({ version }: { version: string }) {
  const t = useTranslations('nav');
  return <p className="px-1 text-2xs text-sidebar-muted">{t('version', { version })}</p>;
}
