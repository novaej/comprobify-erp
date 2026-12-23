'use client';

import { Input } from '@comprobify/ui/components/input';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ChoiceSelect, type Choice } from '@/components/choice-select';
import { FormField } from '@/components/form-field';
import { useLiveFilters } from '@/components/use-live-filters';
import { Link } from '@/i18n/navigation';

const ALL = 'all';

// A GET form, as the document list's: the filters live in the URL.
export function EmailFilters({
  outcomes,
  groups,
  values,
}: {
  outcomes: Choice[];
  groups: Choice[];
  values: {
    outcome?: string;
    group?: string;
    from?: string;
    to?: string;
    q?: string;
    sort?: string;
    dir?: string;
  };
}) {
  const t = useTranslations('emailLog');
  const [outcome, setOutcome] = useState(values.outcome ?? ALL);
  const [group, setGroup] = useState(values.group ?? ALL);
  const filtered = [values.outcome, values.group, values.from, values.to, values.q].some(Boolean);
  const live = useLiveFilters('/emails', [outcome, group]);

  return (
    <form
      {...live.formProps}
      role="search"
      className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-[minmax(0,1fr)_11rem_12rem_10rem_10rem_auto]"
    >
      <FormField
        label={t('filters.search')}
        labelClassName="sr-only"
        className="sm:col-span-2 2xl:col-span-1"
      >
        {(a11y) => (
          <Input
            {...a11y}
            name="q"
            type="search"
            defaultValue={values.q ?? ''}
            placeholder={t('filters.search')}
            onChange={live.onTyping}
          />
        )}
      </FormField>
      <FormField label={t('filters.outcome')} labelClassName="sr-only">
        {(a11y) => (
          <ChoiceSelect
            a11y={a11y}
            value={outcome}
            onChange={setOutcome}
            options={[{ value: ALL, label: t('filters.allOutcomes') }, ...outcomes]}
          />
        )}
      </FormField>
      {values.sort && <input type="hidden" name="sort" value={values.sort} />}
      {values.dir && <input type="hidden" name="dir" value={values.dir} />}
      {outcome !== ALL && <input type="hidden" name="outcome" value={outcome} />}
      <FormField label={t('filters.group')} labelClassName="sr-only">
        {(a11y) => (
          <ChoiceSelect
            a11y={a11y}
            value={group}
            onChange={setGroup}
            options={[{ value: ALL, label: t('filters.allGroups') }, ...groups]}
          />
        )}
      </FormField>
      {group !== ALL && <input type="hidden" name="group" value={group} />}
      {(['from', 'to'] as const).map((name) => (
        <FormField key={name} label={t(`filters.${name}`)} labelClassName="sr-only">
          {(a11y) => (
            <Input
              {...a11y}
              type="date"
              name={name}
              defaultValue={values[name] ?? ''}
              title={t(`filters.${name}`)}
              onChange={live.apply}
            />
          )}
        </FormField>
      ))}
      <div className="flex gap-2">
        {filtered && (
          <Link
            href="/emails"
            className="self-center text-sm text-muted-foreground underline-offset-4 hover:underline"
          >
            {t('filters.clear')}
          </Link>
        )}
      </div>
    </form>
  );
}
