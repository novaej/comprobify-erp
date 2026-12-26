import 'server-only';
import { redirect } from '@/i18n/navigation';
import { getSession } from '@/server/session';

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

// The query a page of the flow was sent, as a string again. The plugin canonicalizes it before
// checking its signature, so the order and encoding don't matter (ADR-074).
export async function queryOf(searchParams: SearchParams): Promise<string> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams))
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value])
      query.append(key, item);
  return query.toString();
}

// A step of the flow needs an active session; without one (signed out, or idle), our sign-in,
// then back to this same step.
export async function sessionOrSignIn(locale: string, here: string) {
  const session = await getSession();
  if (session.status === 'active') return session;
  const reason = session.status === 'idle' ? 'reason=idle&' : '';
  return redirect({ href: `/login?${reason}next=${encodeURIComponent(here)}`, locale });
}
