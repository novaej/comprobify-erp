import { apiDocument } from '@comprobify/core';
import { apiGet } from '@/server/api';

export const dynamic = 'force-dynamic';

export const GET = apiGet<{ id: string }>('GET /v1/documents/{id}', ({ ctx, db, params }) =>
  apiDocument(ctx, db, params.id),
);
