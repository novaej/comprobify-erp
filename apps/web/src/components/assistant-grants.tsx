'use client';

import { cn } from '@comprobify/ui/lib/utils';
import { Bot, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ActionState } from '@/server/actions';
import { ConfirmDialog } from './confirm-dialog';
import { EmptyState } from './empty-state';
import {
  StackBody,
  StackCell,
  StackHead,
  StackHeader,
  StackRow,
  StackTable,
  TableCard,
} from './stack-table';
import { ToneBadge } from './tone-badge';
import { useServerAction } from './use-server-action';

// One grant as a row: on the user's own list `who` is the company, on the company's list the
// member who connected it (ADR-074).
export type GrantRow = {
  id: string;
  assistant: string;
  who: string;
  whoDetail: string | null;
  test: boolean;
  write: boolean;
  grantedAt: string;
};

const iconButton =
  'rounded-md p-2 text-destructive transition-colors hover:bg-destructive/10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

export function AssistantGrants({
  grants,
  whoLabel,
  labelledBy,
  revokeAction,
}: {
  grants: GrantRow[];
  whoLabel: string;
  labelledBy: string;
  revokeAction: (state: ActionState, form: FormData) => Promise<ActionState>;
}) {
  const t = useTranslations('assistants');
  const [revoking, setRevoking] = useState<GrantRow | null>(null);
  const revoke = useServerAction(revokeAction, {
    errors: 'assistantsError',
    success: t('revoked'),
    onDone: () => setRevoking(null),
  });

  if (grants.length === 0)
    return (
      <TableCard>
        <EmptyState icon={Bot} title={t('empty')} description={t('emptyHint')} />
      </TableCard>
    );

  return (
    <>
      <TableCard>
        <StackTable aria-labelledby={labelledBy}>
          <StackHeader>
            <StackRow className="bg-muted/40">
              <StackHead className="pl-4">{t('table.assistant')}</StackHead>
              <StackHead>{whoLabel}</StackHead>
              <StackHead>{t('table.access')}</StackHead>
              <StackHead>{t('table.granted')}</StackHead>
              <StackHead className="pr-4 text-right">{t('table.actions')}</StackHead>
            </StackRow>
          </StackHeader>
          <StackBody>
            {grants.map((grant) => (
              <StackRow key={grant.id}>
                <StackCell heading className="pl-4 font-medium">
                  {grant.assistant}
                </StackCell>
                <StackCell label={whoLabel}>
                  <p>{grant.who}</p>
                  {grant.whoDetail && (
                    <p className="text-xs text-muted-foreground">{grant.whoDetail}</p>
                  )}
                  {grant.test && (
                    <ToneBadge tone="warning" className="mt-1">
                      {t('test')}
                    </ToneBadge>
                  )}
                </StackCell>
                <StackCell label={t('table.access')}>
                  <ToneBadge tone={grant.write ? 'primary' : 'info'}>
                    {grant.write ? t('levels.write') : t('levels.read')}
                  </ToneBadge>
                </StackCell>
                <StackCell label={t('table.granted')} className="whitespace-nowrap text-sm">
                  {grant.grantedAt}
                </StackCell>
                <StackCell className="pr-4">
                  <div className="flex items-center justify-end">
                    <button
                      type="button"
                      onClick={() => setRevoking(grant)}
                      title={t('revoke')}
                      aria-label={t('revokeName', { name: grant.assistant })}
                      className={cn(iconButton)}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </button>
                  </div>
                </StackCell>
              </StackRow>
            ))}
          </StackBody>
        </StackTable>
      </TableCard>
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => {
          if (!open) {
            setRevoking(null);
            revoke.clearError();
          }
        }}
        title={t('revokeDialog.title', { name: revoking?.assistant ?? '' })}
        description={t('revokeDialog.description')}
        confirmLabel={t('revoke')}
        destructive
        pending={revoke.pending}
        error={revoke.error}
        onConfirm={() => revoking && revoke.run({ id: revoking.id })}
      />
    </>
  );
}
