import type { EmailLogDetail } from '@comprobify/core';
import type { Tone } from '@/components/tone-badge';

// How an email's outcome and, once Mailgun answers, its delivery read in a badge.
export const OUTCOME_TONE: Record<EmailLogDetail['outcome'], Tone> = {
  SENT: 'success',
  LOGGED: 'neutral',
  SKIPPED: 'neutral',
  FAILED: 'danger',
};

export const DELIVERY_TONE: Record<NonNullable<EmailLogDetail['deliveryStatus']>, Tone> = {
  DELIVERED: 'success',
  BOUNCED: 'danger',
  COMPLAINED: 'warning',
};

// The template's own name for the platform's emails; the company's two have their own.
export const OWN_KINDS = ['documentCopy', 'purchaseOrder'] as const;
