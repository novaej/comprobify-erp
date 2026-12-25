'use server';

import {
  createApiKey,
  isDomainError,
  revokeApiKey,
  revokeCompanyAssistantGrant,
} from '@comprobify/core';
import { revalidatePath } from 'next/cache';
import { toActionState, type ActionState } from '@/server/actions';
import { getRuntime } from '@/server/runtime';
import { loadShell } from '@/server/shell';

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
};
const localeOf = (form: FormData) => (text(form, 'locale') === 'en' ? 'en' : 'es');
const listOf = (form: FormData, name: string) =>
  form.getAll(name).filter((value): value is string => typeof value === 'string');

// The new key comes back here once, for the dialog that shows it; it is never stored (ADR-068).
export type CreateKeyState = ActionState & { key?: string };

// Core checks every permission; these only adapt the form (FR-ROLE-3).
export async function createApiKeyAction(form: FormData): Promise<CreateKeyState> {
  const locale = localeOf(form);
  const { actor } = await loadShell(locale);
  const { db } = await getRuntime();
  try {
    const { key } = await createApiKey(actor, db, {
      name: text(form, 'name'),
      scopes: listOf(form, 'scopes') as never,
      issuePoints: listOf(form, 'points'),
      expiresOn: text(form, 'expiresOn') || null,
    });
    revalidatePath(`/${locale}/integrations`);
    return { done: true, key };
  } catch (error) {
    if (isDomainError(error)) return { error: error.code };
    if (error instanceof Error && error.name === 'ZodError') return { error: 'INVALID_INPUT' };
    throw error;
  }
}

export async function revokeApiKeyAction(_: ActionState, form: FormData): Promise<ActionState> {
  const locale = localeOf(form);
  const { actor } = await loadShell(locale);
  const { db } = await getRuntime();
  const state = await toActionState(() => revokeApiKey(actor, db, { id: text(form, 'id') }));
  if (state.done) revalidatePath(`/${locale}/integrations`);
  return state;
}

// Any member's assistant on the company, for its owners and admins (ADR-074).
export async function revokeCompanyAssistantAction(
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  const locale = localeOf(form);
  const { actor } = await loadShell(locale);
  const { db } = await getRuntime();
  const state = await toActionState(() =>
    revokeCompanyAssistantGrant(actor, db, { id: text(form, 'id') }),
  );
  if (state.done) revalidatePath(`/${locale}/integrations`);
  return state;
}
