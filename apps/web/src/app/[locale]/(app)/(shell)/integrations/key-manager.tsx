'use client';

import { Button } from '@comprobify/ui/components/button';
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@comprobify/ui/components/dialog';
import { Input } from '@comprobify/ui/components/input';
import { toast } from '@comprobify/ui/components/sonner';
import { cn } from '@comprobify/ui/lib/utils';
import { Copy, FlaskConical, KeyRound, Plus, Trash2, TriangleAlert } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState, useTransition } from 'react';
import { Banner } from '@/components/banner';
import { ChoiceSelect } from '@/components/choice-select';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { EmptyState } from '@/components/empty-state';
import { FormField } from '@/components/form-field';
import { ScrollDialogContent } from '@/components/scroll-dialog-content';
import {
  StackBody,
  StackCell,
  StackHead,
  StackHeader,
  StackRow,
  StackTable,
  TableCard,
} from '@/components/stack-table';
import { ToneBadge, type Tone } from '@/components/tone-badge';
import { useServerAction } from '@/components/use-server-action';
import { createApiKeyAction, revokeApiKeyAction } from './actions';

export type KeyView = {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  issuePoints: string[];
  createdBy: string | null;
  createdAt: string;
  lastUsed: string | null;
  // Formatted already: requests over the last 30 days.
  requests: string;
  expires: string | null;
  revoked: string | null;
  revokedBy: string | null;
  status: 'ACTIVE' | 'EXPIRED' | 'REVOKED';
};

type Presets = { READ: readonly string[]; ISSUE: readonly string[] };
type Preset = keyof Presets | 'ALL' | 'CUSTOM';

const STATUS_TONE: Record<KeyView['status'], Tone> = {
  ACTIVE: 'success',
  EXPIRED: 'neutral',
  REVOKED: 'danger',
};
// Message keys can't hold dots: documents.read is documents_read there.
const scopeKey = (scope: string) => scope.replace('.', '_');

const iconButton =
  'rounded-md p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

