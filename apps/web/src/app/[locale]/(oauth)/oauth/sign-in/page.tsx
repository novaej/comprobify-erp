import { queryOf, sessionOrSignIn, type SearchParams } from '../query';
import { redirect } from '@/i18n/navigation';

// The plugin's loginPage (ADR-074): our own sign-in, two-step verification included, then on to
// the authorize endpoint with the assistant's request.
export default async function AssistantSignIn({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: SearchParams;
}) {
  const { locale } = await params;
  const here = `/oauth/continue?${await queryOf(searchParams)}`;
  await sessionOrSignIn(locale, here);
  return redirect({ href: here, locale });
}
