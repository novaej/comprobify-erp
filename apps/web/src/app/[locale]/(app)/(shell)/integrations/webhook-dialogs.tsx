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
import { Copy, TriangleAlert } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState, useTransition } from 'react';
import { Banner } from '@/components/banner';
import { FormField } from '@/components/form-field';
import { ScrollDialogContent } from '@/components/scroll-dialog-content';
import { createWebhookAction, updateWebhookAction, type SecretState } from './webhook-actions';
import { eventKey } from './webhook-labels';

export type EndpointFields = {
  id: string;
  url: string;
  description: string | null;
  events: string[];
};

// New or changed endpoint. A new one comes back with its secret, shown next (ADR-069).
export function WebhookFormDialog({
  endpoint,
  events,
  onClose,
  onCreated,
}: {
  endpoint: EndpointFields | null;
  // Every event type, in the catalog's order.
  events: readonly string[];
  onClose: () => void;
  onCreated?: (secret: string) => void;
}) {
  const t = useTranslations('integrations.webhooks');
  const tError = useTranslations('integrationsError');
  const locale = useLocale();
  const uid = useId();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();
  const chosen = endpoint?.events ?? events;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <ScrollDialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{endpoint ? t('edit') : t('create')}</DialogTitle>
          <DialogDescription>{t('formDescription')}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            form.set('locale', locale);
            if (endpoint) form.set('id', endpoint.id);
            startTransition(async () => {
              const state: SecretState = endpoint
                ? await updateWebhookAction({}, form)
                : await createWebhookAction(form);
              if (state.error) {
                setError(
                  tError.has(state.error) ? tError(state.error as 'UNKNOWN') : tError('UNKNOWN'),
                );
                return;
              }
              if (endpoint) {
                toast.success(t('saved'));
                onClose();
              } else if (state.secret) onCreated?.(state.secret);
            });
          }}
        >
          <FormField label={t('url')} hint={t('urlHint')} required>
            {(props) => (
              <Input
                {...props}
                name="url"
                type="url"
                inputMode="url"
                maxLength={2000}
                required
                autoFocus
                autoComplete="off"
                placeholder="https://"
                defaultValue={endpoint?.url}
              />
            )}
          </FormField>
          <FormField label={t('descriptionLabel')} hint={t('descriptionHint')}>
            {(props) => (
              <Input
                {...props}
                name="description"
                maxLength={200}
                autoComplete="off"
                defaultValue={endpoint?.description ?? ''}
              />
            )}
          </FormField>
          <div className="space-y-1.5">
            <span id={`${uid}-events`} className="text-sm leading-none font-medium">
              {t('eventsLabel')}
            </span>
            <div
              role="group"
              aria-labelledby={`${uid}-events`}
              className="space-y-0.5 rounded-md border border-input p-1.5"
            >
              {events.map((type) => (
                <label
                  key={type}
                  className="flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-2 text-sm hover:bg-muted/60"
                >
                  <input
                    type="checkbox"
                    name="events"
                    value={type}
                    defaultChecked={chosen.includes(type)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
                  />
                  <span>
                    {t(`events.${eventKey(type)}`)}
                    <span className="block font-mono text-xs text-muted-foreground">{type}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>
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
              {endpoint ? t('save') : t('createSubmit')}
            </Button>
          </DialogFooter>
        </form>
      </ScrollDialogContent>
    </Dialog>
  );
}

// The one time the secret is seen, after creating the endpoint or rotating its secret.
export function SecretDialog({
  title,
  description,
  secret,
  onClose,
}: {
  title: string;
  description: string;
  secret: string;
  onClose: () => void;
}) {
  const t = useTranslations('integrations.webhooks');
  const uid = useId();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <ScrollDialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <Banner tone="warning" icon={TriangleAlert} role="note" className="mb-0">
          {t('secretWarning')}
        </Banner>
        <div className="space-y-1.5">
          <label htmlFor={`${uid}-secret`} className="text-sm leading-none font-medium">
            {t('secretLabel')}
          </label>
          <div className="flex gap-2">
            <Input
              id={`${uid}-secret`}
              readOnly
              value={secret}
              className="font-mono text-xs"
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                void navigator.clipboard.writeText(secret).then(() => toast.success(t('copied')))
              }
            >
              <Copy className="mr-1.5 h-4 w-4" aria-hidden />
              {t('copy')}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t('secretHint')}</p>
        </div>
        <DialogFooter>
          <Button type="button" onClick={onClose}>
            {t('secretDone')}
          </Button>
        </DialogFooter>
      </ScrollDialogContent>
    </Dialog>
  );
}
