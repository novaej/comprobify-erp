'use client';

import { toast } from '@comprobify/ui/components/sonner';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';

const EVERY_MS = 5 * 60_000;

// After a release, an open page runs the old code: offer a reload, never force one, since it would
// lose a half-filled form. Asks only while the tab is visible.
export function UpdateNotice({ version }: { version: string }) {
  const t = useTranslations('update');
  useEffect(() => {
    let shown = false;
    let last = Date.now();
    const check = async () => {
      if (shown || document.visibilityState !== 'visible') return;
      last = Date.now();
      try {
        const res = await fetch('/api/version', { cache: 'no-store' });
        if (!res.ok) return;
        const body = (await res.json()) as { version: string | null };
        if (!body.version || body.version === version) return;
        shown = true;
        toast(t('title'), {
          id: 'new-version',
          description: t('body'),
          duration: Infinity,
          action: { label: t('reload'), onClick: () => window.location.reload() },
        });
      } catch {
        // Mid-deploy or offline: the next check tries again.
      }
    };
    const timer = window.setInterval(() => void check(), EVERY_MS);
    // Back to a tab left open: ask now rather than wait for the timer.
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - last > 60_000) void check();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [version, t]);
  return null;
}
