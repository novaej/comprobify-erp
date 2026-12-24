import type { Tone } from '@/components/tone-badge';

// Shared by the server pages and the client parts: a plain module, never a 'use client' one.

export type EndpointStatus = 'ACTIVE' | 'MANUAL' | 'FAILING';

export const ENDPOINT_TONE: Record<EndpointStatus, Tone> = {
  ACTIVE: 'success',
  MANUAL: 'neutral',
  FAILING: 'danger',
};

export const DELIVERY_TONE: Record<string, Tone> = {
  PENDING: 'info',
  DELIVERED: 'success',
  FAILED: 'danger',
  CANCELLED: 'neutral',
};

// Message keys can't hold dots: document.authorized is document_authorized there.
export const eventKey = (type: string) => type.replace('.', '_') as 'document_authorized';
