'use client';

import { Button } from '@comprobify/ui/components/button';
import { cn } from '@comprobify/ui/lib/utils';
import { KeyRound, Pencil, Power, PowerOff, RotateCw, Send, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { useServerAction } from '@/components/use-server-action';
import { useRouter } from '@/i18n/navigation';
import {
  removeWebhookAction,
  resendWebhookDeliveryAction,
  rotateWebhookSecretAction,
  sendTestWebhookAction,
  setWebhookActiveAction,
} from '../../webhook-actions';
import { SecretDialog, WebhookFormDialog, type EndpointFields } from '../../webhook-dialogs';

type Open = 'edit' | 'rotate' | 'toggle' | 'remove' | null;

// Everything done to one endpoint. Anything immediate asks first (FR-UX-2).
export function EndpointActions({
  endpoint,
  label,
  active,
  events,
}: {
  endpoint: EndpointFields;
  label: string;
  active: boolean;
  events: readonly string[];
}) {
  const t = useTranslations('integrations.webhooks');
  const tError = useTranslations('integrationsError');
  const locale = useLocale();
  const router = useRouter();
  const [open, setOpen] = useState<Open>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [rotating, startRotate] = useTransition();
  const [rotateError, setRotateError] = useState<string>();
  const close = () => setOpen(null);

  const test = useServerAction(sendTestWebhookAction, {
    errors: 'integrationsError',
    success: t('testSent'),
  });
  const toggle = useServerAction(setWebhookActiveAction, {
    errors: 'integrationsError',
    success: active ? t('switchedOff') : t('switchedOn'),
    onDone: close,
  });
  const remove = useServerAction(removeWebhookAction, {
    errors: 'integrationsError',
    success: t('removed'),
    onDone: () => router.push('/integrations'),
  });

  const rotate = () => {
    const form = new FormData();
    form.set('locale', locale);
    form.set('id', endpoint.id);
    startRotate(async () => {
      const state = await rotateWebhookSecretAction(form);
      if (state.error || !state.secret) {
        setRotateError(
          tError.has(state.error ?? '') ? tError(state.error as 'UNKNOWN') : tError('UNKNOWN'),
        );
        return;
      }
      setRotateError(undefined);
      close();
      setSecret(state.secret);
    });
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          onClick={() => test.run({ id: endpoint.id })}
          disabled={!active || test.pending}
          title={active ? undefined : t('testNeedsActive')}
        >
          <Send className="mr-1.5 h-4 w-4" aria-hidden />
          {t('sendTest')}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setOpen('edit')}>
          <Pencil className="mr-1.5 h-4 w-4" aria-hidden />
          {t('edit')}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setOpen('rotate')}>
          <KeyRound className="mr-1.5 h-4 w-4" aria-hidden />
          {t('rotate')}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setOpen('toggle')}>
          {active ? (
            <PowerOff className="mr-1.5 h-4 w-4" aria-hidden />
          ) : (
            <Power className="mr-1.5 h-4 w-4" aria-hidden />
          )}
          {active ? t('switchOff') : t('switchOn')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setOpen('remove')}
          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
        >
          <Trash2 className="mr-1.5 h-4 w-4" aria-hidden />
          {t('remove')}
        </Button>
      </div>
      {test.error && (
        <p role="alert" className="text-sm text-destructive">
          {test.error}
        </p>
      )}

      {open === 'edit' && <WebhookFormDialog endpoint={endpoint} events={events} onClose={close} />}
      <ConfirmDialog
        open={open === 'rotate'}
        onOpenChange={(next) => {
          if (!next) {
            close();
            setRotateError(undefined);
          }
        }}
        title={t('rotateDialog.title')}
        description={t('rotateDialog.description')}
        detail={label}
        confirmLabel={t('rotate')}
        pending={rotating}
        error={rotateError}
        onConfirm={rotate}
      />
      <ConfirmDialog
        open={open === 'toggle'}
        onOpenChange={(next) => {
          if (!next) {
            close();
            toggle.clearError();
          }
        }}
        title={active ? t('switchOffDialog.title') : t('switchOnDialog.title')}
        description={active ? t('switchOffDialog.description') : t('switchOnDialog.description')}
        detail={label}
        confirmLabel={active ? t('switchOff') : t('switchOn')}
        pending={toggle.pending}
        error={toggle.error}
        onConfirm={() => toggle.run({ id: endpoint.id, active: String(!active) })}
      />
      <ConfirmDialog
        open={open === 'remove'}
        onOpenChange={(next) => {
          if (!next) {
            close();
            remove.clearError();
          }
        }}
        title={t('removeDialog.title')}
        description={t('removeDialog.description')}
        detail={label}
        confirmLabel={t('remove')}
        destructive
        pending={remove.pending}
        error={remove.error}
        onConfirm={() => remove.run({ id: endpoint.id })}
      />
      {secret && (
        <SecretDialog
          title={t('rotatedTitle')}
          description={t('rotatedDescription')}
          secret={secret}
          onClose={() => setSecret(null)}
        />
      )}
    </div>
  );
}

// The same event again, with the same id. Immediate, so it asks first.
export function ResendButton({ id, event }: { id: string; event: string }) {
  const t = useTranslations('integrations.webhooks.deliveries');
  const [asking, setAsking] = useState(false);
  const resend = useServerAction(resendWebhookDeliveryAction, {
    errors: 'integrationsError',
    success: t('resent'),
    onDone: () => setAsking(false),
  });
  return (
    <>
      <button
        type="button"
        onClick={() => setAsking(true)}
        title={t('resend')}
        aria-label={t('resendEvent', { event })}
        className={cn(
          'rounded-md p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground',
          'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        )}
      >
        <RotateCw className="h-4 w-4" aria-hidden />
      </button>
      <ConfirmDialog
        open={asking}
        onOpenChange={(next) => {
          if (!next) {
            setAsking(false);
            resend.clearError();
          }
        }}
        title={t('resendDialog.title')}
        description={t('resendDialog.description')}
        detail={event}
        confirmLabel={t('resend')}
        pending={resend.pending}
        error={resend.error}
        onConfirm={() => resend.run({ id })}
      />
    </>
  );
}
