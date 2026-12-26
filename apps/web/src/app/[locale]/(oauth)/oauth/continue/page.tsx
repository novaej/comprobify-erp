import { authorizeAgainPath } from '@comprobify/core';
import { redirect } from 'next/navigation';
import { queryOf, sessionOrSignIn, type SearchParams } from '../query';

// After our sign-in: back to the authorize endpoint, now with a session (ADR-074). A plain
// redirect, since that path has no locale.
export default async function AssistantContinue({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: SearchParams;
}) {
  const { locale } = await params;
  const query = await queryOf(searchParams);
  await sessionOrSignIn(locale, `/oauth/continue?${query}`);
  redirect(authorizeAgainPath(query));
}
