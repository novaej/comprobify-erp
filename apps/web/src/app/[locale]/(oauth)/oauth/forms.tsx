'use client';

import { Button } from '@comprobify/ui/components/button';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ChoiceSelect, type Choice } from '@/components/choice-select';
import { FormField } from '@/components/form-field';
import { useFormAction } from '@/components/use-form-action';
import type { ActionState } from '@/server/actions';
import { answerConsentAction, chooseCompanyAction } from './actions';

function ErrorLine({ state }: { state: ActionState }) {
  const t = useTranslations('assistantAuth.errors');
  if (!state.error) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {t.has(state.error) ? t(state.error) : t('UNKNOWN')}
    </p>
  );
}

export function CompanyForm({
  oauthQuery,
  companies,
}: {
  oauthQuery: string;
  companies: Choice[];
}) {
  const t = useTranslations('assistantAuth.company');
  const [tenantId, setTenantId] = useState(companies[0]?.value ?? '');
  const { state, onSubmit, pending } = useFormAction(chooseCompanyAction);
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <input type="hidden" name="oauthQuery" value={oauthQuery} />
      <input type="hidden" name="tenantId" value={tenantId} />
      <FormField label={t('company')}>
        {(props) => (
          <ChoiceSelect value={tenantId} onChange={setTenantId} options={companies} a11y={props} />
        )}
      </FormField>
      <ErrorLine state={state} />
      <Button type="submit" className="h-11 w-full text-base" disabled={pending || !tenantId}>
        {pending ? t('continuing') : t('continue')}
      </Button>
    </form>
  );
}

export function ConsentForm({ oauthQuery, canWrite }: { oauthQuery: string; canWrite: boolean }) {
  const t = useTranslations('assistantAuth.consent');
  const [level, setLevel] = useState('read');
  const allow = useFormAction(answerConsentAction);
  const deny = useFormAction(answerConsentAction);
  const pending = allow.pending || deny.pending;
  const levels: Choice[] = [
    { value: 'read', label: t('levels.read') },
    ...(canWrite ? [{ value: 'write', label: t('levels.write') }] : []),
  ];
  return (
    <div className="space-y-4">
      <form onSubmit={allow.onSubmit} className="space-y-4">
        <input type="hidden" name="oauthQuery" value={oauthQuery} />
        <input type="hidden" name="accept" value="true" />
        <input type="hidden" name="level" value={level} />
        <FormField
          label={t('level')}
          hint={canWrite ? t(`levelHints.${level as 'read' | 'write'}`) : t('writeUnavailable')}
        >
          {(props) => (
            <ChoiceSelect value={level} onChange={setLevel} options={levels} a11y={props} />
          )}
        </FormField>
        <ErrorLine state={allow.state} />
        <Button type="submit" className="h-11 w-full text-base" disabled={pending}>
          {allow.pending ? t('authorizing') : t('authorize')}
        </Button>
      </form>
      <form onSubmit={deny.onSubmit}>
        <input type="hidden" name="oauthQuery" value={oauthQuery} />
        <input type="hidden" name="accept" value="false" />
        <ErrorLine state={deny.state} />
        <Button
          type="submit"
          variant="outline"
          className="h-11 w-full text-base"
          disabled={pending}
        >
          {t('cancel')}
        </Button>
      </form>
    </div>
  );
}