export function KeyManager({
  keys,
  points,
  allowed,
  presets,
  mode,
  limit,
  today,
}: {
  keys: KeyView[];
  // Core's starting points for the dialog (API_KEY_PRESETS).
  presets: Presets;
  points: { code: string; label: string }[];
  // The scopes this person may give: never more than they have (ADR-068).
  allowed: string[];
  mode: 'TEST' | 'PRODUCTION';
  limit: number | null;
  today: string;
}) {
  const t = useTranslations('integrations');
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<{ name: string; key: string } | null>(null);
  const [revoking, setRevoking] = useState<KeyView | null>(null);
  const active = keys.filter((key) => key.status === 'ACTIVE').length;
  const atLimit = limit !== null && active >= limit;
  const headingId = useId();

  const revoke = useServerAction(revokeApiKeyAction, {
    errors: 'integrationsError',
    success: t('revoked'),
    onDone: () => setRevoking(null),
  });

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <div>
        <h2 id={headingId} className="text-base font-semibold">
          {t('keysTitle')}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('keysDescription')}</p>
      </div>
      <Banner
        tone={mode === 'TEST' ? 'warning' : 'info'}
        icon={mode === 'TEST' ? FlaskConical : KeyRound}
        role="note"
        className="mb-0"
      >
        {mode === 'TEST' ? t('modeTest') : t('modeLive')}
      </Banner>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <p className="text-sm text-muted-foreground">
          {limit === null
            ? t('usageUnlimited', { used: active })
            : t('usage', { used: active, limit })}
        </p>
        <Button size="sm" onClick={() => setCreating(true)} disabled={atLimit}>
          <Plus className="mr-1.5 h-4 w-4" aria-hidden />
          {t('create')}
        </Button>
      </div>

      {keys.length === 0 ? (
        <TableCard>
          <EmptyState icon={KeyRound} title={t('empty')} description={t('emptyHint')} />
        </TableCard>
      ) : (
        <TableCard>
          <StackTable aria-labelledby={headingId}>
            <StackHeader>
              <StackRow className="bg-muted/40">
                <StackHead className="pl-4">{t('table.name')}</StackHead>
                <StackHead>{t('table.scopes')}</StackHead>
                <StackHead>{t('table.issuePoints')}</StackHead>
                <StackHead>{t('table.lastUsed')}</StackHead>
                <StackHead>{t('table.status')}</StackHead>
                <StackHead className="pr-4 text-right">{t('table.actions')}</StackHead>
              </StackRow>
            </StackHeader>
            <StackBody>
              {keys.map((key) => (
                <StackRow key={key.id}>
                  <StackCell heading className="pl-4">
                    <p className="font-medium">{key.name}</p>
                    <p className="font-mono text-xs text-muted-foreground">{key.prefix}…</p>
                    <p className="text-xs text-muted-foreground">
                      {t('createdBy', { name: key.createdBy ?? '—', date: key.createdAt })}
                    </p>
                  </StackCell>
                  <StackCell label={t('table.scopes')}>
                    <p className="text-xs">
                      {key.scopes
                        .map((scope) => t(`scopes.${scopeKey(scope)}` as 'scopes.documents_read'))
                        .join(', ')}
                    </p>
                  </StackCell>
                  <StackCell label={t('table.issuePoints')}>
                    {key.issuePoints.length === 0 ? (
                      <ToneBadge tone="info">{t('allPoints')}</ToneBadge>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {key.issuePoints.map((code) => (
                          <ToneBadge key={code} tone="neutral" className="font-mono">
                            {code}
                          </ToneBadge>
                        ))}
                      </div>
                    )}
                  </StackCell>
                  <StackCell label={t('table.lastUsed')} className="whitespace-nowrap text-sm">
                    {key.lastUsed ?? t('never')}
                    <p className="text-xs text-muted-foreground">
                      {t('requests', { count: key.requests })}
                    </p>
                  </StackCell>
                  <StackCell label={t('table.status')}>
                    <ToneBadge tone={STATUS_TONE[key.status]}>
                      {t(`status.${key.status}`)}
                    </ToneBadge>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {key.status === 'REVOKED'
                        ? t('revokedBy', { name: key.revokedBy ?? '—', date: key.revoked ?? '' })
                        : key.expires
                          ? t('expires', { date: key.expires })
                          : null}
                    </p>
                  </StackCell>
                  <StackCell className="pr-4">
                    {key.status === 'ACTIVE' && (
                      <div className="flex items-center justify-end">
                        <button
                          type="button"
                          onClick={() => setRevoking(key)}
                          title={t('revoke')}
                          aria-label={t('revokeName', { name: key.name })}
                          className={cn(
                            iconButton,
                            'text-destructive hover:bg-destructive/10 hover:text-destructive',
                          )}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden />
                        </button>
                      </div>
                    )}
                  </StackCell>
                </StackRow>
              ))}
            </StackBody>
          </StackTable>
        </TableCard>
      )}

      {creating && (
        <CreateDialog
          points={points}
          allowed={allowed}
          presets={presets}
          today={today}
          onClose={() => setCreating(false)}
          onCreated={(result) => {
            setCreating(false);
            setCreated(result);
          }}
        />
      )}
      {created && <NewKeyDialog created={created} onClose={() => setCreated(null)} />}
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => {
          if (!open) {
            setRevoking(null);
            revoke.clearError();
          }
        }}
        title={t('revokeDialog.title')}
        description={t('revokeDialog.description')}
        detail={revoking ? `${revoking.name} · ${revoking.prefix}…` : undefined}
        confirmLabel={t('revoke')}
        destructive
        pending={revoke.pending}
        error={revoke.error}
        onConfirm={() => revoking && revoke.run({ id: revoking.id })}
      />
    </section>
  );
}

