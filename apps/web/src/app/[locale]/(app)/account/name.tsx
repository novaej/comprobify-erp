'use client';

import { Button } from '@comprobify/ui/components/button';
import { Input } from '@comprobify/ui/components/input';
import { useTranslations } from 'next-intl';
import { ActionForm } from '@/components/action-form';
import { FormField } from '@/components/form-field';
import { changeNameAction } from './actions';

// FR-USR-1: the name the person goes by. Their email can't change here: it is how they sign in.
export function NameSettings({ name }: { name: string }) {
  const t = useTranslations('account');
  return (
    <ActionForm
      action={changeNameAction}
      errors="authError"
      success={t('nameSaved')}
      className="flex flex-col gap-2 sm:flex-row sm:items-end"
    >
      {(pending) => (
        <>
          <FormField label={t('nameLabel')} className="flex-1">
            {(props) => (
              <Input
                {...props}
                name="name"
                defaultValue={name}
                autoComplete="name"
                required
                maxLength={120}
              />
            )}
          </FormField>
          <Button type="submit" variant="outline" disabled={pending}>
            {t('saveName')}
          </Button>
        </>
      )}
    </ActionForm>
  );
}
