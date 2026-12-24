'use server';

import {
  createWebhookEndpoint,
  isDomainError,
  removeWebhookEndpoint,
  resendWebhookDelivery,
  rotateWebhookSecret,
  sendTestWebhook,
  setWebhookEndpointActive,
  updateWebhookEndpoint,
} from '@comprobify/core';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/server/actions';
import { getRuntime } from '@/server/runtime';
import { loadShell } from '@/server/shell';

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
};
const localeOf = (form: FormData) => (text(form, 'locale') === 'en' ? 'en' : 'es');
const endpointOf = (form: FormData) => ({
  url: text(form, 'url'),
  description: text(form, 'description') || null,
  events: form.getAll('events').filter((value): value is string => typeof value === 'string'),
});

// The secret comes back here once, for the dialog that shows it (ADR-069).
export type SecretState = ActionState & { id?: string; secret?: string };

// Core checks every permission; these only adapt the form (FR-ROLE-3). A refused URL says why.
async function run<T extends object>(
  form: FormData,
  fn: (locale: 'es' | 'en') => Promise<T>,
): Promise<ActionState & Partial<T>> {
  const locale = localeOf(form);
  try {
    const result = await fn(locale);
    revalidatePath(`/${locale}/integrations`, 'layout');
    return { done: true, ...result };
  } catch (error) {
    if (isDomainError(error)) {
      const reason = error.details?.['reason'];
      return {
        error:
          error.code === 'WEBHOOK_URL_INVALID' && typeof reason === 'string'
            ? `WEBHOOK_URL_${reason}`
            : error.code,
      } as ActionState & Partial<T>;
    }
    if (error instanceof Error && error.name === 'ZodError')
      return { error: 'INVALID_INPUT' } as ActionState & Partial<T>;
    throw error;
  }
}

export async function createWebhookAction(form: FormData): Promise<SecretState> {
  return run(form, async (locale) => {
    const { actor } = await loadShell(locale);
    const { db, keyCipher } = await getRuntime();
    return createWebhookEndpoint(actor, db, endpointOf(form) as never, { keyCipher });
  });
}

export async function updateWebhookAction(_: ActionState, form: FormData): Promise<ActionState> {
  return run(form, async (locale) => {
    const { actor } = await loadShell(locale);
    const { db } = await getRuntime();
    await updateWebhookEndpoint(actor, db, { id: text(form, 'id'), ...endpointOf(form) } as never);
    return {};
  });
}

export async function rotateWebhookSecretAction(form: FormData): Promise<SecretState> {
  return run(form, async (locale) => {
    const { actor } = await loadShell(locale);
    const { db, keyCipher } = await getRuntime();
    const { secret } = await rotateWebhookSecret(
      actor,
      db,
      { id: text(form, 'id') },
      { keyCipher },
    );
    return { secret };
  });
}

export async function setWebhookActiveAction(_: ActionState, form: FormData): Promise<ActionState> {
  return run(form, async (locale) => {
    const { actor } = await loadShell(locale);
    const { db } = await getRuntime();
    await setWebhookEndpointActive(actor, db, {
      id: text(form, 'id'),
      active: text(form, 'active') === 'true',
    });
    return {};
  });
}

export async function removeWebhookAction(_: ActionState, form: FormData): Promise<ActionState> {
  return run(form, async (locale) => {
    const { actor } = await loadShell(locale);
    const { db } = await getRuntime();
    await removeWebhookEndpoint(actor, db, { id: text(form, 'id') });
    return {};
  });
}

export async function sendTestWebhookAction(_: ActionState, form: FormData): Promise<ActionState> {
  return run(form, async (locale) => {
    const { actor } = await loadShell(locale);
    const { db, jobs } = await getRuntime();
    await sendTestWebhook(actor, db, jobs, { id: text(form, 'id') });
    return {};
  });
}

export async function resendWebhookDeliveryAction(
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  return run(form, async (locale) => {
    const { actor } = await loadShell(locale);
    const { db, jobs } = await getRuntime();
    await resendWebhookDelivery(actor, db, jobs, { id: text(form, 'id') });
    return {};
  });
}