function CreateDialog({
  points,
  allowed,
  presets: starting,
  today,
  onClose,
  onCreated,
}: {
  points: { code: string; label: string }[];
  allowed: string[];
  presets: Presets;
  today: string;
  onClose: () => void;
  onCreated: (created: { name: string; key: string }) => void;
}) {
  const t = useTranslations('integrations');
  const tError = useTranslations('integrationsError');
  const locale = useLocale();
  const uid = useId();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();
  const presets = (['READ', 'ISSUE'] as const).filter((preset) =>
    starting[preset].every((scope) => allowed.includes(scope)),
  );
  const [preset, setPreset] = useState<Preset>(presets[0] ?? 'CUSTOM');
  const scopesOf = (choice: Preset) =>
    choice === 'ALL' ? allowed : choice === 'CUSTOM' ? [] : [...starting[choice]];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <ScrollDialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('create')}</DialogTitle>
          <DialogDescription>{t('createDescription')}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            form.set('locale', locale);
            if (preset !== 'CUSTOM')
              for (const scope of scopesOf(preset)) form.append('scopes', scope);
            const field = form.get('name');
            const name = typeof field === 'string' ? field : '';
            startTransition(async () => {
              const state = await createApiKeyAction(form);
              if (state.error || !state.key) {
                setError(
                  tError.has(state.error ?? '')
                    ? tError(state.error as 'UNKNOWN')
                    : tError('UNKNOWN'),
                );
                return;
              }
              onCreated({ name, key: state.key });
            });
          }}
        >
          <FormField label={t('name')} hint={t('nameHint')} required>
            {(props) => (
              <Input {...props} name="name" maxLength={80} required autoFocus autoComplete="off" />
            )}
          </FormField>
          <FormField label={t('scopesLabel')} required>
            {(props) => (
              <ChoiceSelect
                value={preset}
                onChange={(value) => setPreset(value as Preset)}
                options={[
                  ...presets.map((value) => ({ value, label: t(`presets.${value}`) })),
                  { value: 'ALL', label: t('presets.ALL') },
                  { value: 'CUSTOM', label: t('presets.CUSTOM') },
                ]}
                a11y={props}
              />
            )}
          </FormField>
          {preset === 'CUSTOM' ? (
            <fieldset className="space-y-0.5 rounded-md border border-input p-1.5">
              <legend className="sr-only">{t('scopesLabel')}</legend>
              {allowed.map((scope) => (
                <label
                  key={scope}
                  className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-sm hover:bg-muted/60"
                >
                  <input
                    type="checkbox"
                    name="scopes"
                    value={scope}
                    className="h-4 w-4 shrink-0 accent-primary"
                  />
                  {t(`scopes.${scopeKey(scope)}` as 'scopes.documents_read')}
                </label>
              ))}
            </fieldset>
          ) : (
            <p className="text-xs text-muted-foreground">
              {scopesOf(preset)
                .map((scope) => t(`scopes.${scopeKey(scope)}` as 'scopes.documents_read'))
                .join(', ')}
            </p>
          )}
          <div className="space-y-1.5">
            <span id={`${uid}-points`} className="text-sm leading-none font-medium">
              {t('issuePoints')}
            </span>
            <p className="text-xs text-muted-foreground">{t('issuePointsHint')}</p>
            <div
              role="group"
              aria-labelledby={`${uid}-points`}
              className="max-h-44 space-y-0.5 overflow-y-auto rounded-md border border-input p-1.5"
            >
              {points.map((point) => (
                <label
                  key={point.code}
                  className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-sm hover:bg-muted/60"
                >
                  <input
                    type="checkbox"
                    name="points"
                    value={point.code}
                    className="h-4 w-4 shrink-0 accent-primary"
                  />
                  {point.label}
                </label>
              ))}
            </div>
          </div>
          <FormField label={t('expiresOn')} hint={t('expiresOnHint')}>
            {(props) => <Input {...props} name="expiresOn" type="date" min={today} />}
          </FormField>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={pending}>
              {t('createSubmit')}
            </Button>
          </DialogFooter>
        </form>
      </ScrollDialogContent>
    </Dialog>
  );
}

// The one time the key is seen: it is stored only as a hash (ADR-068).
function NewKeyDialog({
  created,
  onClose,
}: {
  created: { name: string; key: string };
  onClose: () => void;
}) {
  const t = useTranslations('integrations');
  const uid = useId();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <ScrollDialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('newKeyTitle', { name: created.name })}</DialogTitle>
          <DialogDescription>{t('newKeyDescription')}</DialogDescription>
        </DialogHeader>
        <Banner tone="warning" icon={TriangleAlert} role="note" className="mb-0">
          {t('newKeyWarning')}
        </Banner>
        <div className="space-y-1.5">
          <label htmlFor={`${uid}-key`} className="text-sm leading-none font-medium">
            {t('newKeyLabel')}
          </label>
          <div className="flex gap-2">
            <Input
              id={`${uid}-key`}
              readOnly
              value={created.key}
              className="font-mono text-xs"
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                void navigator.clipboard
                  .writeText(created.key)
                  .then(() => toast.success(t('copied')))
              }
            >
              <Copy className="mr-1.5 h-4 w-4" aria-hidden />
              {t('copy')}
            </Button>
          </div>
        </div>
        <DialogFooter>
          <Button type="button" onClick={onClose}>
            {t('newKeyDone')}
          </Button>
        </DialogFooter>
      </ScrollDialogContent>
    </Dialog>
  );
}
