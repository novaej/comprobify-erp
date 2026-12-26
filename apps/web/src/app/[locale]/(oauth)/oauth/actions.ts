'use server';

import {
  answerAssistantConsent,
  chooseAssistantCompany,
  resolveActor,
  systemClock,
} from '@comprobify/core';
import { redirect } from 'next/navigation';
import { toActionState, type ActionState } from '@/server/actions';
import { currentHeaders } from '@/server/request';
import { getRuntime } from '@/server/runtime';
import { getSession } from '@/server/session';

const field = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
};

// Plain redirects: where the flow goes next is Better Auth's endpoint or the assistant's own
// redirect URI, neither under a locale (ADR-074).

export async function chooseCompanyAction(_: ActionState, form: FormData): Promise<ActionState> {
  const session = await getSession();
  if (session.status !== 'active') return { error: 'SESSION_EXPIRED' };
  const { db, auth } = await getRuntime();
  let next = '';
  const state = await toActionState(async () => {
    next = await chooseAssistantCompany(
      { db, auth },
      {
        sessionId: session.sessionId,
        userId: session.user.id,
        tenantId: field(form, 'tenantId'),
        oauthQuery: field(form, 'oauthQuery'),
        clock: systemClock,
      },
      await currentHeaders(),
    );
  });
  if (state.done && next) redirect(next);
  return state;
}

export async function answerConsentAction(_: ActionState, form: FormData): Promise<ActionState> {
  const session = await getSession();
  if (session.status !== 'active' || !session.oauthTenantId) return { error: 'SESSION_EXPIRED' };
  const { db, auth } = await getRuntime();
  let next = '';
  const state = await toActionState(async () => {
    const ctx = await resolveActor(db, {
      userId: session.user.id,
      tenantId: session.oauthTenantId!,
      clock: systemClock,
    });
    next = await answerAssistantConsent(
      { db, auth },
      ctx,
      {
        oauthQuery: field(form, 'oauthQuery'),
        accept: field(form, 'accept') === 'true',
        write: field(form, 'level') === 'write',
      },
      await currentHeaders(),
    );
  });
  if (state.done && next) redirect(next);
  return state;
}
